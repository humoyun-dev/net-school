import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import type { CampusAction, CampusSnapshot, CreateCampusAction } from '@netschool/contracts';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { Idempotency } from '../../common/idempotency.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { campusActions, campusHubs, softwarePackages, users } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { requireConfirmation } from '../power/power.service.ts';
import { scopeSummary } from '../power/power-scope.ts';
import { packageFile, packageFormat, packageKind } from '../software/catalog.service.ts';
import { STALE_MS } from './campus.service.ts';
import type { AuthenticatedHub } from './campus-verifier.ts';

// Kampus amalni shu vaqtgacha olmasa — expired (kech bajarilgan "o'chirish" anti-maqsad).
export const CAMPUS_ACTION_TTL_MS = 10 * 60_000;
// Yetkazilgan, lekin kampus expires_at'dan keyin ham shuncha vaqt hech narsa demagan amal — expired/no_answer
// (masalan yangilanmagan kampus `actions`ni tashlab yuboradi). Kech kelgan natija baribir qabul qilinadi.
export const CAMPUS_NO_ANSWER_MS = 10 * 60_000;
// Amal bekor/tugagan bo'lsa ham kampus paketni shuncha vaqt yuklay oladi (yarim yuklangan amalni tugatish uchun).
const PACKAGE_GRACE_MS = 24 * 3_600_000;

type Row = typeof campusActions.$inferSelect;
type Power = Extract<CreateCampusAction, { kind: 'power' }>['payload'];
type Software = Extract<CreateCampusAction, { kind: 'software' }>['payload'];

const selectWithRequester = (db: Db) =>
  db
    .select({ action: campusActions, name: users.displayName })
    .from(campusActions)
    .innerJoin(users, eq(users.id, campusActions.requestedBy));

function view({ action: a, name }: { action: Row; name: string }): CampusAction {
  return {
    id: a.id,
    hubId: a.hubId,
    kind: a.kind as CampusAction['kind'],
    payload: a.payload as CampusAction['payload'],
    requestedBy: { id: a.requestedBy, name },
    createdAt: a.createdAt.toISOString(),
    expiresAt: a.expiresAt.toISOString(),
    deliveredAt: a.deliveredAt?.toISOString() ?? null,
    status: a.status as CampusAction['status'],
    result: a.result as CampusAction['result'],
    updatedAt: a.updatedAt.toISOString(),
  };
}

// Ko'lam faqat kampus snapshot'idagi ID'lardan (markaz yoki boshqa kampus ID'si — 400). Qurilmalar soni snapshot
// bo'yicha (online yoki yo'qligidan qat'i nazar) — kampus o'z hisobini alohida tekshiradi.
function snapshotDeviceCount(snapshot: CampusSnapshot, { scope }: Pick<Power | Software, 'scope'>): number {
  const [wanted, known, field] =
    scope.kind === 'sites'
      ? [scope.siteIds, snapshot.sites, 'siteId' as const]
      : scope.kind === 'rooms'
        ? [scope.roomIds, snapshot.rooms, 'roomId' as const]
        : [scope.deviceIds, snapshot.devices, 'id' as const];
  const ids = new Set(wanted.map((id) => id.toLowerCase()));
  const knownIds = new Set(known.map((x) => x.id.toLowerCase()));
  if ([...ids].some((id) => !knownIds.has(id))) {
    throw new ApiError('validation_failed', 'Scope is not in the campus snapshot');
  }
  return snapshot.devices.filter((d) => ids.has(d[field]?.toLowerCase() ?? '')).length;
}

// Markaz tomoni: kampus amallari navbati (yaratish, ro'yxat, bekor qilish, muddat). Yetkazish va natija qabuli —
// CampusService.sync tranzaksiyasida.
@Injectable()
export class CampusActionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Idempotency) private readonly idempotency: Idempotency,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  // Faqat butun tashkilot IT admini (siteId: null). Topilmagan yoki begona hub — ruxsatsizlik kabi.
  async #hub(
    ctx: RequestContext,
    action: 'power.manage' | 'policy.manage' | 'software.deploy' | 'site.create',
    hubId: string,
  ) {
    const actor = this.access.actor(ctx);
    const on = { targetType: 'campus_hub', targetId: hubId };
    await this.access.require(ctx, action, { organizationId: actor.organizationId, siteId: null }, on);
    const [hub] = isUuid(hubId)
      ? await this.db
          .select({ id: campusHubs.id, revokedAt: campusHubs.revokedAt, lastSyncAt: campusHubs.lastSyncAt })
          .from(campusHubs)
          .where(and(eq(campusHubs.id, hubId), eq(campusHubs.organizationId, actor.organizationId)))
      : [];
    return hub ? { actor, hub } : this.access.deny(ctx, action, on);
  }

  async create(
    ctx: RequestContext,
    hubId: string,
    input: CreateCampusAction,
    key: string,
  ): Promise<{ status: number; body: CampusAction }> {
    const permission = { power: 'power.manage', baseline: 'policy.manage', software: 'software.deploy' } as const;
    const { actor, hub } = await this.#hub(ctx, permission[input.kind], hubId);
    // Mahalliy P2g bilan bir xil: netschool yangilanishi uchun software.deploy'dan tashqari software.publish ham kerak.
    if (input.kind === 'software' && input.payload.type === 'update') {
      await this.access.require(
        ctx,
        'software.publish',
        { organizationId: actor.organizationId, siteId: null },
        { targetType: 'software_package', targetId: input.payload.packageId },
      );
    }
    const scope = 'POST /campus-hubs/:id/actions';
    // Hub so'rov xeshida: bir kalit bilan boshqa hub'ga yuborilgani conflict.
    const request = { hubId: hub.id, ...input };
    const stored = await this.idempotency.replay<CampusAction>(ctx, scope, key, request);
    if (stored) return stored;
    if (hub.revokedAt) throw new ApiError('conflict', 'Campus hub is revoked', 'campus_revoked');
    if (hub.lastSyncAt === null || this.now() - hub.lastSyncAt.getTime() > STALE_MS) {
      throw new ApiError('conflict', 'Campus hub has not synced recently', 'campus_stale');
    }
    // Sinxronlangan hub'da snapshot bor (sync ikkalasini birga yozadi).
    const [row] = await this.db
      .select({ snapshot: campusHubs.snapshot })
      .from(campusHubs)
      .where(eq(campusHubs.id, hub.id));
    const snapshot = row?.snapshot as CampusSnapshot;
    let details: Record<string, unknown>;
    let payload: Record<string, unknown> = input.payload;
    if (input.kind === 'software') {
      const { packageId, ...rest } = input.payload;
      const deviceCount = snapshotDeviceCount(snapshot, rest);
      if (deviceCount === 0) throw new ApiError('conflict', 'No devices in scope');
      requireConfirmation(deviceCount, rest.confirmDeviceCount);
      const [pkg] = isUuid(packageId)
        ? await this.db
            .select()
            .from(softwarePackages)
            .where(
              and(
                eq(softwarePackages.id, packageId),
                eq(softwarePackages.organizationId, actor.organizationId),
                isNull(softwarePackages.retiredAt),
              ),
            )
        : [];
      if (!pkg) throw new ApiError('validation_failed', 'Package is missing or retired');
      const kind = packageKind(pkg.format);
      if ((rest.type === 'update') !== (kind === 'netschool')) {
        throw new ApiError('validation_failed', 'This package cannot be used for this action');
      }
      payload = {
        ...rest,
        package: {
          id: pkg.id,
          kind,
          name: pkg.name,
          version: pkg.version,
          fileName: pkg.fileName,
          size: pkg.size,
          sha256: pkg.sha256,
        },
      };
      details = { type: rest.type, packageId, sha256: pkg.sha256, scope: scopeSummary(rest.scope), deviceCount };
    } else if (input.kind === 'power') {
      const deviceCount = snapshotDeviceCount(snapshot, input.payload);
      if (deviceCount === 0) throw new ApiError('conflict', 'No devices in scope');
      requireConfirmation(deviceCount, input.payload.confirmDeviceCount);
      details = { type: input.payload.type, scope: scopeSummary(input.payload.scope), deviceCount };
    } else {
      const siteId = input.payload.siteId.toLowerCase();
      const site = snapshot.sites.find((s) => s.id.toLowerCase() === siteId);
      if (!site) throw new ApiError('validation_failed', 'Site is not in the campus snapshot');
      // Snapshot eskirgan bo'lishi mumkin — kampus baribir o'zi tekshiradi; bu yerda aniq xatoni erta qaytaramiz.
      if ((site.baseline?.version ?? null) !== input.payload.expectedVersion) {
        throw new ApiError('conflict', 'Site baseline version differs from the campus snapshot');
      }
      details = { siteId: input.payload.siteId, expectedVersion: input.payload.expectedVersion };
    }

    const now = new Date(this.now());
    return this.idempotency.run(ctx, scope, key, request, 201, async (tx) => {
      const [action] = await tx
        .insert(campusActions)
        .values({
          organizationId: actor.organizationId,
          hubId: hub.id,
          kind: input.kind,
          payload,
          requestedBy: actor.userId,
          createdAt: now,
          expiresAt: new Date(now.getTime() + CAMPUS_ACTION_TTL_MS),
          status: 'pending',
          updatedAt: now,
        })
        .returning({ id: campusActions.id });
      if (!action) throw new Error('campus action insert failed');
      await this.audit.write(
        tx,
        {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'campus.action_created',
          targetType: 'campus_action',
          targetId: action.id,
          result: 'succeeded',
          details: { hubId: hub.id, kind: input.kind, ...details },
        },
        ctx.correlationId,
      );
      return this.#get(tx, action.id);
    });
  }

  // Hub faqat o'z `software` amali havola qilgan paketni oladi: amal ochiq (pending|delivered) yoki so'nggi 24 soatda
  // yaratilgan (paket keyin katalogdan olib tashlangan bo'lsa ham). Boshqasi — 403. Fayl markaz diskidan oqim.
  async downloadPackage(hub: AuthenticatedHub, sha256: string) {
    const since = new Date(this.now() - PACKAGE_GRACE_MS);
    const [row] = /^[0-9a-f]{64}$/.test(sha256)
      ? await this.db
          .select({
            size: sql<number>`(${campusActions.payload}->'package'->>'size')::int`,
            fileName: sql<string>`${campusActions.payload}->'package'->>'fileName'`,
          })
          .from(campusActions)
          .where(
            and(
              eq(campusActions.hubId, hub.id),
              eq(campusActions.kind, 'software'),
              sql`${campusActions.payload}->'package'->>'sha256' = ${sha256}`,
              or(inArray(campusActions.status, ['pending', 'delivered']), gte(campusActions.createdAt, since)),
            ),
          )
          .limit(1)
      : [];
    if (!row || !this.config.software) throw new ApiError('scope_denied');
    return {
      size: row.size,
      stream: createReadStream(packageFile(this.config.software.dir, sha256, packageFormat(row.fileName))),
    };
  }

  // Yangidan eskiga.
  async list(ctx: RequestContext, hubId: string, limit: number): Promise<CampusAction[]> {
    const { hub } = await this.#hub(ctx, 'site.create', hubId);
    const rows = await selectWithRequester(this.db)
      .where(eq(campusActions.hubId, hub.id))
      .orderBy(desc(campusActions.createdAt), desc(campusActions.id))
      .limit(limit);
    return rows.map(view);
  }

  // Faqat pending (kampus hali olmagan). Allaqachon bekor qilingan — idempotent, audit qayta yozilmaydi.
  async cancel(ctx: RequestContext, hubId: string, actionId: string): Promise<CampusAction> {
    const { actor, hub } = await this.#hub(ctx, 'site.create', hubId);
    const [found] = isUuid(actionId)
      ? await this.db
          .select({ id: campusActions.id })
          .from(campusActions)
          .where(and(eq(campusActions.id, actionId), eq(campusActions.hubId, hub.id)))
      : [];
    if (!found) return this.access.deny(ctx, 'site.create', { targetType: 'campus_action', targetId: actionId });
    const now = new Date(this.now());
    const result = await this.db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(campusActions)
        .set({ status: 'cancelled', updatedAt: now })
        .where(and(eq(campusActions.id, found.id), eq(campusActions.status, 'pending')))
        .returning({ id: campusActions.id, organizationId: campusActions.organizationId });
      if (cancelled) {
        await this.audit.write(
          tx,
          {
            organizationId: cancelled.organizationId,
            actorUserId: actor.userId,
            action: 'campus.action_cancelled',
            targetType: 'campus_action',
            targetId: cancelled.id,
            result: 'succeeded',
            details: { hubId: hub.id },
          },
          ctx.correlationId,
        );
      }
      return this.#get(tx, found.id);
    });
    if (result.status !== 'cancelled') throw new ApiError('conflict', 'Only a pending action can be cancelled');
    return result;
  }

  // Maintenance: muddatida yetkazilmagan amal — expired; yetkazilgan, lekin javobsiz qolgan — expired/no_answer (endi
  // qayta yuborilmaydi). Shartli update — har amalga audit bir marta.
  async expireDue(now: number): Promise<number> {
    const at = new Date(now);
    const correlationId = `maintenance-${randomUUID()}`;
    return this.db.transaction(async (tx) => {
      const undelivered = await tx
        .update(campusActions)
        .set({ status: 'expired', result: { code: 'not_delivered', summary: {} }, updatedAt: at })
        .where(and(eq(campusActions.status, 'pending'), lte(campusActions.expiresAt, at)))
        .returning();
      const unanswered = await tx
        .update(campusActions)
        .set({ status: 'expired', result: { code: 'no_answer', summary: {} }, updatedAt: at })
        .where(
          and(
            eq(campusActions.status, 'delivered'),
            isNull(campusActions.result),
            lte(campusActions.expiresAt, new Date(now - CAMPUS_NO_ANSWER_MS)),
          ),
        )
        .returning();
      for (const [rows, reason] of [
        [undelivered, 'not_delivered'],
        [unanswered, 'no_answer'],
      ] as const) {
        for (const row of rows) {
          await this.audit.write(
            tx,
            {
              organizationId: row.organizationId,
              actorUserId: null,
              action: 'campus.action_expired',
              targetType: 'campus_action',
              targetId: row.id,
              result: 'succeeded',
              details: { hubId: row.hubId, kind: row.kind, reason, expiresAt: row.expiresAt.toISOString() },
            },
            correlationId,
          );
        }
      }
      return undelivered.length + unanswered.length;
    });
  }

  async #get(db: Db, id: string): Promise<CampusAction> {
    const [row] = await selectWithRequester(db).where(eq(campusActions.id, id));
    if (!row) throw new Error('campus action missing');
    return view(row);
  }
}
