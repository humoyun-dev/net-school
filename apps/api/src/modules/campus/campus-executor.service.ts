import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type CampusActionResult,
  type CampusDeliveredAction,
  campusBaselinePayloadSchema,
  campusPowerPayloadSchema,
} from '@netschool/contracts';
import type { Actor, PowerTargetStatus } from '@netschool/domain';
import { asc, eq, inArray, isNull } from 'drizzle-orm';
import { canonical } from '../../common/canonical-json.ts';
import { ApiError } from '../../common/errors.ts';
import { DB, type Db } from '../../db/client.ts';
import { campusActionReceipts, centralLink, roleAssignments, users } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { loadActor } from '../identity/actor.loader.ts';
import { PolicyService } from '../policy/policy.service.ts';
import { PowerService } from '../power/power.service.ts';

// Panel va CLI foydalanuvchi nomi qoidasi (harf yoki raqam bilan boshlanadi) bu nomni hech qachon bermaydi.
export const SERVICE_USERNAME = '_central';
// Kampus va markaz soatlari orasidagi farq uchun.
export const EXPIRY_TOLERANCE_MS = 30_000;
// campusSyncSchema.actionResults chegarasi.
const MAX_RESULTS = 100;
// Kampusning o'z tekshiruvi rad etgani; quvvat xizmatining boshqa xatosi — failed.
// Siyosatda eskirgan versiya ham kampus rad etishi (spec 4.3), quvvatda 'conflict' — boshqa xato (qurilma yo'q).
const REJECTED_CODES = new Set(['scope_denied', 'confirmation_required']);
const BASELINE_REJECTED_CODES = new Set([...REJECTED_CODES, 'conflict']);

type Receipt = typeof campusActionReceipts.$inferSelect;
type Outcome = Pick<Receipt, 'status' | 'code' | 'localRef'> & { summary: Record<string, unknown> };

const rejected = (code: string): Outcome => ({ status: 'rejected', code, summary: {}, localRef: null });
const toResult = (r: Receipt): CampusActionResult => ({
  id: r.id,
  status: r.status as CampusActionResult['status'],
  code: r.code,
  summary: r.summary as Record<string, unknown>,
});

function powerSummary(s: Record<PowerTargetStatus, number>) {
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  return { total, succeeded: s.succeeded, failed: s.failed, unknown: s.unknown };
}

// Markaz xizmat foydalanuvchisi: parolsiz ('!' hech qaysi parolga mos kelmaydi) va o'chirilgan (login rad etiladi,
// "oxirgi faol admin" hisobiga kirmaydi), kampus tashkiloti bo'yicha IT admin. Bor bo'lsa o'shani qaytaradi.
export async function ensureServiceUser(db: Db, organizationId: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        organizationId,
        username: SERVICE_USERNAME,
        displayName: 'Markaziy hub',
        passwordHash: '!',
        disabledAt: new Date(),
      })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (!created) {
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.username, SERVICE_USERNAME));
      if (!existing) throw new Error('service user insert failed');
      return existing.id;
    }
    await tx.insert(roleAssignments).values({ organizationId, userId: created.id, role: 'school_admin' });
    await new AuditWriter().write(
      tx,
      {
        organizationId,
        actorUserId: null,
        action: 'campus.service_user_created',
        targetType: 'user',
        targetId: created.id,
        result: 'succeeded',
      },
      randomUUID(),
    );
    return created.id;
  });
}

// Kampus tomoni: markazdan kelgan amalni tekshiradi va mavjud xizmat orqali xizmat foydalanuvchisi nomidan bajaradi.
// Bir amal bir marta (receipt PK); natija markaz 200 qaytarguncha yuboriladi.
@Injectable()
export class CampusExecutor {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PowerService) private readonly power: PowerService,
    @Inject(PolicyService) private readonly policy: PolicyService,
  ) {}

  // Takror yetkazish (markaz natijani olmagan) bajarilmaydi — saqlangan natija qayta yuboriladi.
  async run(action: CampusDeliveredAction, now: number): Promise<CampusActionResult> {
    const [stored] = await this.db
      .update(campusActionReceipts)
      .set({ reportedAt: null })
      .where(eq(campusActionReceipts.id, action.id))
      .returning();
    if (stored) return toResult(stored);
    const [link] = await this.db.select({ userId: centralLink.serviceUserId }).from(centralLink);
    const loaded = link?.userId ? await loadActor(this.db, link.userId) : null;
    if (!loaded) throw new Error('campus service user is missing');
    const outcome = await this.#execute(action, now, loaded.actor);
    // Rad etilgan amal ham kampus auditida "markaz nomidan" ko'rinadi; receipt bilan bitta tranzaksiyada (takror yozilmaydi).
    const row = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(campusActionReceipts)
        .values({ id: action.id, organizationId: loaded.actor.organizationId, receivedAt: new Date(now), ...outcome })
        .returning();
      if (!inserted) throw new Error('receipt insert failed');
      if (outcome.status === 'rejected') {
        await new AuditWriter().write(
          tx,
          {
            organizationId: loaded.actor.organizationId,
            actorUserId: loaded.actor.userId,
            action: 'campus.central_action_rejected',
            targetType: 'campus_action',
            targetId: action.id,
            result: 'denied',
            details: { centralActor: action.requestedBy, kind: action.kind, code: outcome.code },
          },
          action.id,
        );
      }
      return inserted;
    });
    return toResult(row);
  }

  // Tekshiruv spec 4.3 tartibida: tur va payload, muddat, keyin mavjud xizmatning o'zi (ko'lam, tasdiq, versiya).
  // Quvvat kaliti = markaz amal ID'si: receipt yozilmay qolsa ham ikkinchi quvvat amali bo'lmaydi; siyosatda esa
  // takror `expectedVersion` bo'yicha conflict beradi.
  async #execute(action: CampusDeliveredAction, now: number, actor: Actor): Promise<Outcome> {
    const power = action.kind === 'power' ? campusPowerPayloadSchema.safeParse(action.payload) : null;
    const baseline = action.kind === 'baseline' ? campusBaselinePayloadSchema.safeParse(action.payload) : null;
    if (!power?.success && !baseline?.success) return rejected('unsupported_action');
    if (Date.parse(action.expiresAt) < now - EXPIRY_TOLERANCE_MS) return rejected('expired');
    const ctx = { correlationId: action.id, clientIp: '', actor, sessionId: null, centralActor: action.requestedBy };
    try {
      if (baseline?.success) {
        const { siteId, expectedVersion, document, confirmDeviceCount } = baseline.data;
        const { body } = await this.policy.putBaseline(ctx, siteId, expectedVersion ?? 0, document, confirmDeviceCount);
        return { status: 'done', code: null, summary: { version: body.version }, localRef: body.id };
      }
      if (!power?.success) return rejected('unsupported_action');
      const { body } = await this.power.create(ctx, power.data, action.id);
      return { status: 'running', code: null, summary: powerSummary(body.summary), localRef: body.id };
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      const codes = baseline ? BASELINE_REJECTED_CODES : REJECTED_CODES;
      return codes.has(err.code) ? rejected(err.code) : { ...rejected(err.code), status: 'failed' };
    }
  }

  // Bajarilayotgan quvvat amallari: summary yangilanadi, yakunlangach done (biror qurilma bajargan yoki natijasi
  // noma'lum) yoki failed (hammasi xato yoki amal yakunlanmagan). O'zgarsa natija yana yuboriladi.
  async refresh(): Promise<void> {
    const running = await this.db.select().from(campusActionReceipts).where(eq(campusActionReceipts.status, 'running'));
    for (const r of running) {
      if (!r.localRef) continue;
      const action = await this.power.view(this.db, r.localRef, false);
      const summary = powerSummary(action.summary);
      const finished = action.status !== 'running' && action.status !== 'scheduled';
      const ok = action.status === 'completed' && summary.failed < summary.total;
      const status = !finished ? 'running' : ok ? 'done' : 'failed';
      if (status === r.status && canonical(summary) === canonical(r.summary)) continue;
      const code = status !== 'failed' ? null : action.status === 'completed' ? 'devices_failed' : action.status;
      await this.db
        .update(campusActionReceipts)
        .set({ status, code, summary, reportedAt: null })
        .where(eq(campusActionReceipts.id, r.id));
    }
  }

  async unreported(): Promise<CampusActionResult[]> {
    const rows = await this.db
      .select()
      .from(campusActionReceipts)
      .where(isNull(campusActionReceipts.reportedAt))
      .orderBy(asc(campusActionReceipts.receivedAt), asc(campusActionReceipts.id))
      .limit(MAX_RESULTS);
    return rows.map(toResult);
  }

  // Markaz 200 qaytargandan keyingina (audit kursori kabi).
  async reported(ids: string[], now: number): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(campusActionReceipts)
      .set({ reportedAt: new Date(now) })
      .where(inArray(campusActionReceipts.id, ids));
  }
}
