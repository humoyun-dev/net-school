import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AppBlockSuspension, AppBlockSuspensionScope, CreateAppBlockSuspension } from '@netschool/contracts';
import { and, asc, count, desc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { Idempotency } from '../../common/idempotency.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { DB, type Db } from '../../db/client.ts';
import { appBlockSuspensionDevices, appBlockSuspensions } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { requireConfirmation } from '../power/power.service.ts';
import { authorizeScope, resolveScope, scopeSummary } from '../power/power-scope.ts';

const MINUTE_MS = 60_000;
const MAX_SUSPENSION_SECONDS = 720 * 60;
const INSERT_CHUNK = 1_000;

type Row = typeof appBlockSuspensions.$inferSelect;

// Qurilma uchun faol istisno: bekor qilinmagan va muddati tugamagan; bir nechta bo'lsa eng kech tugaydigani.
export async function suspensionsOf(
  db: Db,
  deviceIds: string[],
  now: number,
): Promise<Map<string, { id: string; endsAt: Date }>> {
  if (deviceIds.length === 0) return new Map();
  const rows = await db
    .select({
      deviceId: appBlockSuspensionDevices.deviceId,
      id: appBlockSuspensions.id,
      endsAt: appBlockSuspensions.endsAt,
    })
    .from(appBlockSuspensionDevices)
    .innerJoin(appBlockSuspensions, eq(appBlockSuspensions.id, appBlockSuspensionDevices.suspensionId))
    .where(
      and(
        inArray(appBlockSuspensionDevices.deviceId, deviceIds),
        isNull(appBlockSuspensions.cancelledAt),
        gt(appBlockSuspensions.endsAt, new Date(now)),
      ),
    )
    .orderBy(asc(appBlockSuspensions.endsAt), asc(appBlockSuspensions.id));
  // Tartib o'sish bo'yicha: oxirgi yozilgan — eng kech tugaydigan.
  return new Map(rows.map((r) => [r.deviceId, { id: r.id, endsAt: r.endsAt }]));
}

// Qurilma lease'ni monoton taymer bilan sanaydi; soat orqaga ketsa ham 12 soatdan oshmaydi.
export const remainingSeconds = (endsAt: Date, now: number): number =>
  Math.min(MAX_SUSPENSION_SECONDS, Math.max(1, Math.ceil((endsAt.getTime() - now) / 1000)));

const viewOf = (row: Row, deviceCount: number): AppBlockSuspension => ({
  id: row.id,
  siteId: row.siteId,
  scope: row.scope as AppBlockSuspensionScope,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  cancelledAt: row.cancelledAt?.toISOString() ?? null,
  deviceCount,
});

@Injectable()
export class SuspensionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Idempotency) private readonly idempotency: Idempotency,
  ) {}

  async create(
    ctx: RequestContext,
    input: CreateAppBlockSuspension,
    key: string,
  ): Promise<{ status: number; body: AppBlockSuspension }> {
    const actor = this.access.actor(ctx);
    const siteIds = await authorizeScope(
      this.db,
      this.access,
      ctx,
      input.scope,
      { targetType: 'app_block_suspension', targetId: 'create' },
      'policy.manage',
    );
    // Istisno bitta site'ga tegishli (ruxsat, ro'yxat va audit shu site bo'yicha).
    const [siteId] = siteIds;
    if (siteIds.length !== 1 || !siteId) throw new ApiError('validation_failed', 'Scope must be within one site');
    const scope = 'POST /policies/app-block-suspensions';
    const stored = await this.idempotency.replay<AppBlockSuspension>(ctx, scope, key, input);
    if (stored) return stored;
    const found = await resolveScope(this.db, actor.organizationId, input.scope);
    if (found.length === 0) throw new ApiError('conflict', 'No devices in scope');
    requireConfirmation(found.length, input.confirmDeviceCount);
    const now = this.now();

    return this.idempotency.run(ctx, scope, key, input, 201, async (tx) => {
      const [row] = await tx
        .insert(appBlockSuspensions)
        .values({
          organizationId: actor.organizationId,
          siteId,
          scope: input.scope,
          createdBy: actor.userId,
          createdAt: new Date(now),
          endsAt: new Date(now + input.minutes * MINUTE_MS),
        })
        .returning();
      if (!row) throw new Error('app block suspension insert failed');
      for (let i = 0; i < found.length; i += INSERT_CHUNK) {
        await tx.insert(appBlockSuspensionDevices).values(
          found.slice(i, i + INSERT_CHUNK).map((d) => ({
            suspensionId: row.id,
            deviceId: d.id,
            organizationId: actor.organizationId,
            siteId: d.siteId,
          })),
        );
      }
      await this.audit.write(
        tx,
        {
          organizationId: actor.organizationId,
          siteId,
          actorUserId: actor.userId,
          action: 'policy.app_block_suspended',
          targetType: 'app_block_suspension',
          targetId: row.id,
          result: 'succeeded',
          details: {
            minutes: input.minutes,
            endsAt: row.endsAt.toISOString(),
            deviceCount: found.length,
            scope: scopeSummary(input.scope),
          },
        },
        ctx.correlationId,
      );
      return viewOf(row, found.length);
    });
  }

  // Faol (bekor qilinmagan, tugamagan) istisnolar.
  async list(ctx: RequestContext, siteId: string | null): Promise<{ suspensions: AppBlockSuspension[] }> {
    const actor = this.access.actor(ctx);
    if (siteId === null) throw new ApiError('validation_failed');
    await this.access.require(
      ctx,
      'policy.manage',
      { organizationId: actor.organizationId, siteId },
      { targetType: 'site', targetId: siteId },
    );
    const rows = await this.db
      .select()
      .from(appBlockSuspensions)
      .where(
        and(
          eq(appBlockSuspensions.organizationId, actor.organizationId),
          eq(appBlockSuspensions.siteId, siteId),
          isNull(appBlockSuspensions.cancelledAt),
          gt(appBlockSuspensions.endsAt, new Date(this.now())),
        ),
      )
      .orderBy(desc(appBlockSuspensions.createdAt), desc(appBlockSuspensions.id));
    const counts = await this.#counts(
      this.db,
      rows.map((r) => r.id),
    );
    return { suspensions: rows.map((r) => viewOf(r, counts.get(r.id) ?? 0)) };
  }

  async cancel(ctx: RequestContext, id: string): Promise<AppBlockSuspension> {
    const actor = this.access.actor(ctx);
    const on = { targetType: 'app_block_suspension', targetId: id };
    const [found] = isUuid(id)
      ? await this.db
          .select()
          .from(appBlockSuspensions)
          .where(and(eq(appBlockSuspensions.id, id), eq(appBlockSuspensions.organizationId, actor.organizationId)))
      : [];
    if (!found) return this.access.deny(ctx, 'policy.manage', on);
    await this.access.require(ctx, 'policy.manage', { organizationId: found.organizationId, siteId: found.siteId }, on);
    const at = new Date(this.now());
    return this.db.transaction(async (tx) => {
      // Shartli update: parallel bekor qilish yoki tugash bilan ikki marta audit yozilmaydi.
      const [row] = await tx
        .update(appBlockSuspensions)
        .set({ cancelledAt: at, cancelledBy: actor.userId })
        .where(
          and(
            eq(appBlockSuspensions.id, id),
            isNull(appBlockSuspensions.cancelledAt),
            gt(appBlockSuspensions.endsAt, at),
          ),
        )
        .returning();
      if (!row) throw new ApiError('conflict', 'Suspension already ended');
      await this.audit.write(
        tx,
        {
          organizationId: row.organizationId,
          siteId: row.siteId,
          actorUserId: actor.userId,
          action: 'policy.app_block_resumed',
          targetType: 'app_block_suspension',
          targetId: row.id,
          result: 'succeeded',
          details: { endsAt: row.endsAt.toISOString() },
        },
        ctx.correlationId,
      );
      return viewOf(row, (await this.#counts(tx, [row.id])).get(row.id) ?? 0);
    });
  }

  // Muddati tugagan (bekor qilinmagan) istisnolar uchun audit bir marta: shartli update egallaydi.
  async expireDue(now: number): Promise<number> {
    const at = new Date(now);
    const correlationId = `maintenance-${randomUUID()}`;
    return this.db.transaction(async (tx) => {
      const expired = await tx
        .update(appBlockSuspensions)
        .set({ expiryAuditedAt: at })
        .where(
          and(
            lte(appBlockSuspensions.endsAt, at),
            isNull(appBlockSuspensions.cancelledAt),
            isNull(appBlockSuspensions.expiryAuditedAt),
          ),
        )
        .returning();
      for (const row of expired) {
        await this.audit.write(
          tx,
          {
            organizationId: row.organizationId,
            siteId: row.siteId,
            actorUserId: null,
            action: 'policy.app_block_expired',
            targetType: 'app_block_suspension',
            targetId: row.id,
            result: 'succeeded',
            details: { endsAt: row.endsAt.toISOString() },
          },
          correlationId,
        );
      }
      return expired.length;
    });
  }

  async #counts(db: Db, ids: string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({ id: appBlockSuspensionDevices.suspensionId, n: count() })
      .from(appBlockSuspensionDevices)
      .where(inArray(appBlockSuspensionDevices.suspensionId, ids))
      .groupBy(appBlockSuspensionDevices.suspensionId);
    return new Map(rows.map((r) => [r.id, r.n]));
  }
}
