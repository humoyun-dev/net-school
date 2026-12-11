import { THUMBNAIL_INTERVAL_MS, THUMBNAIL_STREAM_MAX_BUFFER } from '@netschool/domain';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import WebSocket from 'ws';
import { auditEvents, roleAssignments } from '../src/db/schema.ts';
import { SessionService } from '../src/modules/identity/sessions.ts';
import { ThumbnailStore } from '../src/modules/thumbnails/thumbnail-store.ts';
import { pushFrame, ThumbnailStream } from '../src/modules/thumbnails/thumbnail-stream.ts';
import { ThumbnailWatch } from '../src/modules/thumbnails/thumbnail-watch.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { makeDeviceKey, seedDevice } from './support/device.ts';
import { endLesson, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

let now = 1_900_000_000_000;
let app: TestApp;
let store: ThumbnailStore;
let orgId: string;
let siteId: string;
let roomId: string;
let teacher: string;
let admin: string;
let itSupport: string;
let lessonId: string;
let deviceId: string;
let otherDeviceId: string;
const open: WebSocket[] = [];

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, n]);
const uuidBytes = (id: string) => Buffer.from(id.replace(/-/g, ''), 'hex');

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
  store = app.get<ThumbnailStore>(ThumbnailStore);
});
beforeEach(async () => {
  now += 3_600_000;
  for (const ws of open.splice(0)) ws.terminate();
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  const otherRoom = await seedRoom(app.db.db, orgId, siteId, '102');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  await seedUser(app.db.db, orgId, 'teacher2', [{ role: 'teacher', siteId }], { roomIds: [otherRoom] });
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  teacher = await loginAs(app, 'teacher1');
  admin = await loginAs(app, 'admin1');
  itSupport = await loginAs(app, 'it1');
  deviceId = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { roomId });
  otherDeviceId = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { roomId: otherRoom });
  lessonId = (await startLesson(app, teacher, roomId)).json.id;
});
afterAll(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  await app?.close();
});

function connect(cookie: string, opts: { origin?: string; lesson?: string; room?: string } = {}) {
  const path = opts.room
    ? `/api/v1/rooms/${opts.room}/thumbnails/stream`
    : `/api/v1/lessons/${opts.lesson ?? lessonId}/thumbnails/stream`;
  const url = `${app.origin.replace('https:', 'wss:')}${path}`;
  const ws = new WebSocket(url, { ca: app.ca, headers: { cookie, origin: opts.origin ?? app.origin } });
  ws.on('error', () => {});
  open.push(ws);
  const frames: { deviceId: string; jpeg: Buffer }[] = [];
  ws.on('message', (data: Buffer, isBinary) => {
    if (!isBinary) return;
    const id = data.subarray(0, 16).toString('hex');
    frames.push({
      deviceId: `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`,
      jpeg: data.subarray(16),
    });
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('unexpected-response', (_req, res) => reject(new Error(`status ${res.statusCode}`)));
  });
  const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)));
  return { ws, frames, opened, closed };
}

async function until(check: () => boolean, ms = 2_000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('teacher thumbnail stream', () => {
  test('the lesson owner receives frames tagged with the device id', async () => {
    store.put(deviceId, lessonId, jpeg(1));
    const c = connect(teacher);
    await c.opened;
    await until(() => c.frames.length === 1);
    expect(c.frames[0]).toEqual({ deviceId, jpeg: jpeg(1) });
    now += THUMBNAIL_INTERVAL_MS;
    store.put(deviceId, lessonId, jpeg(2));
    await until(() => c.frames.length === 2);
    expect(c.frames[1]?.jpeg).toEqual(jpeg(2));
    // Boshqa dars a'zosi bo'lmagan qurilma kadri yuborilmaydi.
    store.put(otherDeviceId, 'other-lesson', jpeg(9));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.frames).toHaveLength(2);
  });

  test('another teacher is refused and audited', async () => {
    const other = await loginAs(app, 'teacher2');
    await expect(connect(other).opened).rejects.toThrow('status 403');
    const denied = await app.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'remote.view'), eq(auditEvents.result, 'denied')));
    expect(denied).toHaveLength(1);
    await expect(connect('').opened).rejects.toThrow('status 401');
  });

  test('a wrong Origin is refused', async () => {
    await expect(connect(teacher, { origin: 'https://evil.example' }).opened).rejects.toThrow('status 403');
  });

  test('frames are sent at most once per interval per device', async () => {
    const c = connect(teacher);
    await c.opened;
    store.put(deviceId, lessonId, jpeg(1));
    await until(() => c.frames.length === 1);
    now += 500;
    store.put(deviceId, lessonId, jpeg(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.frames).toHaveLength(1);
  });

  test('a slow viewer gets frames dropped, not buffered', () => {
    const sent: Buffer[] = [];
    const slow = { bufferedAmount: THUMBNAIL_STREAM_MAX_BUFFER + 1, send: (b: Buffer) => sent.push(b) };
    expect(pushFrame(slow, deviceId, jpeg(1))).toBe('dropped');
    expect(sent).toHaveLength(0);
    const fast = { bufferedAmount: 0, send: (b: Buffer) => sent.push(b) };
    expect(pushFrame(fast, deviceId, jpeg(1))).toBe('sent');
    expect(sent[0]).toEqual(Buffer.concat([uuidBytes(deviceId), jpeg(1)]));
  });

  test('ending the lesson closes the stream with 4410', async () => {
    const c = connect(teacher);
    await c.opened;
    await endLesson(app, teacher, lessonId);
    await app.get<ThumbnailStream>(ThumbnailStream).recheck();
    expect(await c.closed).toBe(4410);
  });

  test('a revoked session closes the stream with 4401', async () => {
    const c = connect(teacher);
    await c.opened;
    await app.request('POST', '/api/v1/auth/logout', { cookie: teacher });
    await app.get<ThumbnailStream>(ThumbnailStream).recheck();
    expect(await c.closed).toBe(4401);
  });

  test('an unknown upgrade path is closed with 404', async () => {
    const ws = new WebSocket(`${app.origin.replace('https:', 'wss:')}/api/v1/nope`, { ca: app.ca });
    ws.on('error', () => {});
    open.push(ws);
    const status = await new Promise<number>((resolve) =>
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)),
    );
    expect(status).toBe(404);
  });

  test('a lesson stream never gets a frame captured outside the lesson', async () => {
    await endLesson(app, teacher, lessonId);
    store.put(deviceId, null, jpeg(7));
    const next = (await startLesson(app, teacher, roomId)).json.id;
    const c = connect(teacher, { lesson: next });
    await c.opened;
    await new Promise((r) => setTimeout(r, 50));
    expect(c.frames).toHaveLength(0);
    expect(store.latest(deviceId, { lessonId: next })).toBeNull();
    now += THUMBNAIL_INTERVAL_MS;
    store.put(deviceId, next, jpeg(8));
    await until(() => c.frames.length === 1);
    expect(c.frames[0]?.jpeg).toEqual(jpeg(8));
  });
});

describe('admin room stream', () => {
  test('an admin room stream receives frames from room devices without a lesson', async () => {
    await endLesson(app, teacher, lessonId);
    store.put(deviceId, null, jpeg(1));
    store.put(otherDeviceId, null, jpeg(9));
    const c = connect(admin, { room: roomId });
    await c.opened;
    await until(() => c.frames.length === 1);
    expect(c.frames[0]).toEqual({ deviceId, jpeg: jpeg(1) });
    now += THUMBNAIL_INTERVAL_MS;
    store.put(deviceId, null, jpeg(2));
    await until(() => c.frames.length === 2);
    expect(c.frames[1]?.jpeg).toEqual(jpeg(2));
    // Boshqa xona qurilmasi kadri yuborilmaydi.
    store.put(otherDeviceId, null, jpeg(8));
    await new Promise((r) => setTimeout(r, 50));
    expect(c.frames).toHaveLength(2);
  });

  test('an admin also gets a frame captured during a lesson', async () => {
    store.put(deviceId, lessonId, jpeg(3));
    const c = connect(admin, { room: roomId });
    await c.opened;
    await until(() => c.frames.length === 1);
    expect(c.frames[0]?.jpeg).toEqual(jpeg(3));
  });

  test('a teacher and it_support cannot open the room stream', async () => {
    await expect(connect(teacher, { room: roomId }).opened).rejects.toThrow('status 403');
    await expect(connect(itSupport, { room: roomId }).opened).rejects.toThrow('status 403');
    await expect(connect(admin, { room: roomId, origin: 'https://evil.example' }).opened).rejects.toThrow('status 403');
    await expect(connect('', { room: roomId }).opened).rejects.toThrow('status 401');
    const denied = await app.db.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'remote.view'), eq(auditEvents.result, 'denied')));
    expect(denied).toHaveLength(2);
  });

  test('an unknown room gets the same audited 403', async () => {
    await expect(connect(admin, { room: '00000000-0000-4000-8000-000000000000' }).opened).rejects.toThrow('status 403');
    await expect(connect(admin, { room: 'not-a-uuid' }).opened).rejects.toThrow('status 403');
  });

  test('watching starts with the viewer and ends when the stream closes', async () => {
    const watch = app.get<ThumbnailWatch>(ThumbnailWatch);
    const c = connect(admin, { room: roomId });
    await c.opened;
    expect(watch.isWatched(deviceId)).toBe(true);
    expect(watch.isWatched(otherDeviceId)).toBe(false);
    c.ws.close();
    await c.closed;
    await until(() => !watch.isWatched(deviceId));
  });

  test('the room stream drops when the admin loses access', async () => {
    const c = connect(admin, { room: roomId });
    await c.opened;
    await app.db.db.delete(roleAssignments);
    await app.get<ThumbnailStream>(ThumbnailStream).recheck();
    expect(await c.closed).toBe(4401);
    expect(app.get<ThumbnailWatch>(ThumbnailWatch).isWatched(deviceId)).toBe(false);
  });

  test('a viewer that closes during a recheck does not leave the room watched', async () => {
    const watch = app.get<ThumbnailWatch>(ThumbnailWatch);
    const sessions = app.get<SessionService>(SessionService);
    const real = sessions.resolve.bind(sessions);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const c = connect(admin, { room: roomId });
    await c.opened;
    expect(watch.isWatched(deviceId)).toBe(true);
    // Recheck sessiyani kutayotganda admin oqimni yopadi.
    const spy = vi.spyOn(sessions, 'resolve').mockImplementation(async (token) => {
      await gate;
      return real(token);
    });
    try {
      const pending = app.get<ThumbnailStream>(ThumbnailStream).recheck();
      c.ws.close();
      await c.closed;
      await until(() => !watch.isWatched(deviceId));
      release();
      await pending;
    } finally {
      spy.mockRestore();
    }
    expect(watch.isWatched(deviceId)).toBe(false);
  });

  test('a device moved into the room becomes watched after the recheck', async () => {
    const watch = app.get<ThumbnailWatch>(ThumbnailWatch);
    const c = connect(admin, { room: roomId });
    await c.opened;
    expect(watch.isWatched(otherDeviceId)).toBe(false);
    const moved = await app.request('PUT', `/api/v1/devices/${otherDeviceId}/room`, {
      body: { roomId },
      cookie: admin,
    });
    expect(moved.status).toBe(200);
    await app.get<ThumbnailStream>(ThumbnailStream).recheck();
    expect(watch.isWatched(otherDeviceId)).toBe(true);
  });
});
