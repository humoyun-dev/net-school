import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { commands, powerActions } from '../src/db/schema.ts';
import { PowerWorker } from '../src/modules/power/power.worker.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { setCapabilities, setHeartbeat } from './support/caps.ts';
import { type DeviceKey, deviceRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { idem, issueCommand, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let roomId: string;
let teacher: string;
let teacherId: string;
let a: { id: string; key: DeviceKey };

const warning = (n: number) => `Dars tugadi. Ishingizni saqlang: kompyuter ${n} daqiqadan keyin qayta yuklanadi.`;

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  teacherId = await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  teacher = await loginAs(app, 'teacher1');
  const key = makeDeviceKey();
  const id = await seedDevice(app.db.db, orgId, siteId, key.publicKey, { roomId });
  await setCapabilities(app.db.db, orgId, id, { 'classroom.message': { state: 'available' } });
  await setHeartbeat(app.db.db, id, now);
  a = { id, key };
});
afterAll(async () => {
  await app?.close();
});

const start = async (room = roomId) => (await startLesson(app, teacher, room)).json.id as string;
const end = (lessonId: string, body: unknown, key = idem()) =>
  app.request('POST', `/api/v1/lessons/${lessonId}/end`, { body, cookie: teacher, headers: key });
const pull = async () => {
  now += 1;
  return (await deviceRequest(app, a.key, a.id, 'GET', '/api/v1/device/commands?wait=0', undefined, now)).json
    .commands as { type: string; payload: { text?: string } }[];
};
const actions = () => app.db.db.select().from(powerActions);

describe('lesson-end restart', () => {
  test('end without restart schedules nothing', async () => {
    const lessonId = await start();
    expect((await end(lessonId, { restart: false })).status).toBe(200);
    expect(await actions()).toEqual([]);
    expect(await pull()).toEqual([]);
  });

  test('end with restart schedules a reboot in 1 minute and warns the devices', async () => {
    const lessonId = await start();
    const at = now;
    expect((await end(lessonId, { restart: true })).status).toBe(200);
    const [action, ...rest] = await actions();
    expect(rest).toEqual([]);
    expect(action).toMatchObject({
      organizationId: orgId,
      type: 'reboot',
      status: 'scheduled',
      lessonId,
      requestedBy: teacherId,
      scope: { kind: 'devices', deviceIds: [a.id] },
      siteIds: [siteId],
    });
    expect(action?.runAt.getTime()).toBe(at + 60_000);
    expect(await pull()).toMatchObject([{ type: 'message.show', payload: { text: warning(1) } }]);
  });

  test('an overdue lesson schedules a reboot in 10 minutes', async () => {
    const lessonId = await start();
    now += 24 * 3_600_000;
    await setHeartbeat(app.db.db, a.id, now);
    await app.get<MaintenanceWorker>(MaintenanceWorker).tick(now);
    const [action] = await actions();
    expect(action).toMatchObject({ lessonId, status: 'scheduled', requestedBy: teacherId });
    expect(action?.runAt.getTime()).toBe(now + 600_000);
    expect(await pull()).toMatchObject([{ type: 'message.show', payload: { text: warning(10) } }]);
  });

  test('replaying end creates one action and one warning', async () => {
    const lessonId = await start();
    const key = idem();
    expect((await end(lessonId, { restart: true }, key)).status).toBe(200);
    expect((await end(lessonId, { restart: true }, key)).status).toBe(200);
    expect(await actions()).toHaveLength(1);
    expect(await app.db.db.select().from(commands)).toHaveLength(1);
  });

  test('a message sent during the lesson is not delivered after it ends', async () => {
    const lessonId = await start();
    await issueCommand(app, teacher, lessonId, { type: 'message.show', payload: { text: 'old' } });
    await end(lessonId, { restart: false });
    expect(await pull()).toEqual([]);
  });

  test('a lesson without devices ends without a reboot', async () => {
    const empty = await seedRoom(app.db.db, orgId, siteId, '102');
    await seedUser(app.db.db, orgId, 'teacher2', [{ role: 'teacher', siteId }], { roomIds: [empty] });
    teacher = await loginAs(app, 'teacher2');
    const lessonId = await start(empty);
    expect((await end(lessonId, { restart: true })).status).toBe(200);
    expect(await actions()).toEqual([]);
  });

  test('starting a lesson in the room cancels the pending reboot', async () => {
    const lessonId = await start();
    await end(lessonId, { restart: true });
    await start();
    const [action] = await app.db.db.select().from(powerActions).where(eq(powerActions.lessonId, lessonId));
    expect(action?.status).toBe('cancelled');
  });
});

describe('pending restart', () => {
  const state = async (cookie = teacher) =>
    (await app.request('GET', `/api/v1/rooms/${roomId}/restart`, { cookie })).json;
  const runNow = (lessonId: string, cookie = teacher) =>
    app.request('POST', `/api/v1/lessons/${lessonId}/restart`, { body: {}, cookie, headers: idem() });
  const cancel = (lessonId: string, cookie = teacher) =>
    app.request('DELETE', `/api/v1/lessons/${lessonId}/restart`, { cookie });
  const overdue = async () => {
    const lessonId = await start();
    now += 24 * 3_600_000;
    await setHeartbeat(app.db.db, a.id, now);
    await app.get<MaintenanceWorker>(MaintenanceWorker).tick(now);
    teacher = await loginAs(app, 'teacher1');
    return lessonId;
  };

  test('the owner sees it and can run it in 1 minute', async () => {
    const lessonId = await overdue();
    expect(await state()).toEqual({
      restart: { lessonId, runAt: new Date(now + 600_000).toISOString(), deviceCount: 1 },
    });
    await pull();
    expect((await runNow(lessonId)).status).toBe(200);
    expect((await actions())[0]?.runAt.getTime()).toBe(now + 60_000);
    expect((await pull()).map((c) => c.payload.text)).toContain(warning(1));
  });

  test('the owner can cancel it', async () => {
    const lessonId = await overdue();
    expect((await cancel(lessonId)).status).toBe(204);
    expect((await actions())[0]?.status).toBe('cancelled');
    expect(await state()).toEqual({ restart: null });
  });

  test('another teacher cannot run or cancel it', async () => {
    const lessonId = await overdue();
    await seedUser(app.db.db, orgId, 'teacher2', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
    const other = await loginAs(app, 'teacher2');
    expect((await runNow(lessonId, other)).json.error.code).toBe('scope_denied');
    expect((await cancel(lessonId, other)).json.error.code).toBe('scope_denied');
    expect((await actions())[0]?.status).toBe('scheduled');
  });

  test('a started reboot can no longer be changed', async () => {
    const lessonId = await overdue();
    now += 600_000;
    await app.get<PowerWorker>(PowerWorker).tick(now);
    expect((await runNow(lessonId)).status).toBe(409);
    expect((await cancel(lessonId)).status).toBe(409);
  });
});
