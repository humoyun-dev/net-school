import { remoteSessionSchema, remoteTicketSchema } from '@netschool/contracts';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, controlLeases, events, outbox, remoteSessions, sites } from '../src/db/schema.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { makeDeviceKey, seedDevice } from './support/device.ts';
import { endLesson, idem, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { FakeMesh } from './support/mesh.ts';
import { FakeRemote, seedBinding } from './support/remote.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

// Har test yangi soatda: login cheklovi oynasi testlar orasida to'lib qolmaydi.
let start = 1_950_000_000_000;
let now = start;
const mesh = new FakeMesh();
const remote = new FakeRemote();
let app: TestApp;
let orgId: string;
let siteId: string;
let roomId: string;
let adminId: string;
let teacher: string;
let admin: string;
let itSupport: string;

beforeAll(async () => {
  app = await startTestApp({ now: () => now, deviceManagement: mesh.factory, remote: remote.upstream });
});
beforeEach(async () => {
  start += 3_600_000;
  now = start;
  mesh.nodes.clear();
  mesh.beforeList = null;
  remote.reset();
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  await app.db.db.update(sites).set({ meshDomainId: 'dom-a' }).where(eq(sites.id, siteId));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  adminId = await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  teacher = await loginAs(app, 'teacher1');
  admin = await loginAs(app, 'admin1');
  itSupport = await loginAs(app, 'it1');
});
afterAll(async () => {
  await app?.close();
});

async function device(opts: { room?: string | null } = {}) {
  const room = opts.room === undefined ? roomId : opts.room;
  const id = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { roomId: room ?? undefined });
  const meshNodeId = `node-${id}`;
  mesh.nodes.set(meshNodeId, { domain: 'dom-a', name: 'pc', online: true });
  await seedBinding(app.db.db, { orgId, siteId, deviceId: id, meshDomainId: 'dom-a', meshNodeId, boundBy: adminId });
  return id;
}
const openDevice = (cookie: string, deviceId: string, body: unknown, key = idem()) =>
  app.request('POST', `/api/v1/devices/${deviceId}/remote-sessions`, { body, cookie, headers: key });
const openLesson = (cookie: string, lessonId: string, body: unknown) =>
  app.request('POST', `/api/v1/lessons/${lessonId}/remote-sessions`, { body, cookie, headers: idem() });
const denied = (action: string) =>
  app.db.db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.action, action), eq(auditEvents.result, 'denied')));
const closeAs = (cookie: string, id: string) => app.request('DELETE', `/api/v1/remote-sessions/${id}`, { cookie });
const row = async (id: string) => (await app.db.db.select().from(remoteSessions).where(eq(remoteSessions.id, id)))[0];

describe('remote sessions without a lesson', () => {
  test('an admin opens a control session on a room device without a lesson', async () => {
    const d = await device();
    const res = await openDevice(admin, d, { mode: 'control' });
    expect(res.status).toBe(201);
    expect(() => remoteSessionSchema.parse(res.json)).not.toThrow();
    expect(res.json).toMatchObject({
      lessonId: null,
      deviceId: d,
      actorUserId: adminId,
      mode: 'control',
      status: 'active',
    });
    expect(res.json.lease).not.toBeNull();
    const [audit] = await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'remote_session.open'));
    expect(audit).toMatchObject({ actorUserId: adminId, targetId: res.json.id });
    const [opened] = await app.db.db.select().from(events).where(eq(events.type, 'remote_session.opened'));
    expect(opened).toMatchObject({ roomId, lessonId: null });
  });

  test('a teacher cannot open a device session even in their own lesson room', async () => {
    const d = await device();
    expect((await startLesson(app, teacher, roomId)).status).toBe(201);
    const res = await openDevice(teacher, d, { mode: 'view' });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('scope_denied');
    expect(await denied('remote.view')).toHaveLength(1);
    expect(await app.db.db.select().from(remoteSessions)).toHaveLength(0);
  });

  test('it_support cannot open a device session', async () => {
    const d = await device();
    const res = await openDevice(itSupport, d, { mode: 'view' });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('scope_denied');
  });

  test('an admin opens view and control sessions on a device without a room', async () => {
    const d = await device({ room: null });
    for (const mode of ['view', 'control'] as const) {
      const res = await openDevice(admin, d, { mode });
      expect(res.status).toBe(201);
      expect(res.json).toMatchObject({ lessonId: null, deviceId: d, mode, status: 'active' });
      expect(await row(res.json.id)).toMatchObject({ roomId: null, lessonId: null });
      if (mode === 'view') expect((await closeAs(admin, res.json.id)).status).toBe(204);
    }
    expect(await app.db.db.select().from(events)).toHaveLength(0);
    expect(
      await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'remote_session.open')),
    ).toHaveLength(2);
  });

  test('teacher and it_support cannot open a session on a device without a room', async () => {
    const d = await device({ room: null });
    for (const cookie of [teacher, itSupport]) {
      const res = await openDevice(cookie, d, { mode: 'view' });
      expect(res.status).toBe(403);
      expect(res.json.error.code).toBe('scope_denied');
    }
    expect(await app.db.db.select().from(remoteSessions)).toHaveLength(0);
  });

  test('assigning a roomless device to a room during the agent check does not open a session', async () => {
    const d = await device({ room: null });
    mesh.beforeList = async () => {
      mesh.beforeList = null;
      const move = await app.request('PUT', `/api/v1/devices/${d}/room`, { body: { roomId }, cookie: admin });
      expect(move.status).toBe(200);
    };
    const res = await openDevice(admin, d, { mode: 'control' });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('conflict');
    expect(await app.db.db.select().from(remoteSessions)).toHaveLength(0);
    expect(await app.db.db.select().from(controlLeases)).toHaveLength(0);
    expect(remote.opened).toHaveLength(0);
  });

  test('closing, unbinding, retiring and expiring a roomless session leave audit and revoke but no event', async () => {
    const closed = async (id: string, reason: string) => {
      expect(await row(id)).toMatchObject({ status: 'closed', closeReason: reason, roomId: null });
      const revokes = await app.db.db.select().from(outbox).where(eq(outbox.topic, 'remote.revoke'));
      expect(revokes.some((r) => (r.payload as { sessionId: string }).sessionId === id)).toBe(true);
      const audits = await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'remote_session.close'));
      expect(audits.some((a) => a.targetId === id)).toBe(true);
    };
    const a = await device({ room: null });
    const sa = (await openDevice(admin, a, { mode: 'control' })).json;
    expect((await closeAs(admin, sa.id)).status).toBe(204);
    await closed(sa.id, 'teacher');

    const b = await device({ room: null });
    const sb = (await openDevice(admin, b, { mode: 'view' })).json;
    expect((await app.request('DELETE', `/api/v1/devices/${b}/mesh-binding`, { cookie: admin })).status).toBe(204);
    await closed(sb.id, 'device_left');

    const c = await device({ room: null });
    const sc = (await openDevice(admin, c, { mode: 'view' })).json;
    expect((await app.request('DELETE', `/api/v1/devices/${c}`, { cookie: admin })).status).toBe(204);
    expect((await row(sc.id))?.status).toBe('closed');

    const e = await device({ room: null });
    const se = (await openDevice(admin, e, { mode: 'view' })).json;
    now += 10 * 60_000;
    await app.get<MaintenanceWorker>(MaintenanceWorker).tick(now);
    await closed(se.id, 'lease_expired');

    expect((await app.db.db.select().from(events)).filter((ev) => ev.type.startsWith('remote_session.'))).toHaveLength(
      0,
    );
  });

  test('an unknown or foreign device gets the same audited 403', async () => {
    const other = await seedOrg(app.db.db, 'Maktab 2');
    const foreign = await seedDevice(app.db.db, other.orgId, other.siteId, makeDeviceKey().publicKey);
    for (const id of [foreign, '00000000-0000-4000-8000-000000000001', 'not-a-uuid']) {
      const res = await openDevice(admin, id, { mode: 'view' });
      expect(res.status).toBe(403);
      expect(res.json.error.code).toBe('scope_denied');
    }
    expect(await denied('remote.view')).toHaveLength(3);
  });

  test('ending a lesson does not close an admin device session', async () => {
    const d = await device();
    const lesson = (await startLesson(app, teacher, roomId)).json;
    const own = (await openLesson(teacher, lesson.id, { deviceId: d, mode: 'view' })).json;
    const s = (await openDevice(admin, d, { mode: 'view' })).json;
    expect((await endLesson(app, teacher, lesson.id)).status).toBe(200);
    expect((await row(s.id))?.status).toBe('active');
    expect((await row(own.id))?.status).toBe('closed');
  });

  test('renew, ticket and close work for a session without a lesson', async () => {
    const d = await device();
    const s = (await openDevice(admin, d, { mode: 'control' })).json;
    const renewed = await app.request('POST', `/api/v1/remote-sessions/${s.id}/renew`, {
      body: { fencing: s.lease.fencing },
      cookie: admin,
    });
    expect(renewed.status).toBe(200);
    const t = await app.request('POST', `/api/v1/remote-sessions/${s.id}/ticket`, { cookie: admin });
    expect(t.status).toBe(200);
    expect(() => remoteTicketSchema.parse(t.json)).not.toThrow();
    expect((await app.request('GET', `/api/v1/remote-sessions/${s.id}`, { cookie: admin })).status).toBe(200);
    // Teacher darssiz sessiyaga umuman kira olmaydi.
    expect((await app.request('GET', `/api/v1/remote-sessions/${s.id}`, { cookie: teacher })).status).toBe(403);
    expect((await app.request('DELETE', `/api/v1/remote-sessions/${s.id}`, { cookie: admin })).status).toBe(204);
    expect(await row(s.id)).toMatchObject({ status: 'closed', closeReason: 'teacher' });
    expect(await app.db.db.select().from(controlLeases)).toHaveLength(0);
  });

  test('a lessonless session cannot be renewed after sixty minutes', async () => {
    const d = await device();
    const s = (await openDevice(admin, d, { mode: 'view' })).json;
    const renew = () => app.request('POST', `/api/v1/remote-sessions/${s.id}/renew`, { body: {}, cookie: admin });
    // Vaqt sakrashi: muddatni qo'lda "yangilab" boramiz, chegara faqat openedAt'dan hisoblanadi.
    const keepAlive = () =>
      app.db.db
        .update(remoteSessions)
        .set({ expiresAt: new Date(now + 10_000) })
        .where(eq(remoteSessions.id, s.id));
    now = start + 59 * 60_000;
    await keepAlive();
    expect((await renew()).status).toBe(200);

    now = start + 60 * 60_000;
    await keepAlive();
    const refused = await renew();
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe('conflict');
    expect((await row(s.id))?.expiresAt.getTime()).toBe(now + 10_000);

    now += 10_001;
    expect((await app.get<MaintenanceWorker>(MaintenanceWorker).tick(now)).expiredSessions).toBe(1);
    expect(await row(s.id)).toMatchObject({ status: 'closed', closeReason: 'lease_expired' });
  });

  test('a lesson session renews past sixty minutes', async () => {
    const d = await device();
    const lesson = (await startLesson(app, teacher, roomId)).json;
    const s = (await openLesson(teacher, lesson.id, { deviceId: d, mode: 'view' })).json;
    now = start + 61 * 60_000;
    await app.db.db
      .update(remoteSessions)
      .set({ expiresAt: new Date(now + 10_000) })
      .where(eq(remoteSessions.id, s.id));
    const res = await app.request('POST', `/api/v1/remote-sessions/${s.id}/renew`, { body: {}, cookie: teacher });
    expect(res.status).toBe(200);
  });

  test('control is busy while a teacher controls the device in a lesson', async () => {
    const d = await device();
    const lesson = (await startLesson(app, teacher, roomId)).json;
    expect((await openLesson(teacher, lesson.id, { deviceId: d, mode: 'control' })).status).toBe(201);
    const res = await openDevice(admin, d, { mode: 'control' });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('control_busy');
  });

  test('a retried open with the same key returns the same session', async () => {
    const d = await device();
    const key = idem();
    const a = await openDevice(admin, d, { mode: 'view' }, key);
    const b = await openDevice(admin, d, { mode: 'view' }, key);
    expect(b.json.id).toBe(a.json.id);
    expect(await app.db.db.select().from(remoteSessions)).toHaveLength(1);
  });

  test('moving the device to another room during the agent check does not open a session', async () => {
    const d = await device();
    const other = await seedRoom(app.db.db, orgId, siteId, '102');
    mesh.beforeList = async () => {
      mesh.beforeList = null;
      const move = await app.request('PUT', `/api/v1/devices/${d}/room`, { body: { roomId: other }, cookie: admin });
      expect(move.status).toBe(200);
    };
    const res = await openDevice(admin, d, { mode: 'control' });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('conflict');
    expect(await app.db.db.select().from(remoteSessions)).toHaveLength(0);
    expect(await app.db.db.select().from(controlLeases)).toHaveLength(0);
    expect(remote.opened).toHaveLength(0);
  });

  test('unbinding a device closes its admin session as device_left', async () => {
    const d = await device();
    const s = (await openDevice(admin, d, { mode: 'control' })).json;
    expect((await app.request('DELETE', `/api/v1/devices/${d}/mesh-binding`, { cookie: admin })).status).toBe(204);
    expect(await row(s.id)).toMatchObject({ status: 'closed', closeReason: 'device_left' });
  });
});
