import { randomUUID } from 'node:crypto';
import {
  accountActionSchema,
  accountInventorySchema,
  accountPreviewSchema,
  type HelperAccountResult,
} from '@netschool/contracts';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { accountActions, accountActionTargets, auditEvents, devices, idempotencyKeys } from '../src/db/schema.ts';
import { ACCOUNT_ACTION_TTL_MS, AccountsService } from '../src/modules/accounts/accounts.service.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { setCapabilities } from './support/caps.ts';
import { type DeviceKey, deviceRequest, helperRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

const ACTIONS = '/api/v1/account-actions';
const PREVIEW = `${ACTIONS}/preview`;
const INVENTORY = `${ACTIONS}/inventory`;
const LOCK_STATE = '/api/v1/device/helper/lock-state';
const PENDING = '/api/v1/device/helper/account-action';
const resultPath = (id: string) => `${PENDING}/${id}/result`;

interface Pc {
  id: string;
  key: DeviceKey;
  helper: DeviceKey;
}

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let otherSiteId: string;
let roomId: string;
let admin: string;
let it: string;
let a: Pc;

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  now += 61_000;
  await app.db.reset();
  ({ orgId, siteId, otherSiteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  admin = await loginAs(app, 'admin1');
  it = await loginAs(app, 'it1');
  a = await pc(siteId, { roomId });
});
afterAll(async () => {
  await app?.close();
});

async function pc(
  site: string,
  opts: { roomId?: string; hostname?: string; org?: string; noHelper?: boolean } = {},
): Promise<Pc> {
  const key = makeDeviceKey();
  const helper = makeDeviceKey();
  const id = await seedDevice(app.db.db, opts.org ?? orgId, site, key.publicKey, {
    roomId: opts.roomId,
    hostname: opts.hostname,
    helperKey: opts.noHelper ? undefined : helper,
  });
  return { id, key, helper };
}

const member = (name: string, extra: Record<string, unknown> = {}) => ({
  sid: `S-1-5-21-1-2-3-${1000 + name.length}`,
  name,
  kind: 'local',
  enabled: true,
  builtin: false,
  ...extra,
});

async function setInventory(deviceId: string, admins: unknown[] | null, at = now, demoted?: string[]): Promise<void> {
  const status = {
    version: '0.1.0',
    hook: 'active',
    policy: 'active',
    processGuard: 'off',
    cad: 'blocked',
    companion: 'running',
    meshAgent: 'running',
    ...(admins
      ? { inventory: { admins, consoleUser: null, domainJoined: false, edition: 'Pro', build: 26100, demoted } }
      : {}),
  };
  await app.db.db
    .update(devices)
    .set({ helperStatus: status, helperStatusAt: new Date(at) })
    .where(eq(devices.id, deviceId));
}

const asHelper = (device: Pc, method: string, path: string, body?: unknown) => {
  now += 1;
  return helperRequest(app, device.helper, device.id, method, path, body, now);
};
const devicesScope = (...list: Pc[]) => ({ kind: 'devices', deviceIds: list.map((d) => d.id) });
const demote = (scope: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'demote',
  scope,
  accounts: ['student'],
  ...extra,
});
const create = (body: unknown, cookie = admin, key: string = randomUUID()) =>
  app.request('POST', ACTIONS, { body, cookie, headers: { 'idempotency-key': key } });
const targetOf = async (actionId: string, deviceId: string) => {
  const [row] = await app.db.db
    .select()
    .from(accountActionTargets)
    .where(and(eq(accountActionTargets.actionId, actionId), eq(accountActionTargets.deviceId, deviceId)));
  if (!row) throw new Error('target');
  return row;
};
const auditOf = (action: string) => app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action));
const getAction = async (id: string, cookie = admin) => (await app.request('GET', `${ACTIONS}/${id}`, { cookie })).json;
const counts = (some: Partial<Record<'pending' | 'done' | 'failed' | 'expired', number>>) => ({
  pending: 0,
  done: 0,
  failed: 0,
  expired: 0,
  ...some,
});
const denials = async () => (await auditOf('policy.manage')).filter((x) => x.result === 'denied');
const done = { results: [{ account: 'student', outcome: 'done' }] };
const worker = () => app.get<MaintenanceWorker>(MaintenanceWorker);

describe('account actions: authorization', () => {
  test('it_support demotes accounts only in their own site', async () => {
    const foreign = await pc(otherSiteId, { hostname: 'pc-b' });
    const own = await create(demote(devicesScope(a)), it);
    expect(own.status).toBe(202);
    expect(accountActionSchema.safeParse(own.json).success).toBe(true);

    for (const scope of [
      devicesScope(foreign),
      { kind: 'sites', siteIds: [otherSiteId] },
      { kind: 'organization' },
      { kind: 'devices', deviceIds: [a.id, foreign.id] },
    ]) {
      const res = await create(demote(scope, { confirmDeviceCount: 2 }), it);
      expect(res.status, JSON.stringify(scope)).toBe(403);
      expect(res.json.error.code).toBe('scope_denied');
      const preview = await app.request('POST', PREVIEW, { body: demote(scope), cookie: it });
      expect(preview.status).toBe(403);
    }
    expect((await app.request('GET', `${INVENTORY}?siteId=${otherSiteId}`, { cookie: it })).status).toBe(403);
    expect((await app.request('GET', INVENTORY, { cookie: it })).status).toBe(403);
    expect((await app.request('GET', `${INVENTORY}?siteId=${siteId}`, { cookie: it })).status).toBe(200);
    expect((await denials()).length).toBeGreaterThanOrEqual(10);
    expect(await app.db.db.select().from(accountActions)).toHaveLength(1);

    // Boshqa tashkilot: na qurilmasi, na site'i, na amali ko'rinadi.
    const other = await seedOrg(app.db.db, 'Maktab 2');
    await seedUser(app.db.db, other.orgId, 'admin2', [{ role: 'school_admin', siteId: null }]);
    const stranger = await loginAs(app, 'admin2');
    expect((await create(demote(devicesScope(a)), stranger)).status).toBe(403);
    expect((await create(demote({ kind: 'rooms', roomIds: [roomId] }), stranger)).status).toBe(403);
    expect((await app.request('GET', `${INVENTORY}?siteId=${siteId}`, { cookie: stranger })).status).toBe(403);
    expect((await app.request('GET', `${ACTIONS}/${own.json.id}`, { cookie: stranger })).status).toBe(403);
    expect((await app.request('GET', ACTIONS, { cookie: stranger })).json).toEqual({ actions: [] });
  });

  test('list and get show only actions inside the viewer sites', async () => {
    const foreign = await pc(otherSiteId, { hostname: 'pc-b' });
    const mine = (await create(demote(devicesScope(a)))).json;
    const theirs = (await create(demote(devicesScope(foreign)))).json;
    const whole = (await create(demote({ kind: 'organization' }, { confirmDeviceCount: 2 }))).json;
    const ids = async (cookie: string) =>
      (await app.request('GET', ACTIONS, { cookie })).json.actions.map((x: { id: string }) => x.id).sort();
    expect(await ids(admin)).toEqual([mine.id, theirs.id, whole.id].sort());
    expect(await ids(it)).toEqual([mine.id]);
    const got = await app.request('GET', `${ACTIONS}/${mine.id}`, { cookie: it });
    expect(got.status).toBe(200);
    expect(got.json).toEqual({ ...mine, targets: [expect.objectContaining({ deviceId: a.id, status: 'pending' })] });
    for (const id of [theirs.id, whole.id, randomUUID(), 'nope']) {
      expect((await app.request('GET', `${ACTIONS}/${id}`, { cookie: it })).status).toBe(403);
    }
  });

  test('teacher cannot preview, create or read inventory', async () => {
    await seedUser(app.db.db, orgId, 't1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
    await seedUser(app.db.db, orgId, 's1', [{ role: 'student', siteId }]);
    const action = (await create(demote(devicesScope(a)))).json;
    for (const name of ['t1', 's1']) {
      const cookie = await loginAs(app, name);
      const scope = { kind: 'rooms', roomIds: [roomId] };
      expect((await app.request('POST', PREVIEW, { body: demote(scope), cookie })).status).toBe(403);
      expect((await create(demote(scope), cookie)).status).toBe(403);
      expect((await app.request('GET', `${INVENTORY}?siteId=${siteId}`, { cookie })).status).toBe(403);
      expect((await app.request('GET', ACTIONS, { cookie })).status).toBe(403);
      expect((await app.request('GET', `${ACTIONS}/${action.id}`, { cookie })).status).toBe(403);
    }
    expect(await app.db.db.select().from(accountActions)).toHaveLength(1);
    expect((await app.request('GET', ACTIONS)).status).toBe(401);
  });
});

describe('account actions: create', () => {
  test('more than one device needs the exact confirmDeviceCount', async () => {
    await pc(siteId, { roomId, hostname: 'pc-02' });
    const scope = { kind: 'rooms', roomIds: [roomId] };
    for (const confirmDeviceCount of [undefined, 1, 3]) {
      const res = await create(demote(scope, { confirmDeviceCount }));
      expect(res.status).toBe(409);
      expect(res.json.error.code).toBe('confirmation_required');
    }
    expect(await app.db.db.select().from(accountActions)).toHaveLength(0);
    const ok = await create(demote(scope, { confirmDeviceCount: 2 }));
    expect(ok.status).toBe(202);
    expect(ok.json.summary).toEqual(counts({ pending: 2 }));
    expect(Date.parse(ok.json.expiresAt) - Date.parse(ok.json.createdAt)).toBe(ACCOUNT_ACTION_TTL_MS);
    const [audit] = await auditOf('account.request');
    expect(audit).toMatchObject({ siteId, targetId: ok.json.id, result: 'succeeded' });
    expect(audit?.details).toMatchObject({ type: 'demote', accounts: ['student'], deviceCount: 2, noHelper: 0 });
  });

  test('same Idempotency-Key creates one action', async () => {
    const key = randomUUID();
    const first = await create(demote(devicesScope(a)), admin, key);
    const again = await create(demote(devicesScope(a)), admin, key);
    expect(again.status).toBe(202);
    expect(again.json).toEqual(first.json);
    const changed = await create({ ...demote(devicesScope(a)), type: 'restore' }, admin, key);
    expect(changed.status).toBe(409);
    expect(await app.db.db.select().from(accountActions)).toHaveLength(1);
    expect(await auditOf('account.request')).toHaveLength(1);
    const noKey = await app.request('POST', ACTIONS, { body: demote(devicesScope(a)), cookie: admin });
    expect(noKey.status).toBe(400);
  });

  test('only get returns targets; create, list and the stored idempotency body carry counts', async () => {
    await pc(siteId, { hostname: 'pc-02', noHelper: true });
    const scope = { kind: 'sites', siteIds: [siteId] };
    const created = await create(demote(scope, { confirmDeviceCount: 2 }));
    expect(created.status).toBe(202);
    const listed = (await app.request('GET', ACTIONS, { cookie: admin })).json.actions;
    const [stored] = await app.db.db.select().from(idempotencyKeys);
    for (const body of [created.json, listed[0], stored?.responseBody]) {
      expect(accountActionSchema.safeParse(body).success).toBe(true);
      expect(body).not.toHaveProperty('targets');
      expect(body).toMatchObject({ id: created.json.id, summary: counts({ pending: 1, failed: 1 }) });
    }
    expect((await asHelper(a, 'PUT', resultPath(created.json.id), done)).status).toBe(204);
    const got = await getAction(created.json.id);
    expect(accountActionSchema.safeParse(got).success).toBe(true);
    expect(got.summary).toEqual(counts({ done: 1, failed: 1 }));
    expect(got.targets).toHaveLength(2);
    // Har amalning soni o'ziniki.
    now += 1_000;
    const next = (await create(demote(devicesScope(a)))).json;
    const both = (await app.request('GET', ACTIONS, { cookie: admin })).json.actions;
    expect(both.map((x: { id: string; summary: unknown }) => [x.id, x.summary])).toEqual([
      [next.id, counts({ pending: 1 })],
      [created.json.id, counts({ done: 1, failed: 1 })],
    ]);
  });

  test('a device without a helper key fails with no_helper', async () => {
    const bare = await pc(siteId, { hostname: 'pc-02', noHelper: true });
    const bare2 = await pc(siteId, { hostname: 'pc-03', noHelper: true });
    const retired = await pc(siteId, { hostname: 'pc-04' });
    await app.db.db
      .update(devices)
      .set({ retiredAt: new Date(now) })
      .where(eq(devices.id, retired.id));
    const key = randomUUID();
    const body = demote({ kind: 'sites', siteIds: [siteId] }, { confirmDeviceCount: 3 });
    const res = await create(body, admin, key);
    expect(res.status).toBe(202);
    expect(res.json.summary).toEqual(counts({ pending: 1, failed: 2 }));
    const { targets } = await getAction(res.json.id);
    expect(targets).toMatchObject([
      { deviceId: a.id, status: 'pending', reason: null, results: [], finishedAt: null },
      { deviceId: bare.id, hostname: 'pc-02', siteId, status: 'failed', reason: 'no_helper', results: [] },
      { deviceId: bare2.id, status: 'failed', reason: 'no_helper' },
    ]);
    expect(targets).toHaveLength(3);
    expect(targets[1].finishedAt).toEqual(expect.any(String));
    // Darhol yakunlangan har target ham auditda; takroriy so'rov qayta yozmaydi.
    expect((await create(body, admin, key)).status).toBe(202);
    const audit = await auditOf('account.result');
    expect(audit.map((x) => x.targetId).sort()).toEqual([bare.id, bare2.id].sort());
    for (const row of audit) {
      expect(row).toMatchObject({
        organizationId: orgId,
        siteId,
        actorUserId: null,
        targetType: 'device',
        result: 'failed',
        details: { actionId: res.json.id, type: 'demote', status: 'failed', reason: 'no_helper' },
      });
    }
  });

  test('a device reporting a non-Windows OS fails with unsupported_os instead of waiting', async () => {
    const mac = await pc(siteId, { hostname: 'pc-05' });
    await setCapabilities(app.db.db, orgId, mac.id, {}, 'macos');
    await setCapabilities(app.db.db, orgId, a.id, {}, 'windows');
    const res = await create(demote({ kind: 'sites', siteIds: [siteId] }, { confirmDeviceCount: 2 }));
    expect(res.status).toBe(202);
    expect(res.json.summary).toEqual(counts({ pending: 1, failed: 1 }));
    const { targets } = await getAction(res.json.id);
    expect(accountActionSchema.safeParse(await getAction(res.json.id)).success).toBe(true);
    expect(targets).toMatchObject([
      { deviceId: a.id, status: 'pending', reason: null },
      { deviceId: mac.id, status: 'failed', reason: 'unsupported_os' },
    ]);
    expect((await auditOf('account.result')).map((x) => x.details)).toMatchObject([{ reason: 'unsupported_os' }]);
  });

  test('a scope without devices is a conflict', async () => {
    const res = await create(demote({ kind: 'sites', siteIds: [otherSiteId] }));
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('conflict');
  });

  test('account names with a domain separator are rejected', async () => {
    const bad = [
      ['DOM\\x'],
      ['a/b'],
      ['user@dom'],
      ['  '],
      ['x'.repeat(105)],
      ['nul\u0000'],
      [],
      ['Student', 'student '],
      Array.from({ length: 11 }, (_, i) => `u${i}`),
    ];
    for (const accounts of bad) {
      const body = { type: 'demote', scope: devicesScope(a), accounts };
      const res = await create(body);
      expect(res.status, JSON.stringify(accounts)).toBe(400);
      expect(res.json.error.code).toBe('validation_failed');
      expect((await app.request('POST', PREVIEW, { body, cookie: admin })).status).toBe(400);
    }
    const trimmed = await create({ type: 'demote', scope: devicesScope(a), accounts: ['  student  '] });
    expect(trimmed.json.accounts).toEqual(['student']);
  });
});

describe('account actions: preview and inventory', () => {
  test('preview counts devices where no other local admin remains', async () => {
    const b = await pc(siteId, { hostname: 'pc-02' });
    const silent = await pc(siteId, { hostname: 'pc-03' });
    const standard = await pc(siteId, { hostname: 'pc-04' });
    // Domen guruhi, o'chirilgan hisob va nishonning o'zi "boshqa lokal admin" hisoblanmaydi.
    await setInventory(a.id, [
      member('Student'),
      member('DOM\\Admins', { kind: 'group' }),
      member('Administrator', { enabled: false, builtin: true }),
    ]);
    await setInventory(b.id, [member('student'), member('itadmin')], now - 90_001);
    await setInventory(silent.id, null);
    await setInventory(standard.id, [member('itadmin')]);
    const body = demote({ kind: 'sites', siteIds: [siteId] });
    const res = await app.request('POST', PREVIEW, { body, cookie: admin });
    expect(res.status).toBe(200);
    expect(accountPreviewSchema.safeParse(res.json).success).toBe(true);
    expect(res.json).toEqual({
      deviceCount: 4,
      adminDevices: 2,
      noOtherAdmin: 1,
      offline: 1,
      noInventory: 1,
      remainingAdmins: [{ name: 'itadmin', devices: 1 }],
    });
    // Qaytarish hech kimni Administrators'dan chiqarmaydi.
    const restore = await app.request('POST', PREVIEW, { body: { ...body, type: 'restore' }, cookie: admin });
    expect(restore.json).toMatchObject({ adminDevices: 2, noOtherAdmin: 0, remainingAdmins: [] });
    expect(await app.db.db.select().from(accountActions)).toHaveLength(0);
  });

  test('inventory lists local admin accounts of the scope', async () => {
    const b = await pc(siteId, { hostname: 'pc-02' });
    const foreign = await pc(otherSiteId, { hostname: 'pc-b' });
    await pc(siteId, { hostname: 'pc-03' });
    await setInventory(a.id, [
      member('student'),
      member('DOM\\x', { kind: 'domain' }),
      member('Administrator', { builtin: true }),
    ]);
    await setInventory(b.id, [member('Student'), member('itadmin')]);
    await setInventory(foreign.id, [member('elsewhere')]);
    const res = await app.request('GET', `${INVENTORY}?siteId=${siteId}`, { cookie: it });
    expect(res.status).toBe(200);
    expect(accountInventorySchema.safeParse(res.json).success).toBe(true);
    expect(res.json).toEqual({
      accounts: [
        { name: 'student', adminOnDevices: 2 },
        { name: 'itadmin', adminOnDevices: 1 },
      ],
      devicesTotal: 3,
      devicesReporting: 2,
      demoted: [],
    });
    const whole = await app.request('GET', INVENTORY, { cookie: admin });
    expect(whole.json).toMatchObject({ devicesTotal: 4, devicesReporting: 3 });
    expect((await app.request('GET', `${INVENTORY}?siteId=nope`, { cookie: admin })).status).toBe(400);
  });
});

describe('account actions: demoted names for restore', () => {
  const both = ['student', 'guest1'];
  const ok = (account: string, code?: string) => ({ account, outcome: 'done', ...(code ? { code } : {}) });
  const no = (account: string) => ({ account, outcome: 'failed', code: 'account_not_found' });
  const report = async (actionId: string, device: Pc, results: unknown[]) =>
    expect((await asHelper(device, 'PUT', resultPath(actionId), { results })).status).toBe(204);
  const demotedOf = async (cookie: string, query = '') => {
    const res = await app.request('GET', `${INVENTORY}${query}`, { cookie });
    expect(res.status).toBe(200);
    expect(accountInventorySchema.safeParse(res.json).success).toBe(true);
    return res.json.demoted;
  };

  test('a partly failed multi-account demote still offers the demoted names', async () => {
    const b = await pc(siteId, { hostname: 'pc-02' });
    const body = { ...demote(devicesScope(a, b)), accounts: both, confirmDeviceCount: 2 };
    const action = (await create(body)).json;
    await report(action.id, a, [ok('student', 'relogon_required'), no('guest1')]);
    await report(action.id, b, [no('student'), ok('guest1')]);
    expect((await getAction(action.id)).summary).toEqual(counts({ failed: 2 }));
    // Bir qurilmadagi takroriy o'tkazish qayta sanalmaydi; restore natijalari ro'yxatga kirmaydi.
    now += 1_000;
    const again = (await create(demote(devicesScope(a)))).json;
    await report(again.id, a, [ok('Student')]);
    now += 1_000;
    const restore = (await create({ type: 'restore', scope: devicesScope(a), accounts: ['other'] })).json;
    await report(restore.id, a, [ok('other')]);
    const demoted = await demotedOf(admin);
    expect(demoted.map((d: { name: string; devices: number }) => [d.name.toLowerCase(), d.devices])).toEqual([
      ['guest1', 1],
      ['student', 1],
    ]);
  });

  test('it_support sees names from an organization-wide demote only for own site', async () => {
    const foreign = await pc(otherSiteId, { hostname: 'pc-b' });
    const retired = await pc(siteId, { hostname: 'pc-02' });
    const body = { ...demote({ kind: 'organization' }), accounts: both, confirmDeviceCount: 3 };
    const action = (await create(body)).json;
    await report(action.id, a, [ok('student'), no('guest1')]);
    await report(action.id, foreign, [no('student'), ok('guest1')]);
    await report(action.id, retired, [ok('student'), ok('guest1')]);
    await app.db.db
      .update(devices)
      .set({ retiredAt: new Date(now) })
      .where(eq(devices.id, retired.id));
    expect(await demotedOf(it, `?siteId=${siteId}`)).toEqual([{ name: 'student', devices: 1 }]);
    expect(await demotedOf(admin, `?siteId=${otherSiteId}`)).toEqual([{ name: 'guest1', devices: 1 }]);
    expect(await demotedOf(admin)).toEqual([
      { name: 'guest1', devices: 1 },
      { name: 'student', devices: 1 },
    ]);
    expect((await app.request('GET', `${INVENTORY}?siteId=${otherSiteId}`, { cookie: it })).status).toBe(403);
  });

  test('already_standard is not offered for restore', async () => {
    const action = (await create({ ...demote(devicesScope(a)), accounts: both })).json;
    await report(action.id, a, [ok('student', 'already_standard'), ok('guest1')]);
    expect(await demotedOf(admin)).toEqual([{ name: 'guest1', devices: 1 }]);
  });

  // Qayta o'rnatilgan helper yangi qurilma ID'si oladi: eski natijalar unga bog'lanmaydi, nomlar helper jurnalidan.
  test('names journaled by the helper are offered too, once per device', async () => {
    const b = await pc(siteId, { hostname: 'pc-02' });
    const foreign = await pc(otherSiteId, { hostname: 'pc-b' });
    const action = (await create(demote(devicesScope(a)))).json;
    await report(action.id, a, [ok('student')]);
    await setInventory(a.id, [], now, ['Student']);
    await setInventory(b.id, [], now, ['student', 'guest1']);
    await setInventory(foreign.id, [], now, ['guest1']);
    const site = [
      { name: 'student', devices: 2 },
      { name: 'guest1', devices: 1 },
    ];
    expect(await demotedOf(admin, `?siteId=${siteId}`)).toEqual(site);
    expect(await demotedOf(it, `?siteId=${siteId}`)).toEqual(site);
    expect(await demotedOf(admin)).toEqual([
      { name: 'guest1', devices: 2 },
      { name: 'student', devices: 2 },
    ]);
  });

  test('another organization results never appear', async () => {
    const other = await seedOrg(app.db.db, 'Maktab 2');
    await seedUser(app.db.db, other.orgId, 'admin2', [{ role: 'school_admin', siteId: null }]);
    const stranger = await loginAs(app, 'admin2');
    const alien = await pc(other.siteId, { org: other.orgId });
    const action = (await create(demote(devicesScope(alien)), stranger)).json;
    await report(action.id, alien, [ok('student')]);
    expect(await demotedOf(stranger)).toEqual([{ name: 'student', devices: 1 }]);
    expect(await demotedOf(admin)).toEqual([]);
    expect(await demotedOf(it, `?siteId=${siteId}`)).toEqual([]);
  });
});

describe('account actions: helper delivery', () => {
  test('lock-state hints the oldest pending action and the helper fetches it', async () => {
    expect((await asHelper(a, 'GET', LOCK_STATE)).json.accountAction).toBeNull();
    expect((await asHelper(a, 'GET', PENDING)).json).toEqual({ action: null });
    const first = (await create(demote(devicesScope(a)))).json;
    now += 1_000;
    const second = (await create({ ...demote(devicesScope(a)), type: 'restore' })).json;
    expect((await asHelper(a, 'GET', LOCK_STATE)).json.accountAction).toBe(first.id);
    expect((await asHelper(a, 'GET', PENDING)).json).toEqual({
      action: { id: first.id, type: 'demote', accounts: ['student'] },
    });
    expect((await asHelper(a, 'PUT', resultPath(first.id), done)).status).toBe(204);
    expect((await asHelper(a, 'GET', LOCK_STATE)).json.accountAction).toBe(second.id);
    // Boshqa qurilmaning amali ko'rinmaydi; Companion kaliti bu yo'llarda o'tmaydi.
    const b = await pc(siteId, { hostname: 'pc-02' });
    expect((await asHelper(b, 'GET', LOCK_STATE)).json.accountAction).toBeNull();
    expect((await asHelper(b, 'GET', PENDING)).json).toEqual({ action: null });
    for (const [method, path, body] of [
      ['GET', PENDING, undefined],
      ['PUT', resultPath(second.id), done],
    ] as const) {
      now += 1;
      expect((await deviceRequest(app, a.key, a.id, method, path, body, now)).status).toBe(401);
    }
    expect((await targetOf(second.id, a.id)).status).toBe('pending');
  });

  test('helper result marks the target done and writes account.result audit', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    const results = [{ account: 'Student', outcome: 'done', code: 'relogon_required' }];
    expect((await asHelper(a, 'PUT', resultPath(action.id), { results })).status).toBe(204);
    const row = await targetOf(action.id, a.id);
    expect(row).toMatchObject({ status: 'done', reason: null, results });
    expect(row.finishedAt?.getTime()).toBe(now);
    const audit = await auditOf('account.result');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      organizationId: orgId,
      siteId,
      actorUserId: null,
      targetType: 'device',
      targetId: a.id,
      result: 'succeeded',
      details: { actionId: action.id, type: 'demote', status: 'done', results },
    });
    const got = await app.request('GET', `${ACTIONS}/${action.id}`, { cookie: admin });
    expect(got.json.targets[0]).toMatchObject({ status: 'done', results, finishedAt: row.finishedAt?.toISOString() });
  });

  test('a failed account makes the target failed', async () => {
    const body = { type: 'demote', scope: devicesScope(a), accounts: ['student', 'guest1'] };
    const action = (await create(body)).json;
    const results = [
      { account: 'student', outcome: 'done' },
      { account: 'guest1', outcome: 'failed', code: 'no_other_admin' },
    ];
    expect((await asHelper(a, 'PUT', resultPath(action.id), { results })).status).toBe(204);
    expect(await targetOf(action.id, a.id)).toMatchObject({ status: 'failed', reason: null, results });
    expect((await auditOf('account.result'))[0]).toMatchObject({ result: 'failed' });
    // Natijasi kelmagan hisob bajarilgan deb hisoblanmaydi.
    for (const partial of [[], [{ account: 'student', outcome: 'done' }]]) {
      const next = (await create(body)).json;
      expect((await asHelper(a, 'PUT', resultPath(next.id), { results: partial })).status).toBe(204);
      expect((await targetOf(next.id, a.id)).status).toBe('failed');
    }
  });

  test('an invalid result changes nothing', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    for (const body of [
      {},
      { results: [{ account: 'student', outcome: 'maybe' }] },
      { results: [{ account: 'student', outcome: 'failed', code: 'rm -rf' }] },
      { results: [{ account: 'student', outcome: 'done', extra: 1 }] },
      { results: Array.from({ length: 11 }, () => ({ account: 'student', outcome: 'done' })) },
    ]) {
      expect((await asHelper(a, 'PUT', resultPath(action.id), body)).status).toBe(400);
    }
    expect((await targetOf(action.id, a.id)).status).toBe('pending');
    expect(await auditOf('account.result')).toHaveLength(0);
  });

  test('a second result for a finished target is ignored with 204', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    expect((await asHelper(a, 'PUT', resultPath(action.id), done)).status).toBe(204);
    const first = await targetOf(action.id, a.id);
    const other = { results: [{ account: 'student', outcome: 'failed', code: 'system_error' }] };
    expect((await asHelper(a, 'PUT', resultPath(action.id), other)).status).toBe(204);
    expect(await targetOf(action.id, a.id)).toEqual(first);
    expect(await auditOf('account.result')).toHaveLength(1);
  });

  // HTTP imzo replay himoyasisiz, to'g'ridan-to'g'ri servis: real PostgreSQL'da (CI) chinakam parallel.
  test('concurrent results and expiry leave one recorded result', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    const service = app.get<AccountsService>(AccountsService);
    const device = { id: a.id, organizationId: orgId, siteId };
    await Promise.all([
      service.report(device, action.id, done as HelperAccountResult, 'c1'),
      service.expireDue(Date.parse(action.createdAt) + ACCOUNT_ACTION_TTL_MS),
      service.report(device, action.id, done as HelperAccountResult, 'c2'),
    ]);
    expect(await targetOf(action.id, a.id)).toMatchObject({ status: 'done', results: done.results });
    const statuses = (await auditOf('account.result')).map((x) => (x.details as { status: string }).status);
    expect(statuses.filter((s) => s === 'done')).toHaveLength(1);
  });

  test('another device cannot report a result', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    const b = await pc(siteId, { hostname: 'pc-02' });
    const other = await seedOrg(app.db.db, 'Maktab 2');
    const alien = await pc(other.siteId, { org: other.orgId });
    for (const device of [b, alien]) {
      for (const id of [action.id, randomUUID(), 'nope']) {
        const res = await asHelper(device, 'PUT', resultPath(id), done);
        expect(res.status).toBe(403);
        expect(res.json.error.code).toBe('scope_denied');
      }
    }
    expect((await targetOf(action.id, a.id)).status).toBe('pending');
    expect(await auditOf('account.result')).toHaveLength(0);
  });

  test('an undelivered action expires after 24 hours', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    const created = Date.parse(action.createdAt);
    expect((await worker().tick(created + ACCOUNT_ACTION_TTL_MS - 1)).expiredAccountTargets).toBe(0);
    // Worker kechiksa ham muddati o'tgan amal yetkazilmaydi.
    now = created + ACCOUNT_ACTION_TTL_MS;
    expect((await asHelper(a, 'GET', LOCK_STATE)).json.accountAction).toBeNull();
    expect((await asHelper(a, 'GET', PENDING)).json).toEqual({ action: null });
    expect((await worker().tick(created + ACCOUNT_ACTION_TTL_MS)).expiredAccountTargets).toBe(1);
    const row = await targetOf(action.id, a.id);
    expect(row).toMatchObject({ status: 'expired', reason: null, results: [] });
    expect(row.finishedAt?.getTime()).toBe(created + ACCOUNT_ACTION_TTL_MS);
    expect((await auditOf('account.result'))[0]).toMatchObject({
      siteId,
      targetId: a.id,
      result: 'failed',
      details: { actionId: action.id, type: 'demote', status: 'expired' },
    });
    expect((await worker().tick(created + 2 * ACCOUNT_ACTION_TTL_MS)).expiredAccountTargets).toBe(0);
  });

  test('a result arriving after expiry still records what happened', async () => {
    const action = (await create(demote(devicesScope(a)))).json;
    await worker().tick(Date.parse(action.createdAt) + ACCOUNT_ACTION_TTL_MS);
    expect((await targetOf(action.id, a.id)).status).toBe('expired');
    expect((await asHelper(a, 'PUT', resultPath(action.id), done)).status).toBe(204);
    expect(await targetOf(action.id, a.id)).toMatchObject({ status: 'done', results: done.results });
    expect((await auditOf('account.result')).map((x) => (x.details as { status: string }).status).sort()).toEqual([
      'done',
      'expired',
    ]);
  });
});
