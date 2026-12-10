import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AccountAction,
  type AccountInventory,
  type AccountPreview,
  type AccountTarget,
  type AccountTargetStatus,
  type AdminMember,
  accountTargetStatusSchema,
  type CreateAccountActionRequest,
  type HelperAccountAction,
  type HelperAccountResult,
  helperStatusSchema,
  type PowerScope,
  type PreviewAccountActionRequest,
} from '@netschool/contracts';
import { and, asc, count, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { Idempotency } from '../../common/idempotency.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { DB, type Db } from '../../db/client.ts';
import { accountActions, accountActionTargets, deviceCapabilities, devices } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import type { AuthenticatedDevice } from '../devices/device-auth.guard.ts';
import { HELPER_STATUS_FRESH_MS } from '../devices/enforcement.ts';
import { requireConfirmation, visibleSitesFilter } from '../power/power.service.ts';
import { authorizeScope, canManage, resolveScope, scopeSummary } from '../power/power-scope.ts';

// Oflayn qurilma shu muddatda olmasa amal `expired` (dizayn §5.3).
export const ACCOUNT_ACTION_TTL_MS = 24 * 60 * 60_000;
const TARGET_INSERT_CHUNK = 1_000;

type ActionRow = typeof accountActions.$inferSelect;
type Summary = Record<AccountTargetStatus, number>;

const emptySummary = () => Object.fromEntries(accountTargetStatusSchema.options.map((s) => [s, 0])) as Summary;

// Har target alohida; summary har holat soni (power amallaridagi kabi).
const viewOf = (action: ActionRow, summary: Summary): AccountAction => ({
  id: action.id,
  type: action.type as AccountAction['type'],
  accounts: action.accounts,
  createdAt: action.createdAt.toISOString(),
  expiresAt: action.expiresAt.toISOString(),
  summary,
});

// Qurilmaga yetkaziladigan eng eski amal; muddati o'tgani worker hali ulgurmagan bo'lsa ham berilmaydi.
export async function pendingAccountActionOf(
  db: Db,
  deviceId: string,
  now: number,
): Promise<HelperAccountAction['action']> {
  const [row] = await db
    .select({ id: accountActions.id, type: accountActions.type, accounts: accountActions.accounts })
    .from(accountActionTargets)
    .innerJoin(accountActions, eq(accountActions.id, accountActionTargets.actionId))
    .where(
      and(
        eq(accountActionTargets.deviceId, deviceId),
        eq(accountActionTargets.status, 'pending'),
        gt(accountActions.expiresAt, new Date(now)),
      ),
    )
    .orderBy(asc(accountActions.createdAt), asc(accountActions.id))
    .limit(1);
  return (row as HelperAccountAction['action'] | undefined) ?? null;
}

// Saqlangan helper holatidan lokal admin a'zolari; inventar yo'q yoki yaroqsiz — null.
function localAdminsOf(helperStatus: unknown): AdminMember[] | null {
  const parsed = helperStatusSchema.safeParse(helperStatus);
  const inventory = parsed.success ? parsed.data.inventory : undefined;
  return inventory ? inventory.admins.filter((a) => a.kind === 'local') : null;
}

// Helper jurnalidagi o'tkazilgan hisoblar (inventardan); inventar yo'q yoki yaroqsiz — bo'sh.
function journaledOf(helperStatus: unknown): string[] {
  const parsed = helperStatusSchema.safeParse(helperStatus);
  return (parsed.success && parsed.data.inventory?.demoted) || [];
}

// Har qurilmadagi nomlar → (nom, qurilmalar soni), registrsiz; ko'p uchragani oldin.
function countByName(perDevice: { name: string }[][]): { name: string; devices: number }[] {
  const found = new Map<string, { name: string; devices: number }>();
  for (const admins of perDevice) {
    for (const { name } of admins) {
      const key = name.toLowerCase();
      const entry = found.get(key) ?? { name, devices: 0 };
      entry.devices += 1;
      found.set(key, entry);
    }
  }
  return [...found.values()].sort((x, y) => y.devices - x.devices || x.name.localeCompare(y.name));
}

@Injectable()
export class AccountsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Idempotency) private readonly idempotency: Idempotency,
  ) {}

  async inventory(ctx: RequestContext, siteId: string | null): Promise<AccountInventory> {
    const scope: PowerScope = siteId ? { kind: 'sites', siteIds: [siteId] } : { kind: 'organization' };
    await this.#authorize(ctx, scope);
    const rows = await this.#helperRows(this.access.actor(ctx).organizationId, scope);
    const reporting = rows.map((r) => localAdminsOf(r.helperStatus)).filter((a) => a !== null);
    return {
      // Ichki Administrator nishon bo'la olmaydi, shu sabab tanlov ro'yxatiga kirmaydi.
      accounts: countByName(reporting.map((admins) => admins.filter((a) => !a.builtin))).map((a) => ({
        name: a.name,
        adminOnDevices: a.devices,
      })),
      devicesTotal: rows.length,
      devicesReporting: reporting.length,
      demoted: await this.#demoted(this.access.actor(ctx).organizationId, rows),
    };
  }

  async preview(ctx: RequestContext, input: PreviewAccountActionRequest): Promise<AccountPreview> {
    await this.#authorize(ctx, input.scope);
    const rows = await this.#helperRows(this.access.actor(ctx).organizationId, input.scope);
    const named = new Set(input.accounts.map((n) => n.toLowerCase()));
    const isTarget = (a: AdminMember) => !a.builtin && named.has(a.name.toLowerCase());
    const inventories = rows.map((r) => localAdminsOf(r.helperStatus));
    const affected = inventories.filter((a) => a !== null).filter((admins) => admins.some(isTarget));
    // Faqat o'tkazish adminlarni kamaytiradi.
    const remaining =
      input.type === 'demote' ? affected.map((admins) => admins.filter((a) => a.enabled && !isTarget(a))) : [];
    const now = this.now();
    return {
      deviceCount: rows.length,
      adminDevices: affected.length,
      noOtherAdmin: remaining.filter((admins) => admins.length === 0).length,
      offline: rows.filter((r) => !r.helperStatusAt || now - r.helperStatusAt.getTime() > HELPER_STATUS_FRESH_MS)
        .length,
      noInventory: inventories.filter((a) => a === null).length,
      remainingAdmins: countByName(remaining),
    };
  }

  async create(
    ctx: RequestContext,
    input: CreateAccountActionRequest,
    key: string,
  ): Promise<{ status: number; body: AccountAction }> {
    const actor = this.access.actor(ctx);
    const siteIds = await this.#authorize(ctx, input.scope);
    const scope = 'POST /account-actions';
    const stored = await this.idempotency.replay<AccountAction>(ctx, scope, key, input);
    if (stored) return stored;
    const found = await resolveScope(this.db, actor.organizationId, input.scope);
    if (found.length === 0) throw new ApiError('conflict', 'No devices in scope');
    requireConfirmation(found.length, input.confirmDeviceCount);
    const now = this.now();
    const at = new Date(now);

    return this.idempotency.run(ctx, scope, key, input, 202, async (tx) => {
      const [action] = await tx
        .insert(accountActions)
        .values({
          organizationId: actor.organizationId,
          type: input.type,
          accounts: input.accounts,
          scope: input.scope,
          siteIds,
          requestedBy: actor.userId,
          createdAt: at,
          expiresAt: new Date(now + ACCOUNT_ACTION_TTL_MS),
        })
        .returning();
      if (!action) throw new Error('account action insert failed');
      // Hisob amallarini faqat Windows helper bajaradi: Unix qurilmaga (P2h gacha) target darhol `unsupported_os` bilan
      // yakunlanadi, aks holda 24 soat `pending` turib `expired` ("oflayn") bo'lib qolardi. Hisobot yo'q — noma'lum OS.
      const ids = found.map((d) => d.id);
      const deviceRows = await tx
        .select({
          id: devices.id,
          key: devices.helperPublicKey,
          os: sql<string | null>`${deviceCapabilities.report} ->> 'os'`,
        })
        .from(devices)
        .leftJoin(deviceCapabilities, eq(deviceCapabilities.deviceId, devices.id))
        .where(inArray(devices.id, ids));
      const failure = new Map<string, 'no_helper' | 'unsupported_os'>();
      for (const r of deviceRows) {
        if (r.key === null) failure.set(r.id, 'no_helper');
        else if (r.os !== null && r.os !== 'windows') failure.set(r.id, 'unsupported_os');
      }
      // Bo'laklab: PostgreSQL parametrlar chegarasi (power amallaridagi kabi).
      for (let i = 0; i < found.length; i += TARGET_INSERT_CHUNK) {
        await tx.insert(accountActionTargets).values(
          found.slice(i, i + TARGET_INSERT_CHUNK).map((d) => ({
            actionId: action.id,
            deviceId: d.id,
            organizationId: actor.organizationId,
            siteId: d.siteId,
            status: failure.has(d.id) ? 'failed' : 'pending',
            reason: failure.get(d.id) ?? null,
            finishedAt: failure.has(d.id) ? at : null,
            updatedAt: at,
          })),
        );
      }
      await this.audit.write(
        tx,
        {
          organizationId: actor.organizationId,
          siteId: siteIds.length === 1 ? (siteIds[0] ?? null) : null,
          actorUserId: actor.userId,
          action: 'account.request',
          targetType: 'account_action',
          targetId: action.id,
          result: 'succeeded',
          details: {
            type: input.type,
            accounts: input.accounts,
            scope: scopeSummary(input.scope),
            deviceCount: found.length,
            noHelper: [...failure.values()].filter((r) => r === 'no_helper').length,
            unsupportedOs: [...failure.values()].filter((r) => r === 'unsupported_os').length,
          },
        },
        ctx.correlationId,
      );
      // Darhol yakunlangan target'lar ham qurilma natijasi: har biri auditda (dizayn §5.3).
      for (const d of found.filter((x) => failure.has(x.id))) {
        await this.#auditResult(
          tx,
          { organizationId: actor.organizationId, siteId: d.siteId, deviceId: d.id },
          'failed',
          ctx.correlationId,
          { actionId: action.id, type: input.type, status: 'failed', reason: failure.get(d.id) },
        );
      }
      const [view] = await this.#summaries(tx, [action]);
      if (!view) throw new Error('account action view missing');
      return view;
    });
  }

  async list(ctx: RequestContext, limit: number): Promise<AccountAction[]> {
    const actor = this.access.actor(ctx);
    const allowed = visibleSitesFilter(actor);
    if (allowed !== null && allowed.length === 0) {
      return this.access.deny(ctx, 'policy.manage', { targetType: 'account_action', targetId: 'list' });
    }
    const rows = await this.db
      .select()
      .from(accountActions)
      .where(
        and(
          eq(accountActions.organizationId, actor.organizationId),
          allowed === null
            ? undefined
            : sql`${accountActions.scope} ->> 'kind' <> 'organization' and ${accountActions.siteIds} <@ ${JSON.stringify(allowed)}::jsonb`,
        ),
      )
      .orderBy(desc(accountActions.createdAt), desc(accountActions.id))
      .limit(limit);
    // SQL filtri bilan bir xil qoida (authorize) — ikkinchi himoya.
    return this.#summaries(
      this.db,
      rows.filter((r) => canManage(actor, r.organizationId, r.scope as PowerScope, r.siteIds, 'policy.manage')),
    );
  }

  async get(ctx: RequestContext, id: string): Promise<AccountAction> {
    const actor = this.access.actor(ctx);
    const [action] = isUuid(id)
      ? await this.db
          .select()
          .from(accountActions)
          .where(and(eq(accountActions.id, id), eq(accountActions.organizationId, actor.organizationId)))
      : [];
    if (
      !action ||
      !canManage(actor, action.organizationId, action.scope as PowerScope, action.siteIds, 'policy.manage')
    ) {
      return this.access.deny(ctx, 'policy.manage', { targetType: 'account_action', targetId: id });
    }
    return this.#withTargets(action);
  }

  // Qurilma natijasi. Muddati o'tgan target ham yoziladi (helper amalni bajarib bo'lgan); yakunlangani o'zgarmaydi.
  async report(
    device: AuthenticatedDevice,
    actionId: string,
    { results }: HelperAccountResult,
    correlationId: string,
  ): Promise<void> {
    if (!isUuid(actionId)) throw new ApiError('scope_denied');
    const mine = and(eq(accountActionTargets.actionId, actionId), eq(accountActionTargets.deviceId, device.id));
    await this.db.transaction(async (tx) => {
      // Qator qulfi: parallel natija va muddat tugashi navbatma-navbat bajariladi.
      const [target] = await tx.select().from(accountActionTargets).where(mine).for('update');
      if (!target) throw new ApiError('scope_denied');
      if (target.status === 'done' || target.status === 'failed') return;
      const [action] = await tx.select().from(accountActions).where(eq(accountActions.id, actionId));
      if (!action) throw new Error('account action missing');
      const succeeded = new Set(results.filter((r) => r.outcome === 'done').map((r) => r.account.toLowerCase()));
      // `done` — faqat har so'ralgan hisob bajarilgan va birorta xato yo'q bo'lsa.
      const done =
        results.every((r) => r.outcome === 'done') && action.accounts.every((n) => succeeded.has(n.toLowerCase()));
      const status = done ? 'done' : 'failed';
      const at = new Date(this.now());
      await tx.update(accountActionTargets).set({ status, results, finishedAt: at, updatedAt: at }).where(mine);
      await this.#auditResult(tx, target, done ? 'succeeded' : 'failed', correlationId, {
        actionId,
        type: action.type,
        status,
        results,
      });
    });
  }

  // Olinmagan amallar: muddati tugagach `expired`. Shartli update — natija kelgan target'ga tegilmaydi.
  async expireDue(now: number): Promise<number> {
    const at = new Date(now);
    const correlationId = `maintenance-${randomUUID()}`;
    return this.db.transaction(async (tx) => {
      const expired = await tx
        .update(accountActionTargets)
        .set({ status: 'expired', finishedAt: at, updatedAt: at })
        .from(accountActions)
        .where(
          and(
            eq(accountActions.id, accountActionTargets.actionId),
            eq(accountActionTargets.status, 'pending'),
            lte(accountActions.expiresAt, at),
          ),
        )
        .returning({
          actionId: accountActionTargets.actionId,
          deviceId: accountActionTargets.deviceId,
          organizationId: accountActionTargets.organizationId,
          siteId: accountActionTargets.siteId,
          type: accountActions.type,
        });
      for (const target of expired) {
        await this.#auditResult(tx, target, 'failed', correlationId, {
          actionId: target.actionId,
          type: target.type,
          status: 'expired',
        });
      }
      return expired.length;
    });
  }

  #auditResult(
    tx: Db,
    target: { organizationId: string; siteId: string; deviceId: string },
    result: 'succeeded' | 'failed',
    correlationId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.write(
      tx,
      {
        organizationId: target.organizationId,
        siteId: target.siteId,
        actorUserId: null,
        action: 'account.result',
        targetType: 'device',
        targetId: target.deviceId,
        result,
        details,
      },
      correlationId,
    );
  }

  #authorize(ctx: RequestContext, scope: PowerScope): Promise<string[]> {
    const on = { targetType: 'account_scope', targetId: scope.kind };
    return authorizeScope(this.db, this.access, ctx, scope, on, 'policy.manage');
  }

  async #helperRows(organizationId: string, scope: PowerScope) {
    const found = await resolveScope(this.db, organizationId, scope);
    return this.db
      .select({ id: devices.id, helperStatus: devices.helperStatus, helperStatusAt: devices.helperStatusAt })
      .from(devices)
      .where(
        inArray(
          devices.id,
          found.map((d) => d.id),
        ),
      )
      .orderBy(asc(devices.hostname), asc(devices.id));
  }

  // Shu qurilmalarda haqiqatan o'tkazilgan nomlar: target `failed` bo'lsa ham hisob natijasi `done` bo'lishi mumkin;
  // `already_standard`ni NetSchool o'tkazmagan. Helper jurnalidagi nomlar ham qo'shiladi (qayta o'rnatilgach qurilma
  // ID'si yangi; helper o'tkazib, jurnalga natijani yozmay qulagan bo'lsa ham). Bir qurilmada nom bir marta sanaladi.
  async #demoted(
    organizationId: string,
    deviceRows: { id: string; helperStatus: unknown }[],
  ): Promise<AccountInventory['demoted']> {
    const deviceIds = deviceRows.map((d) => d.id);
    const rows = await this.db
      .select({ deviceId: accountActionTargets.deviceId, results: accountActionTargets.results })
      .from(accountActionTargets)
      .innerJoin(accountActions, eq(accountActions.id, accountActionTargets.actionId))
      .where(
        and(
          eq(accountActionTargets.organizationId, organizationId),
          eq(accountActions.type, 'demote'),
          inArray(accountActionTargets.deviceId, deviceIds),
        ),
      );
    const perDevice = new Map<string, Map<string, { name: string }>>();
    for (const { id, helperStatus } of deviceRows) {
      perDevice.set(id, new Map(journaledOf(helperStatus).map((name) => [name.toLowerCase(), { name }])));
    }
    for (const { deviceId, results } of rows) {
      const names = perDevice.get(deviceId) ?? new Map<string, { name: string }>();
      for (const r of results) {
        if (r.outcome === 'done' && r.code !== 'already_standard')
          names.set(r.account.toLowerCase(), { name: r.account });
      }
      perDevice.set(deviceId, names);
    }
    return countByName([...perDevice.values()].map((names) => [...names.values()]));
  }

  // Ro'yxat va yaratish: target'lar yuklanmaydi (minglab qurilma), faqat holat sonlari.
  async #summaries(db: Db, actions: ActionRow[]): Promise<AccountAction[]> {
    if (actions.length === 0) return [];
    const rows = await db
      .select({ actionId: accountActionTargets.actionId, status: accountActionTargets.status, devices: count() })
      .from(accountActionTargets)
      .where(
        inArray(
          accountActionTargets.actionId,
          actions.map((a) => a.id),
        ),
      )
      .groupBy(accountActionTargets.actionId, accountActionTargets.status);
    return actions.map((action) => {
      const summary = emptySummary();
      for (const r of rows) if (r.actionId === action.id) summary[r.status as AccountTargetStatus] = r.devices;
      return viewOf(action, summary);
    });
  }

  // Summary shu qatorlardan: parallel natija son bilan ro'yxatni ajratib qo'ymaydi.
  async #withTargets(action: ActionRow): Promise<AccountAction> {
    const rows = await this.db
      .select({ target: accountActionTargets, hostname: devices.hostname })
      .from(accountActionTargets)
      .innerJoin(devices, eq(devices.id, accountActionTargets.deviceId))
      .where(eq(accountActionTargets.actionId, action.id))
      .orderBy(asc(devices.hostname), asc(accountActionTargets.deviceId));
    const summary = emptySummary();
    for (const { target } of rows) summary[target.status as AccountTargetStatus] += 1;
    return {
      ...viewOf(action, summary),
      targets: rows.map(
        ({ target, hostname }): AccountTarget => ({
          deviceId: target.deviceId,
          hostname,
          siteId: target.siteId,
          status: target.status as AccountTarget['status'],
          reason: target.reason as AccountTarget['reason'],
          results: target.results,
          finishedAt: target.finishedAt?.toISOString() ?? null,
        }),
      ),
    };
  }
}
