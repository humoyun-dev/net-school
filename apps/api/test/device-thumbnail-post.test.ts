import { THUMBNAIL_MAX_BYTES } from '@netschool/domain';
import { count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, devices, events, outbox } from '../src/db/schema.ts';
import { ThumbnailStore } from '../src/modules/thumbnails/thumbnail-store.ts';
import { ThumbnailWatch } from '../src/modules/thumbnails/thumbnail-watch.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, makeDeviceKey, seedDevice, signingInput } from './support/device.ts';
import { endLesson, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

// ChromeOS kengaytmasi WS sarlavhalarini qo'ya olmaydi: kadr imzolangan POST bilan keladi (aynan shu JPEG baytlari ustida).
const PATH = '/api/v1/device/thumbnails';

let now = 1_800_000_000_000;
let app: TestApp;
let store: ThumbnailStore;
let watch: ThumbnailWatch;
let orgId: string;
let siteId: string;
let roomId: string;
let teacher: string;
let lessonId: string;
let device: { id: string; key: DeviceKey };

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
  store = app.get(ThumbnailStore);
  watch = app.get(ThumbnailWatch);
});
beforeEach(async () => {
  now += 60_000;
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  teacher = await loginAs(app, 'teacher1');
  const key = makeDeviceKey();
  device = { id: await seedDevice(app.db.db, orgId, siteId, key.publicKey, { roomId }), key };
  lessonId = (await startLesson(app, teacher, roomId)).json.id;
});
afterAll(async () => {
  await app?.close();
});

function jpeg(tag: number, size = 16): Buffer {
  const frame = Buffer.alloc(size, tag);
  frame.set([0xff, 0xd8, 0xff]);
  return frame;
}

function post(body: Buffer, opts: { contentType?: string; signed?: Buffer; ts?: number; sign?: boolean } = {}) {
  const ts = opts.ts ?? ++now;
  return app.request('POST', PATH, {
    raw: body,
    origin: null,
    headers: {
      'content-type': opts.contentType ?? 'image/jpeg',
      ...(opts.sign === false
        ? {}
        : {
            'x-ns-device-id': device.id,
            'x-ns-timestamp': String(ts),
            'x-ns-signature': device.key.sign(signingInput('POST', PATH, ts, opts.signed ?? body)),
          }),
    },
  });
}

const rows = async () => {
  const db = app.db.db;
  const n = async (table: typeof outbox | typeof auditEvents | typeof events) =>
    (await db.select({ n: count() }).from(table))[0]?.n;
  return [await n(outbox), await n(auditEvents), await n(events)];
};

describe('device thumbnail POST', () => {
  test('a lesson device posts a signed JPEG and only the latest is kept in memory', async () => {
    const before = await rows();
    const first = jpeg(1);
    const res = await post(first);
    expect(res.status).toBe(204);
    expect(store.latest(device.id, { lessonId })).toMatchObject({ seq: 1 });
    expect(store.latest(device.id, { lessonId })?.jpeg.equals(first)).toBe(true);

    now += 400;
    const second = jpeg(2, 32);
    expect((await post(second)).status).toBe(204);
    expect(store.latest(device.id, { lessonId })?.seq).toBe(2);
    expect(store.latest(device.id, { lessonId })?.jpeg.equals(second)).toBe(true);
    // Kadr DB'ga, outbox'ga, auditga tushmaydi.
    expect(await rows()).toEqual(before);
  });

  test('a device that is not in an active lesson gets 409', async () => {
    expect((await endLesson(app, teacher, lessonId)).status).toBeLessThan(300);
    const res = await post(jpeg(1));
    expect(res.status).toBe(409);
    expect(store.latest(device.id, { lessonId })).toBeNull();
  });

  test('a watched device outside a lesson is accepted, an unwatched one is refused', async () => {
    expect((await endLesson(app, teacher, lessonId)).status).toBeLessThan(300);
    const release = watch.watch([device.id]);
    expect((await post(jpeg(1))).status).toBe(204);
    expect(store.latest(device.id, 'any')?.seq).toBe(1);
    expect(store.latest(device.id, { lessonId })).toBeNull();
    release();
    now += 400;
    expect((await post(jpeg(2))).status).toBe(409);
  });

  test('a frame over THUMBNAIL_MAX_BYTES is refused with 413', async () => {
    const res = await post(jpeg(1, THUMBNAIL_MAX_BYTES + 1));
    expect(res.status).toBe(413);
    expect(store.latest(device.id, { lessonId })).toBeNull();
    // Chegaradagi kadr o'tadi.
    expect((await post(jpeg(1, THUMBNAIL_MAX_BYTES))).status).toBe(204);
  });

  test('frames faster than the hub minimum interval get 429', async () => {
    expect((await post(jpeg(1))).status).toBe(204);
    const res = await post(jpeg(2));
    expect(res.status).toBe(429);
    expect(store.latest(device.id, { lessonId })?.seq).toBe(1);
  });

  test('an unsigned, tampered, replayed or retired-device request is refused with 401', async () => {
    expect((await post(jpeg(1), { sign: false })).status).toBe(401);
    // Imzo boshqa baytlar uchun.
    expect((await post(jpeg(1), { signed: jpeg(2) })).status).toBe(401);

    const ts = ++now;
    expect((await post(jpeg(1), { ts })).status).toBe(204);
    now += 400;
    expect((await post(jpeg(2), { ts })).status).toBe(401);

    await app.db.db
      .update(devices)
      .set({ retiredAt: new Date(now) })
      .where(eq(devices.id, device.id));
    expect((await post(jpeg(3))).status).toBe(401);
  });

  test('a body that is not a JPEG is refused with 400, another content type with 401', async () => {
    expect((await post(Buffer.from('not a jpeg at all'))).status).toBe(400);
    // Parser o'qimagan tana imzoga kirmaydi (DeviceAuthGuard): 401.
    expect((await post(jpeg(1), { contentType: 'application/octet-stream' })).status).toBe(401);
    expect(store.latest(device.id, { lessonId })).toBeNull();
  });
});
