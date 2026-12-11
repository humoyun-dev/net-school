import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import type { CampusDeliveredAction } from '@netschool/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { run } from '../src/cli/run.ts';
import {
  auditEvents,
  campusActionReceipts,
  campusActions,
  centralLink,
  powerActions,
  roleAssignments,
  users,
} from '../src/db/schema.ts';
import { CampusExecutor, SERVICE_USERNAME } from '../src/modules/campus/campus-executor.service.ts';
import { CampusSyncWorker } from '../src/modules/campus/campus-sync.worker.ts';
import { PowerWorker } from '../src/modules/power/power.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { loginAs } from './support/login.ts';
import { FakeMesh } from './support/mesh.ts';
import { seedBoundDevice, setSiteDomain } from './support/power.ts';
import { seedOrg, seedUser } from './support/seed.ts';

// Ikki hub bitta soat bilan (kampus imzosi markazning ±30 s oynasiga tushadi); kampusda soxta MeshCentral.
let now = 1_900_000_000_000;
const mesh = new FakeMesh();
let central: TestApp;
let campus: TestApp;
let dir: string;
let keyFile: string;
let centralAdmin: string;
let centralAdminId: string;
let campusOrg: string;
let campusSite: string;
let campusAdminId: string;

beforeAll(async () => {
  dir = mkdtempSync(joinPath(tmpdir(), 'ns-campus-exec-'));
  keyFile = joinPath(dir, 'campus.key');
  central = await startTestApp({ now: () => now });
  campus = await startTestApp({
    now: () => now,
    campus: { centralUrl: central.origin, centralCa: central.ca, keyFile },
    deviceManagement: mesh.factory,
    mesh: { connected: true },
  });
});
beforeEach(async () => {
  now += 3_600_000;
  mesh.nodes.clear();
  mesh.powerRequests.length = 0;
  rmSync(keyFile, { force: true });
  await central.db.reset();
  await campus.db.reset();
  const c = await seedOrg(central.db.db, 'Universitet');
  centralAdminId = await seedUser(central.db.db, c.orgId, 'org1', [{ role: 'school_admin', siteId: null }]);
  centralAdmin = await loginAs(central, 'org1');
  ({ orgId: campusOrg, siteId: campusSite } = await seedOrg(campus.db.db, 'Kampus 2'));
  await setSiteDomain(campus.db.db, campusSite, '');
  campusAdminId = await seedUser(campus.db.db, campusOrg, 'admin1', [{ role: 'school_admin', siteId: null }]);
});
afterAll(async () => {
  await campus?.close();
  await central?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function joinCampus(): Promise<string> {
  const pairing = await central.request('POST', '/api/v1/campus-hubs/pairings', {
    body: { name: 'Kampus 2' },
    cookie: centralAdmin,
  });
  expect(pairing.status).toBe(201);
  const env = {
    db: campus.db.db,
    driver: campus.db.driver,
    stdout: { write: () => {} },
    campus: { centralUrl: central.origin, centralCa: central.ca, keyFile },
  };
  expect(await run(['campus-join', '--token', pairing.json.token], env)).toBe(0);
  const hubId = (await link())?.hubId;
  if (!hubId) throw new Error('not joined');
  return hubId;
}

const link = async () => (await campus.db.db.select().from(centralLink))[0];
const bound = () =>
  seedBoundDevice(campus.db.db, mesh, { orgId: campusOrg, siteId: campusSite, domain: '', boundBy: campusAdminId });
async function tick(): Promise<void> {
  now += 1000;
  expect(await campus.get<CampusSyncWorker>(CampusSyncWorker).tick(now)).toBe('ok');
}
const executor = () => campus.get<CampusExecutor>(CampusExecutor);
const localActions = () => campus.db.db.select().from(powerActions);
const receipt = async (id: string) =>
  (await campus.db.db.select().from(campusActionReceipts).where(eq(campusActionReceipts.id, id)))[0];
const centralAction = async (id: string) =>
  (await central.db.db.select().from(campusActions).where(eq(campusActions.id, id)))[0];

// Kampus join qilingan, n ta bog'langan kompyuter, snapshot markazda.
async function ready(n: number) {
  const hubId = await joinCampus();
  const devices = [];
  for (let i = 0; i < n; i++) devices.push(await bound());
  await tick();
  return { hubId, devices };
}

async function queue(hubId: string, payload: Record<string, unknown>, kind = 'power'): Promise<string> {
  const res = await central.request('POST', `/api/v1/campus-hubs/${hubId}/actions`, {
    body: { kind, payload },
    cookie: centralAdmin,
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(res.status, JSON.stringify(res.json)).toBe(201);
  return res.json.id;
}

// Markaz sync javobida yuboradigan ko'rinish (executor'ni to'g'ridan chaqirish uchun).
const delivered = (over: Partial<CampusDeliveredAction> = {}): CampusDeliveredAction => ({
  id: randomUUID(),
  kind: 'power',
  payload: { type: 'shutdown', scope: { kind: 'sites', siteIds: [campusSite] }, confirmDeviceCount: 1 },
  requestedBy: { id: randomUUID(), name: 'Markaz admini' },
  expiresAt: new Date(now + 600_000).toISOString(),
  ...over,
});

const putBaseline = (cookie: string, document: unknown, ifMatch: number) =>
  campus.request('PUT', `/api/v1/policies/baseline?siteId=${campusSite}`, {
    body: document,
    cookie,
    headers: { 'if-match': String(ifMatch) },
  });
const campusBaseline = async () =>
  (
    await campus.request('GET', `/api/v1/policies/baseline?siteId=${campusSite}`, {
      cookie: await loginAs(campus, 'admin1'),
    })
  ).json.current;

describe('campus executor', () => {
  test('a power action from the central hub runs on the campus as the service user', async () => {
    const { hubId } = await ready(2);
    const id = await queue(hubId, {
      type: 'shutdown',
      scope: { kind: 'sites', siteIds: [campusSite] },
      confirmDeviceCount: 2,
    });
    await tick();

    const serviceUserId = (await link())?.serviceUserId;
    expect(serviceUserId).toBeTruthy();
    const [local] = await localActions();
    expect(local).toMatchObject({ type: 'shutdown', requestedBy: serviceUserId, status: 'running' });
    const [audit] = await campus.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'power.request'));
    expect(audit).toMatchObject({ actorUserId: serviceUserId, correlationId: id, targetId: local?.id });
    expect(audit?.details).toMatchObject({ deviceCount: 2, centralActor: { id: centralAdminId, name: 'org1' } });
    expect(await receipt(id)).toMatchObject({ status: 'running', code: null, localRef: local?.id, reportedAt: null });
  });

  test('the result reaches the central hub and the action ends done', async () => {
    const { hubId, devices } = await ready(2);
    const id = await queue(hubId, {
      type: 'shutdown',
      scope: { kind: 'sites', siteIds: [campusSite] },
      confirmDeviceCount: 2,
    });
    await tick();
    await tick();
    expect(await centralAction(id)).toMatchObject({
      status: 'delivered',
      result: { code: null, summary: { total: 2, succeeded: 0, failed: 0, unknown: 0 } },
    });
    expect((await receipt(id))?.reportedAt).not.toBeNull();

    const power = campus.get<PowerWorker>(PowerWorker);
    await power.tick(now);
    expect(mesh.powerRequests).toHaveLength(2);
    for (const d of devices) {
      const node = mesh.nodes.get(d.nodeId);
      if (node) node.online = false;
    }
    await power.tick(now + 5_000);
    expect((await localActions())[0]?.status).toBe('completed');

    await tick();
    expect(await centralAction(id)).toMatchObject({
      status: 'done',
      result: { code: null, summary: { total: 2, succeeded: 2, failed: 0, unknown: 0 } },
    });
    expect(await receipt(id)).toMatchObject({ status: 'done' });
    expect((await receipt(id))?.reportedAt).not.toBeNull();
  });

  test('the same action delivered twice runs once', async () => {
    const { hubId } = await ready(1);
    const id = await queue(hubId, {
      type: 'reboot',
      scope: { kind: 'sites', siteIds: [campusSite] },
      confirmDeviceCount: 1,
    });
    await tick();
    // Natija kampusdan ketdi, lekin markazga yetmadi: markaz amalni qayta yuboradi, kampus qayta bajarmaydi.
    await campus.db.db
      .update(campusActionReceipts)
      .set({ reportedAt: new Date(now) })
      .where(eq(campusActionReceipts.id, id));
    await tick();
    expect((await centralAction(id))?.result).toBeNull();
    expect(await localActions()).toHaveLength(1);
    expect((await receipt(id))?.reportedAt).toBeNull();
    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'delivered', result: { summary: { total: 1 } } });
    expect((await receipt(id))?.reportedAt).not.toBeNull();
    const [row] = await central.db.db.select().from(campusActions).where(eq(campusActions.id, id));
    if (!row) throw new Error('no central action');
    const again: CampusDeliveredAction = {
      id,
      kind: row.kind,
      payload: row.payload,
      requestedBy: { id: centralAdminId, name: 'org1' },
      expiresAt: row.expiresAt.toISOString(),
    };

    // Markaz natijani olmagan deb qayta yuboradi: yangi amal yo'q, saqlangan natija qayta yuboriladi.
    const first = await executor().run(again, now);
    const second = await executor().run(again, now);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ id, status: 'running' });
    expect(await localActions()).toHaveLength(1);
    expect((await receipt(id))?.reportedAt).toBeNull();
    await tick();
    expect((await receipt(id))?.reportedAt).not.toBeNull();
  });

  test('an expired action is rejected without running', async () => {
    const { hubId } = await ready(1);
    const id = await queue(hubId, {
      type: 'shutdown',
      scope: { kind: 'sites', siteIds: [campusSite] },
      confirmDeviceCount: 1,
    });
    // Kampus yetkazilganini olmagan; markaz uni muddatidan keyin ham qayta yuboradi.
    const next = now + 1000;
    await central.db.db
      .update(campusActions)
      .set({ status: 'delivered', deliveredAt: new Date(now), expiresAt: new Date(next - 30_001) })
      .where(eq(campusActions.id, id));
    await tick();
    expect(await receipt(id)).toMatchObject({ status: 'rejected', code: 'expired', localRef: null });
    expect(await localActions()).toEqual([]);
    expect(mesh.powerRequests).toEqual([]);
    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'rejected', result: { code: 'expired' } });

    // 30 s tolerantlik chegarasi.
    const late = await executor().run(delivered({ expiresAt: new Date(now - 30_001).toISOString() }), now);
    expect(late).toMatchObject({ status: 'rejected', code: 'expired' });
    const edge = await executor().run(delivered({ expiresAt: new Date(now - 30_000).toISOString() }), now);
    expect(edge).toMatchObject({ status: 'running', code: null });
  });

  test('a scope id that is not on this campus is rejected', async () => {
    await ready(1);
    const foreign = delivered({
      payload: { type: 'shutdown', scope: { kind: 'devices', deviceIds: [randomUUID()] }, confirmDeviceCount: 1 },
    });
    expect(await executor().run(foreign, now)).toEqual({
      id: foreign.id,
      status: 'rejected',
      code: 'scope_denied',
      summary: {},
    });
    expect(await localActions()).toEqual([]);
    expect(await receipt(foreign.id)).toMatchObject({ status: 'rejected', code: 'scope_denied' });
  });

  test('a wrong confirmDeviceCount is rejected', async () => {
    const { hubId } = await ready(2);
    const id = await queue(hubId, {
      type: 'shutdown',
      scope: { kind: 'sites', siteIds: [campusSite] },
      confirmDeviceCount: 2,
    });
    // Markaz snapshot'idan keyin kampusga uchinchi kompyuter qo'shildi.
    await bound();
    await tick();
    expect(await receipt(id)).toMatchObject({ status: 'rejected', code: 'confirmation_required' });
    expect(await localActions()).toEqual([]);
    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'rejected', result: { code: 'confirmation_required' } });
  });

  test('a single device needs no exact count, like on the central hub', async () => {
    const { devices } = await ready(1);
    const one = delivered({
      payload: { type: 'sleep', scope: { kind: 'devices', deviceIds: [devices[0]?.deviceId] }, confirmDeviceCount: 0 },
    });
    expect(await executor().run(one, now)).toMatchObject({ status: 'running' });
  });

  test('an unknown action kind is rejected', async () => {
    await ready(1);
    const lesson = delivered({ kind: 'lesson.command', payload: { command: 'lock' } });
    expect(await executor().run(lesson, now)).toEqual({
      id: lesson.id,
      status: 'rejected',
      code: 'unsupported_action',
      summary: {},
    });
    // Ro'yxatdagi tur, lekin payload qat'iy sxemaga mos emas.
    const extra = delivered({
      payload: { type: 'shutdown', scope: { kind: 'organization' }, confirmDeviceCount: 1 },
    });
    expect(await executor().run(extra, now)).toMatchObject({ status: 'rejected', code: 'unsupported_action' });
    expect(await localActions()).toEqual([]);
  });

  test('a rejected central action is written to the campus audit once', async () => {
    await ready(1);
    const lesson = delivered({ kind: 'lesson.command', payload: { command: 'lock' } });
    await executor().run(lesson, now);
    await executor().run(lesson, now);
    const rows = await campus.db.db.select().from(auditEvents).where(eq(auditEvents.correlationId, lesson.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'campus.central_action_rejected',
      result: 'denied',
      organizationId: campusOrg,
      details: { centralActor: lesson.requestedBy, kind: 'lesson.command', code: 'unsupported_action' },
    });
  });

  test('the service user cannot log in', async () => {
    await joinCampus();
    const serviceUserId = (await link())?.serviceUserId;
    if (!serviceUserId) throw new Error('no service user');
    const [user] = await campus.db.db.select().from(users).where(eq(users.id, serviceUserId));
    expect(user).toMatchObject({ organizationId: campusOrg });
    expect(user?.disabledAt).not.toBeNull();
    const roles = await campus.db.db.select().from(roleAssignments).where(eq(roleAssignments.userId, serviceUserId));
    expect(roles).toMatchObject([{ role: 'school_admin', siteId: null }]);
    expect(user?.username).toBe(SERVICE_USERNAME);
    for (const password of ['x', '!', user?.passwordHash ?? 'x']) {
      const res = await campus.request('POST', '/api/v1/auth/login', {
        body: { username: SERVICE_USERNAME, password },
      });
      expect(res.status).toBe(401);
    }
  });

  test('a campus joined before this change gets the service user on its first tick', async () => {
    await joinCampus();
    const old = (await link())?.serviceUserId;
    if (!old) throw new Error('no service user');
    // 1-bo'lakdagi join: xizmat foydalanuvchisi yo'q.
    await campus.db.db.update(centralLink).set({ serviceUserId: null });
    await campus.db.db.delete(users).where(eq(users.id, old));

    await tick();
    const created = (await link())?.serviceUserId;
    expect(created).toBeTruthy();
    expect(
      await campus.db.db
        .select()
        .from(roleAssignments)
        .where(eq(roleAssignments.userId, created as string)),
    ).toMatchObject([{ role: 'school_admin', siteId: null }]);
    await tick();
    expect((await link())?.serviceUserId).toBe(created);
    expect(await campus.db.db.select().from(users).where(eq(users.username, SERVICE_USERNAME))).toHaveLength(1);
  });

  test('a baseline action replaces the campus site baseline with the central document', async () => {
    const hubId = await joinCampus();
    const admin = await loginAs(campus, 'admin1');
    expect((await putBaseline(admin, { schemaVersion: 1, web: { blocked: ['a.com'] } }, 0)).status).toBe(201);
    await tick();
    const document = { schemaVersion: 1, web: { blocked: ['b.com'] }, os: { standardUser: true } };
    const id = await queue(hubId, { siteId: campusSite, expectedVersion: 1, document }, 'baseline');
    await tick();

    const current = await campusBaseline();
    expect(current).toMatchObject({ version: 2, document });
    const serviceUserId = (await link())?.serviceUserId;
    const audits = await campus.db.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'policy.baseline_changed'));
    const last = audits.find((a) => a.targetId === current.id);
    expect(last).toMatchObject({ actorUserId: serviceUserId, correlationId: id });
    expect(last?.details).toMatchObject({ version: 2, centralActor: { id: centralAdminId, name: 'org1' } });
    expect(await receipt(id)).toMatchObject({
      status: 'done',
      code: null,
      localRef: current.id,
      summary: { version: 2 },
    });

    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'done', result: { code: null, summary: { version: 2 } } });
    // Snapshot'dagi versiya ham yangilandi (markaz keyingi tahrirni shunga asoslaydi).
    await tick();
    const snap = (await central.request('GET', `/api/v1/campus-hubs/${hubId}`, { cookie: centralAdmin })).json.snapshot;
    expect(snap.sites.find((x: { id: string }) => x.id === campusSite).baseline).toMatchObject({ version: 2 });
  });

  test('a baseline action creates the first campus baseline when the site has none', async () => {
    const hubId = await joinCampus();
    await tick();
    const document = { schemaVersion: 1, web: { blocked: ['c.com'] } };
    const id = await queue(hubId, { siteId: campusSite, expectedVersion: null, document }, 'baseline');
    await tick();
    expect(await campusBaseline()).toMatchObject({ version: 1, document });
    expect(await receipt(id)).toMatchObject({ status: 'done' });
  });

  test('a stale expectedVersion is rejected and the campus baseline is unchanged', async () => {
    const hubId = await joinCampus();
    const admin = await loginAs(campus, 'admin1');
    expect((await putBaseline(admin, { schemaVersion: 1, web: { blocked: ['a.com'] } }, 0)).status).toBe(201);
    await tick();
    const id = await queue(
      hubId,
      { siteId: campusSite, expectedVersion: 1, document: { schemaVersion: 1, web: { blocked: ['central.com'] } } },
      'baseline',
    );
    // Markaz snapshot'idan keyin kampus admini siyosatni o'zgartirdi.
    const local = { schemaVersion: 1, web: { blocked: ['local.com'] } };
    expect((await putBaseline(admin, local, 1)).status).toBe(201);
    await tick();

    expect(await receipt(id)).toMatchObject({ status: 'rejected', code: 'conflict' });
    expect(await campusBaseline()).toMatchObject({ version: 2, document: local });
    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'rejected', result: { code: 'conflict' } });
  });

  test('a central baseline with allowed apps is applied as is, and one without the field still works', async () => {
    const { hubId } = await ready(0);
    const apps = [{ name: 'Telegram', publisher: 'O=TELEGRAM FZ-LLC, C=AE', product: 'TELEGRAM DESKTOP' }];
    const document = { schemaVersion: 1, os: { standardUser: true, allowedApps: apps } };
    const first = await queue(hubId, { siteId: campusSite, expectedVersion: null, document }, 'baseline');
    await tick();
    expect(await receipt(first)).toMatchObject({ status: 'done' });
    expect(await campusBaseline()).toMatchObject({ version: 1, document });
    await tick();

    const old = { schemaVersion: 1, os: { standardUser: true } };
    const second = await queue(hubId, { siteId: campusSite, expectedVersion: 1, document: old }, 'baseline');
    await tick();
    expect(await receipt(second)).toMatchObject({ status: 'done' });
    expect(await campusBaseline()).toMatchObject({ version: 2, document: old });
  });

  test('a central baseline pointing at a wallpaper image this hub does not have is rejected', async () => {
    const { hubId } = await ready(0);
    const image = { sha256: 'c'.repeat(64), contentType: 'image/png', size: 100 };
    const document = { schemaVersion: 1, os: { wallpaperImage: image } };
    const id = await queue(hubId, { siteId: campusSite, expectedVersion: null, document }, 'baseline');
    await tick();
    expect(await receipt(id)).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    expect(await campusBaseline()).toBeNull();
    await tick();
    expect(await centralAction(id)).toMatchObject({ status: 'rejected', result: { code: 'validation_failed' } });
  });

  test('enabling app blocking needs the campus device count', async () => {
    const { hubId } = await ready(2);
    const document = { schemaVersion: 1, os: { blockAppInstall: true } };
    const wrong = await queue(
      hubId,
      { siteId: campusSite, expectedVersion: null, document, confirmDeviceCount: 1 },
      'baseline',
    );
    await tick();
    expect(await receipt(wrong)).toMatchObject({ status: 'rejected', code: 'confirmation_required' });
    expect(await campusBaseline()).toBeNull();

    const missing = await executor().run(
      delivered({ kind: 'baseline', payload: { siteId: campusSite, expectedVersion: null, document } }),
      now,
    );
    expect(missing).toMatchObject({ status: 'rejected', code: 'confirmation_required' });

    const right = await queue(
      hubId,
      { siteId: campusSite, expectedVersion: null, document, confirmDeviceCount: 2 },
      'baseline',
    );
    await tick();
    expect(await receipt(right)).toMatchObject({ status: 'done' });
    expect(await campusBaseline()).toMatchObject({ version: 1, document });
  });

  test('a baseline action for a site that is not on this campus is rejected', async () => {
    await ready(1);
    const foreign = delivered({
      kind: 'baseline',
      payload: { siteId: randomUUID(), expectedVersion: null, document: { schemaVersion: 1 } },
    });
    expect(await executor().run(foreign, now)).toEqual({
      id: foreign.id,
      status: 'rejected',
      code: 'scope_denied',
      summary: {},
    });
    expect(await campusBaseline()).toBeNull();
  });

  test('the snapshot carries the site baseline version and document', async () => {
    const hubId = await joinCampus();
    const admin = await loginAs(campus, 'admin1');
    const document = { schemaVersion: 1, web: { blocked: ['a.com'] } };
    const put = await campus.request('PUT', `/api/v1/policies/baseline?siteId=${campusSite}`, {
      body: document,
      cookie: admin,
      headers: { 'if-match': '0' },
    });
    expect(put.status, JSON.stringify(put.json)).toBe(201);
    await tick();
    const snap = (await central.request('GET', `/api/v1/campus-hubs/${hubId}`, { cookie: centralAdmin })).json.snapshot;
    const sites = new Map(snap.sites.map((s: { id: string; baseline: unknown }) => [s.id, s.baseline]));
    expect(sites.get(campusSite)).toMatchObject({ version: 1, document });
    expect([...sites.values()].filter((b) => b === null)).toHaveLength(1);
  });
});
