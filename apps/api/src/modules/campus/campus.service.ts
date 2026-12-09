import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  CampusClaim,
  CampusClaimResult,
  CampusHub,
  CampusPairing,
  CreateCampusPairing,
} from '@netschool/contracts';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUniqueViolation, isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { DB, type Db } from '../../db/client.ts';
import { campusHubs, campusPairings, organizations } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { parseDevicePublicKey } from '../devices/device-keys.ts';
import type { LoginThrottle } from '../identity/login-throttle.ts';

export const CAMPUS_CLAIM_THROTTLE = Symbol('CAMPUS_CLAIM_THROTTLE');
// Oxirgi sinxronlashdan shuncha vaqt o'tsa kampus "eskirgan".
export const STALE_MS = 180_000;
const PAIRING_TTL_MS = 24 * 3600_000;

type HubRow = typeof campusHubs.$inferSelect;

const hashToken = (token: string) => createHash('sha256').update(token).digest();

// Snapshot shakli Task 2'da qat'iylashadi; hozircha null-safe o'qiladi.
type SnapshotDevices = { devices?: { online?: boolean; policy?: { failed?: number } | null }[] } | null;

@Injectable()
export class CampusService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CAMPUS_CLAIM_THROTTLE) private readonly throttle: LoginThrottle,
  ) {}

  // Faqat butun tashkilot bo'yicha IT admin: site.create faqat shunday adminda.
  async #admin(ctx: RequestContext, targetId: string) {
    const actor = this.access.actor(ctx);
    return this.access.require(
      ctx,
      'site.create',
      { organizationId: actor.organizationId, siteId: null },
      { targetType: 'campus_hub', targetId },
    );
  }

  async createPairing(ctx: RequestContext, input: CreateCampusPairing): Promise<CampusPairing> {
    const actor = await this.#admin(ctx, input.name);
    const token = `nsc_${randomBytes(32).toString('base64url')}`;
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(campusPairings)
        .values({
          organizationId: actor.organizationId,
          name: input.name,
          tokenHash: hashToken(token),
          createdBy: actor.userId,
          createdAt: new Date(this.now()),
          expiresAt: new Date(this.now() + PAIRING_TTL_MS),
        })
        .returning();
      if (!row) throw new Error('campus pairing insert failed');
      await this.audit.write(
        tx,
        {
          organizationId: row.organizationId,
          actorUserId: actor.userId,
          action: 'campus.pairing_created',
          targetType: 'campus_pairing',
          targetId: row.id,
          result: 'succeeded',
          details: { name: row.name, expiresAt: row.expiresAt.toISOString() },
        },
        ctx.correlationId,
      );
      return { id: row.id, name: row.name, token, expiresAt: row.expiresAt.toISOString() };
    });
  }

  // Kampus tomoni: token bir martalik; shartli update parallel claim'dan bittasini o'tkazadi.
  async claim(input: CampusClaim, clientIp: string, correlationId: string): Promise<CampusClaimResult> {
    if (!this.throttle.hit(clientIp)) throw new ApiError('rate_limited');
    // Kalit tokenni sarflashdan oldin tekshiriladi.
    const key = parseDevicePublicKey(input.publicKey);
    if (!key) throw new ApiError('validation_failed');
    const der = key.export({ type: 'spki', format: 'der' });
    const now = new Date(this.now());
    try {
      const result = await this.db.transaction(async (tx) => {
        const [pairing] = await tx
          .update(campusPairings)
          .set({ usedAt: now })
          .where(
            and(
              eq(campusPairings.tokenHash, hashToken(input.token)),
              isNull(campusPairings.usedAt),
              gt(campusPairings.expiresAt, now),
            ),
          )
          .returning();
        if (!pairing) return null;
        const [hub] = await tx
          .insert(campusHubs)
          .values({
            organizationId: pairing.organizationId,
            name: pairing.name,
            publicKey: der,
            createdBy: pairing.createdBy,
            claimedAt: now,
          })
          .returning();
        if (!hub) throw new Error('campus hub insert failed');
        await tx.update(campusPairings).set({ hubId: hub.id }).where(eq(campusPairings.id, pairing.id));
        await this.audit.write(
          tx,
          {
            organizationId: hub.organizationId,
            actorUserId: null,
            action: 'campus.claimed',
            targetType: 'campus_hub',
            targetId: hub.id,
            result: 'succeeded',
            details: { pairingId: pairing.id, name: hub.name },
          },
          correlationId,
        );
        const [org] = await tx
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, hub.organizationId));
        return { hubId: hub.id, organizationName: org?.name ?? '' };
      });
      if (!result) throw new ApiError('unauthenticated');
      return result;
    } catch (err) {
      // Kalit allaqachon boshqa hub'da: tranzaksiya qaytdi, token sarflanmadi.
      if (isUniqueViolation(err)) throw new ApiError('conflict', 'Hub key is already paired');
      throw err;
    }
  }

  async list(ctx: RequestContext): Promise<CampusHub[]> {
    const actor = await this.#admin(ctx, 'list');
    const rows = await this.db
      .select()
      .from(campusHubs)
      .where(eq(campusHubs.organizationId, actor.organizationId))
      .orderBy(asc(campusHubs.name), asc(campusHubs.id));
    return rows.map((r) => this.#view(r));
  }

  async revoke(ctx: RequestContext, hubId: string): Promise<CampusHub> {
    const actor = await this.#admin(ctx, hubId);
    const [row] = isUuid(hubId)
      ? await this.db
          .select()
          .from(campusHubs)
          .where(and(eq(campusHubs.id, hubId), eq(campusHubs.organizationId, actor.organizationId)))
      : [];
    if (!row) return this.access.deny(ctx, 'site.create', { targetType: 'campus_hub', targetId: hubId });
    return this.db.transaction(async (tx) => {
      const [revoked] = await tx
        .update(campusHubs)
        .set({ revokedAt: new Date(this.now()), revokedBy: actor.userId })
        .where(and(eq(campusHubs.id, row.id), isNull(campusHubs.revokedAt)))
        .returning();
      // Allaqachon bekor qilingan: idempotent, qayta audit yozilmaydi.
      if (!revoked) return this.#view(row);
      await this.audit.write(
        tx,
        {
          organizationId: revoked.organizationId,
          actorUserId: actor.userId,
          action: 'campus.revoked',
          targetType: 'campus_hub',
          targetId: revoked.id,
          result: 'succeeded',
          details: { name: revoked.name },
        },
        ctx.correlationId,
      );
      return this.#view(revoked);
    });
  }

  #view(row: HubRow): CampusHub {
    const devices = (row.snapshot as SnapshotDevices)?.devices ?? [];
    return {
      id: row.id,
      name: row.name,
      claimedAt: row.claimedAt.toISOString(),
      revokedAt: row.revokedAt?.toISOString() ?? null,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      stale: row.lastSyncAt === null || this.now() - row.lastSyncAt.getTime() > STALE_MS,
      devices: { total: devices.length, online: devices.filter((d) => d.online).length },
      policyFailed: devices.reduce((sum, d) => sum + (d.policy?.failed ?? 0), 0),
    };
  }
}
