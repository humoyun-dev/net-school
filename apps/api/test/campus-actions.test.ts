import { randomUUID } from 'node:crypto';
import { campusActionSchema, campusSyncResultSchema } from '@netschool/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, campusActions } from '../src/db/schema.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, makeDeviceKey, signingInput } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedUser } from './support/seed.ts';

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let orgAdminId: string;
let orgAdmin: string;
let siteAdmin: string;
let siteIt: string;
let teacher: string;

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  now += 61_000;
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  orgAdminId = await seedUser(app.db.db, orgId, 'org1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'site1', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }]);
  orgAdmin = await loginAs(app, 'org1');
  siteAdmin = await loginAs(app, 'site1');
  siteIt = await loginAs(app, 'it1');
  teacher = await loginAs(app, 'teacher1');
});
afterAll(async () => {
  await app?.close();
});

const SYNC = '/api/v1/campus/sync';
const TEN_MIN = 10 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const worker = () => app.get<MaintenanceWorker>(MaintenanceWorker);
const audits = (action: string) => app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action));
const row = async (id: string) => (await app.db.db.select().from(campusActions).where(eq(campusActions.id, id)))[0];

function tick() {
  now += 1000;
  return now;
}

// Bitta binoli kampus: bitta xona; 0-kompyuter xonasiz, qolganlari xonada.
function snapshot(count = 3) {
  const site = randomUUID();
  const room = randomUUID();
  return {
    hubVersion: '0.9.0',
    takenAt: iso(now),
    sites: [{ id: site, name: 'Kampus binosi' }],
    rooms: [{ id: room, siteId: site, name: '101' }],
    devices: Array.from({ length: count }, (_, i) => ({
      id: randomUUID(),
      siteId: site,
      roomId: i === 0 ? null : room,
      hostname: `pc-${i}`,
      os: 'Windows 11',
      online: true,
      lastSeenAt: iso(now),
      helperVersion: '1.4.0',
      policy: null,
    })),
    activeLessons: 0,
  };
}
type Snapshot = ReturnType<typeof snapshot>;
type Campus = { key: DeviceKey; hubId: string; snap: Snapshot };

function sync(c: Campus, extra: Record<string, unknown> = {}) {
  const body = { snapshot: c.snap, audit: [], ...extra };
  const timestamp = tick();
  return app.request('POST', SYNC, {
    body,
    origin: null,
    headers: {
      'x-ns-hub-id': c.hubId,
      'x-ns-timestamp': String(timestamp),
      'x-ns-signature': c.key.sign(signingInput('POST', SYNC, timestamp, JSON.stringify(body))),
    },
  });
}

// Juftlangan va bir marta sinxronlangan (eskirmagan) kampus.
async function campus(count = 3): Promise<Campus> {
  const key = makeDeviceKey();
  const pairing = await app.request('POST', '/api/v1/campus-hubs/pairings', {
    body: { name: 'Kampus 2' },
    cookie: orgAdmin,
  });
  const claimed = await app.request('POST', '/api/v1/campus/claim', {
    origin: null,
    body: { token: pairing.json.token, publicKey: key.publicKey },
  });
  expect(claimed.status).toBe(201);
  const c = { key, hubId: claimed.json.hubId as string, snap: snapshot(count) };
  expect((await sync(c)).status).toBe(200);
  return c;
}

const ids = (c: Campus) => ({
  site: c.snap.sites[0]?.id as string,
  room: c.snap.rooms[0]?.id as string,
  devices: c.snap.devices.map((d) => d.id),
});

function create(hubId: string, body: unknown, cookie = orgAdmin, key: string = randomUUID()) {
  return app.request('POST', `/api/v1/campus-hubs/${hubId}/actions`, {
    body,
    cookie,
    headers: { 'idempotency-key': key },
  });
}

const power = (scope: unknown, confirmDeviceCount = 1, type = 'shutdown') => ({
  kind: 'power',
  payload: { type, scope, confirmDeviceCount },
});
const onDevice = (c: Campus, i = 1) => power({ kind: 'devices', deviceIds: [ids(c).devices[i]] });

// Har amal alohida millisekundda: tartib (created_at, id) bo'yicha aniq bo'lsin.
async function queued(c: Campus, body: unknown = onDevice(c)): Promise<string> {
  now += 1;
  const res = await create(c.hubId, body);
  expect(res.status).toBe(201);
  return res.json.id as string;
}

const cancel = (hubId: string, id: string, cookie = orgAdmin) =>
  app.request('POST', `/api/v1/campus-hubs/${hubId}/actions/${id}/cancel`, { cookie });
const list = (hubId: string, cookie = orgAdmin, query = '') =>
  app.request('GET', `/api/v1/campus-hubs/${hubId}/actions${query}`, { cookie });
const delivered = (res: { json: unknown }) => campusSyncResultSchema.parse(res.json).actions.map((a) => a.id);

describe('campus actions', () => {
  test('org-wide IT admin queues a power action for devices in the campus snapshot', async () => {
    const c = await campus();
    const body = power({ kind: 'devices', deviceIds: [ids(c).devices[1]] }, 1, 'reboot');
    const key = randomUUID();
    const res = await create(c.hubId, body, orgAdmin, key);
    expect(res.status).toBe(201);
    const action = campusActionSchema.parse(res.json);
    expect(action).toEqual({
      id: action.id,
      hubId: c.hubId,
      kind: 'power',
      payload: body.payload,
      requestedBy: { id: orgAdminId, name: 'org1' },
      createdAt: iso(now),
      expiresAt: iso(now + TEN_MIN),
      deliveredAt: null,
      status: 'pending',
      result: null,
      updatedAt: iso(now),
    });
    expect(await row(action.id)).toMatchObject({ organizationId: orgId, hubId: c.hubId });
    const [audit] = await audits('campus.action_created');
    expect(audit).toMatchObject({
      organizationId: orgId,
      actorUserId: orgAdminId,
      targetType: 'campus_action',
      targetId: action.id,
      result: 'succeeded',
      details: { hubId: c.hubId, kind: 'power', type: 'reboot', deviceCount: 1 },
    });

    // Takroriy so'rov yangi amal yaratmaydi; boshqa tana bilan — conflict.
    const again = await create(c.hubId, body, orgAdmin, key);
    expect(again.status).toBe(201);
    expect(again.json.id).toBe(action.id);
    expect((await create(c.hubId, onDevice(c, 2), orgAdmin, key)).status).toBe(409);
    expect(await app.db.db.select().from(campusActions)).toHaveLength(1);
    expect(await audits('campus.action_created')).toHaveLength(1);

    // Bino bazaviy siyosati (policy.manage).
    now += 1;
    const baseline = await create(c.hubId, {
      kind: 'baseline',
      payload: {
        siteId: ids(c).site,
        expectedVersion: null,
        document: { schemaVersion: 1, os: { standardUser: true } },
      },
    });
    expect(baseline.status).toBe(201);
    expect(baseline.json).toMatchObject({ kind: 'baseline', status: 'pending' });

    const listed = await list(c.hubId, orgAdmin, '?limit=1');
    expect(listed.status).toBe(200);
    expect(listed.json.actions.map((a: { id: string }) => a.id)).toEqual([baseline.json.id]);
    expect((await list(c.hubId)).json.actions.map((a: { id: string }) => a.id)).toEqual([baseline.json.id, action.id]);
  });

  test('scope ids outside the campus snapshot are rejected', async () => {
    const c = await campus();
    const other = await campus();
    const bodies = [
      // boshqa kampusning kompyuteri, xonasi, binosi
      power({ kind: 'devices', deviceIds: [ids(c).devices[1], ids(other).devices[1]] }, 2),
      power({ kind: 'rooms', roomIds: [ids(other).room] }, 2),
      power({ kind: 'sites', siteIds: [ids(other).site] }, 3),
      // markazning o'z binosi
      power({ kind: 'sites', siteIds: [siteId] }, 0),
      power({ kind: 'organization' }, 3),
      { kind: 'baseline', payload: { siteId, expectedVersion: null, document: { schemaVersion: 1 } } },
      { kind: 'baseline', payload: { siteId: ids(other).site, expectedVersion: 2, document: { schemaVersion: 1 } } },
      // ro'yxatda yo'q tur
      { kind: 'lesson', payload: {} },
    ];
    for (const body of bodies) {
      const res = await create(c.hubId, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json.error.code).toBe('validation_failed');
    }
    expect(await app.db.db.select().from(campusActions)).toHaveLength(0);
  });

  test('a baseline action for a site of another campus is rejected on creation', async () => {
    const c = await campus();
    const other = await campus();
    const res = await create(c.hubId, {
      kind: 'baseline',
      payload: { siteId: ids(other).site, expectedVersion: null, document: { schemaVersion: 1 } },
    });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('validation_failed');
  });

  test('a baseline expectedVersion must match the snapshot version', async () => {
    const c = await campus();
    const baseline = (expectedVersion: number | null) => ({
      kind: 'baseline',
      payload: { siteId: ids(c).site, expectedVersion, document: { schemaVersion: 1 } },
    });
    expect((await create(c.hubId, baseline(1))).status).toBe(409);
    c.snap.sites[0] = { ...c.snap.sites[0], baseline: { version: 2, document: { schemaVersion: 1 } } } as never;
    expect((await sync(c)).status).toBe(200);
    for (const stale of [null, 1, 3]) expect((await create(c.hubId, baseline(stale))).status, `${stale}`).toBe(409);
    expect((await create(c.hubId, baseline(2))).status).toBe(201);
  });

  test('several devices need the confirmed count from the snapshot', async () => {
    const c = await campus(3);
    const site = { kind: 'sites', siteIds: [ids(c).site] };
    for (const confirm of [0, 2, 4]) {
      const res = await create(c.hubId, power(site, confirm));
      expect(res.status).toBe(409);
      expect(res.json.error.code).toBe('confirmation_required');
    }
    expect((await create(c.hubId, power(site, 3))).status).toBe(201);
    // Xonada 2 ta kompyuter (0-si xonasiz).
    expect((await create(c.hubId, power({ kind: 'rooms', roomIds: [ids(c).room] }, 3))).status).toBe(409);
    const room = await create(c.hubId, power({ kind: 'rooms', roomIds: [ids(c).room] }, 2, 'wake'));
    expect(room.status).toBe(201);
    expect((await audits('campus.action_created')).map((a) => a.details)).toContainEqual(
      expect.objectContaining({ type: 'wake', deviceCount: 2 }),
    );
  });

  test('stale or revoked campus cannot get actions', async () => {
    const c = await campus();
    // Hali sinxronlanmagan kampus ham eskirgan.
    const fresh = await app.request('POST', '/api/v1/campus-hubs/pairings', { body: { name: 'K3' }, cookie: orgAdmin });
    const neverSynced = await app.request('POST', '/api/v1/campus/claim', {
      origin: null,
      body: { token: fresh.json.token, publicKey: makeDeviceKey().publicKey },
    });
    const res0 = await create(neverSynced.json.hubId, onDevice(c));
    expect(res0.status).toBe(409);
    expect(res0.json.error).toMatchObject({ code: 'conflict', reason: 'campus_stale' });

    const syncedAt = now;
    now = syncedAt + 180_000;
    expect((await create(c.hubId, onDevice(c))).status).toBe(201);
    now = syncedAt + 180_001;
    const stale = await create(c.hubId, onDevice(c));
    expect(stale.status).toBe(409);
    expect(stale.json.error).toMatchObject({ code: 'conflict', reason: 'campus_stale' });

    expect((await sync(c)).status).toBe(200);
    expect((await app.request('POST', `/api/v1/campus-hubs/${c.hubId}/revoke`, { cookie: orgAdmin })).status).toBe(200);
    const revoked = await create(c.hubId, onDevice(c));
    expect(revoked.status).toBe(409);
    expect(revoked.json.error).toMatchObject({ code: 'conflict', reason: 'campus_revoked' });
    expect(await app.db.db.select().from(campusActions)).toHaveLength(1);
  });

  test('site IT admin and teacher cannot queue campus actions', async () => {
    const c = await campus();
    const id = await queued(c);
    const baseline = {
      kind: 'baseline',
      payload: { siteId: ids(c).site, expectedVersion: null, document: { schemaVersion: 1 } },
    };
    for (const cookie of [siteAdmin, siteIt, teacher]) {
      for (const res of [
        await create(c.hubId, onDevice(c), cookie),
        await create(c.hubId, baseline, cookie),
        await list(c.hubId, cookie),
        await cancel(c.hubId, id, cookie),
      ]) {
        expect(res.status).toBe(403);
        expect(res.json.error.code).toBe('scope_denied');
      }
    }
    // Noma'lum hub yoki boshqa hub'ning amali — mavjudlik oshkor bo'lmaydi.
    const other = await campus();
    for (const res of [
      await create(randomUUID(), onDevice(c)),
      await create('not-a-uuid', onDevice(c)),
      await list(randomUUID()),
      await cancel(other.hubId, id),
      await cancel(c.hubId, randomUUID()),
      await cancel(c.hubId, 'x'),
    ]) {
      expect(res.status).toBe(403);
    }
    expect((await row(id))?.status).toBe('pending');
  });

  test('sync response delivers pending actions once and marks them delivered', async () => {
    const c = await campus();
    const first = await queued(c, power({ kind: 'devices', deviceIds: [ids(c).devices[1]] }, 1, 'sleep'));
    const res = await sync(c);
    expect(res.status).toBe(200);
    const deliveredAt = now;
    expect(campusSyncResultSchema.parse(res.json)).toEqual({
      auditCursor: null,
      actions: [
        {
          id: first,
          kind: 'power',
          payload: { type: 'sleep', scope: { kind: 'devices', deviceIds: [ids(c).devices[1]] }, confirmDeviceCount: 1 },
          requestedBy: { id: orgAdminId, name: 'org1' },
          expiresAt: (await row(first))?.expiresAt.toISOString(),
        },
      ],
    });
    expect(await row(first)).toMatchObject({ status: 'delivered', deliveredAt: new Date(deliveredAt) });

    // Natija kelmaguncha yana keladi; delivered_at birinchi yetkazish vaqti bo'lib qoladi.
    expect(delivered(await sync(c))).toEqual([first]);
    expect((await row(first))?.deliveredAt).toEqual(new Date(deliveredAt));

    // Bitta javobda ko'pi bilan 20 ta, eskisidan boshlab.
    const more: string[] = [];
    for (let i = 0; i < 20; i += 1) more.push(await queued(c));
    const page = delivered(await sync(c));
    expect(page).toEqual([first, ...more.slice(0, 19)]);
    const done = page.map((id) => ({ id, status: 'done', code: null, summary: {} }));
    expect(delivered(await sync(c, { actionResults: done }))).toEqual([more[19]]);
  });

  test('cancelled and expired actions are never delivered', async () => {
    const c = await campus();
    const a = await queued(c);
    const b = await queued(c);
    const cancelled = await cancel(c.hubId, a);
    expect(cancelled.status).toBe(200);
    expect(campusActionSchema.parse(cancelled.json)).toMatchObject({ id: a, status: 'cancelled' });
    // Takroriy bekor qilish — o'sha javob, audit bir marta.
    expect((await cancel(c.hubId, a)).status).toBe(200);
    expect(await audits('campus.action_cancelled')).toEqual([
      expect.objectContaining({ actorUserId: orgAdminId, targetId: a, result: 'succeeded' }),
    ]);

    expect(delivered(await sync(c))).toEqual([b]);
    // Yetkazilgan amalni bekor qilib bo'lmaydi.
    const late = await cancel(c.hubId, b);
    expect(late.status).toBe(409);
    expect(late.json.error.code).toBe('conflict');
    expect((await row(b))?.status).toBe('delivered');

    const expiring = await queued(c);
    const createdAt = now;
    now = createdAt + TEN_MIN + 1_000;
    // Maintenance hali yurmagan bo'lsa ham muddati o'tgan amal yetkazilmaydi.
    expect(delivered(await sync(c))).toEqual([b]);
    expect((await row(expiring))?.status).toBe('pending');
    await worker().tick(now);
    await worker().tick(now + 1_000);
    expect(await row(expiring)).toMatchObject({
      status: 'expired',
      deliveredAt: null,
      result: { code: 'not_delivered', summary: {} },
    });
    expect(await audits('campus.action_expired')).toEqual([
      expect.objectContaining({ organizationId: orgId, actorUserId: null, targetId: expiring }),
    ]);
    expect(delivered(await sync(c))).toEqual([b]);
    // Muddati o'tgan amalni bekor qilib bo'lmaydi.
    expect((await cancel(c.hubId, expiring)).status).toBe(409);
  });

  test('action results update status and ignore other hubs’ action ids', async () => {
    const c = await campus();
    const other = await campus();
    const mine = await queued(c);
    const failing = await queued(c);
    const theirs = await queued(other);
    // Hali yetkazilmagan amalga natija e'tiborsiz.
    const early = await sync(c, { actionResults: [{ id: mine, status: 'done', code: null, summary: {} }] });
    expect(delivered(early)).toEqual([mine, failing]);
    expect(delivered(await sync(other))).toEqual([theirs]);

    // Boshqa kampus va noma'lum ID'ga natija — 200, lekin hech narsa o'zgarmaydi.
    const foreign = await sync(other, {
      actionResults: [
        { id: mine, status: 'failed', code: 'scope_denied', summary: {} },
        { id: randomUUID(), status: 'done', code: null, summary: {} },
      ],
    });
    expect(foreign.status).toBe(200);
    expect((await row(mine))?.status).toBe('delivered');

    const summary = { total: 1, succeeded: 1, failed: 0, unknown: 0 };
    const results = [
      { id: mine, status: 'done', code: null, summary },
      { id: failing, status: 'rejected', code: 'scope_denied', summary: {} },
      { id: theirs, status: 'done', code: null, summary: {} },
    ];
    const res = await sync(c, { actionResults: results });
    expect(res.status).toBe(200);
    expect(delivered(res)).toEqual([]);
    expect(await row(mine)).toMatchObject({
      status: 'done',
      result: { code: null, summary },
      updatedAt: new Date(now),
    });
    expect(await row(failing)).toMatchObject({ status: 'rejected', result: { code: 'scope_denied', summary: {} } });
    expect((await row(theirs))?.status).toBe('delivered');
    expect((await audits('campus.action_result')).map((a) => [a.targetId, a.details])).toEqual(
      expect.arrayContaining([
        [mine, { hubId: c.hubId, status: 'done', code: null }],
        [failing, { hubId: c.hubId, status: 'rejected', code: 'scope_denied' }],
      ]),
    );

    // Natija qayta kelsa (markaz javobi yo'qolgan) — o'zgarish ham, audit ham yo'q.
    expect((await sync(c, { actionResults: [{ ...results[0], status: 'failed' }] })).status).toBe(200);
    expect((await row(mine))?.status).toBe('done');
    expect(await audits('campus.action_result')).toHaveLength(2);
    const listed = await list(c.hubId);
    expect(listed.json.actions.find((a: { id: string }) => a.id === mine)).toMatchObject({
      status: 'done',
      result: { code: null, summary },
    });
  });

  test('running results keep the action delivered until a terminal status', async () => {
    const c = await campus();
    const id = await queued(c, power({ kind: 'sites', siteIds: [ids(c).site] }, 3));
    expect(delivered(await sync(c))).toEqual([id]);
    const partial = { total: 3, succeeded: 1, failed: 0, unknown: 2 };
    // Kampus amalni olganini bildirdi: endi qayta yuborilmaydi, summary yangilanadi.
    const running = await sync(c, { actionResults: [{ id, status: 'running', code: null, summary: partial }] });
    expect(delivered(running)).toEqual([]);
    expect(await row(id)).toMatchObject({ status: 'delivered', result: { code: null, summary: partial } });
    expect(await audits('campus.action_result')).toHaveLength(0);

    const final = { total: 3, succeeded: 2, failed: 1, unknown: 0 };
    expect((await sync(c, { actionResults: [{ id, status: 'failed', code: null, summary: final }] })).status).toBe(200);
    expect(await row(id)).toMatchObject({ status: 'failed', result: { code: null, summary: final } });
    // Terminaldan keyin `running` holatni qaytarmaydi.
    expect((await sync(c, { actionResults: [{ id, status: 'running', code: null, summary: partial }] })).status).toBe(
      200,
    );
    expect(await row(id)).toMatchObject({ status: 'failed', result: { code: null, summary: final } });
    expect(await audits('campus.action_result')).toHaveLength(1);
  });

  test('an unanswered delivered action expires as no_answer and stops being resent', async () => {
    const c = await campus();
    const silent = await queued(c);
    const busy = await queued(c);
    expect(delivered(await sync(c))).toEqual([silent, busy]);
    // Kampus `busy` ni bajaryapti (running) — u muddat bilan yopilmaydi.
    const running = { id: busy, status: 'running', code: null, summary: { total: 1 } };
    expect(delivered(await sync(c, { actionResults: [running] }))).toEqual([silent]);
    const expiresAt = (await row(silent))?.expiresAt.getTime() ?? 0;

    now = expiresAt + TEN_MIN - 1;
    await worker().tick(now);
    expect((await row(silent))?.status).toBe('delivered');
    expect(delivered(await sync(c))).toEqual([silent]);

    now = expiresAt + TEN_MIN + 5_000;
    await worker().tick(now);
    await worker().tick(now + 1_000);
    expect(await row(silent)).toMatchObject({ status: 'expired', result: { code: 'no_answer', summary: {} } });
    expect(await row(busy)).toMatchObject({ status: 'delivered', result: { code: null, summary: { total: 1 } } });
    expect(await audits('campus.action_expired')).toEqual([
      expect.objectContaining({
        targetId: silent,
        actorUserId: null,
        details: expect.objectContaining({ reason: 'no_answer' }),
      }),
    ]);
    expect(delivered(await sync(c))).toEqual([]);
  });

  test('a late result still updates a no_answer action', async () => {
    const c = await campus();
    const done = await queued(c);
    const late = await queued(c);
    expect(delivered(await sync(c))).toEqual([done, late]);
    now = ((await row(done))?.expiresAt.getTime() ?? 0) + TEN_MIN + 5_000;
    await worker().tick(now);
    expect((await row(done))?.result).toEqual({ code: 'no_answer', summary: {} });

    // Amal bajarilgan bo'lishi mumkin: natija qabul qilinadi; running — yana delivered, lekin qayta yuborilmaydi.
    const summary = { total: 1, succeeded: 1, failed: 0, unknown: 0 };
    const res = await sync(c, {
      actionResults: [
        { id: done, status: 'done', code: null, summary },
        { id: late, status: 'running', code: null, summary: { total: 1 } },
      ],
    });
    expect(res.status).toBe(200);
    expect(delivered(res)).toEqual([]);
    expect(await row(done)).toMatchObject({ status: 'done', result: { code: null, summary } });
    expect(await row(late)).toMatchObject({ status: 'delivered', result: { code: null, summary: { total: 1 } } });
    expect((await audits('campus.action_result')).map((a) => a.targetId)).toEqual([done]);
    expect((await sync(c, { actionResults: [{ id: late, status: 'failed', code: 'x', summary: {} }] })).status).toBe(
      200,
    );
    expect((await row(late))?.status).toBe('failed');
  });
});
