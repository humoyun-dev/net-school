import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, lessonDevices, lessonRecordings } from '../src/db/schema.ts';
import { RecordingsService } from '../src/modules/recordings/recordings.service.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { setCapabilities, setHeartbeat } from './support/caps.ts';
import { type DeviceKey, deviceRequest, makeDeviceKey, seedDevice, signingInput } from './support/device.ts';
import { endLesson, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

const dir = mkdtempSync(join(tmpdir(), 'ns-rec-'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const DAY = 86_400_000;

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let roomId: string;
let teacher: string;
let pc: { id: string; key: DeviceKey };
let lessonId: string;

beforeAll(async () => {
  app = await startTestApp({
    now: () => now,
    recordings: { dir, maxSegmentBytes: 5000, quotaBytes: 12_000, retentionDays: 7 },
  });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  teacher = await loginAs(app, 'teacher1');
  const key = makeDeviceKey();
  const id = await seedDevice(app.db.db, orgId, siteId, key.publicKey, { roomId, hostname: 'pc-01' });
  await setCapabilities(app.db.db, orgId, id, {});
  await setHeartbeat(app.db.db, id, now);
  pc = { id, key };
  lessonId = (await startLesson(app, teacher, roomId)).json.id;
});
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

const asDevice = (method: string, path: string, body?: unknown) => {
  now += 1;
  return deviceRequest(app, pc.key, pc.id, method, path, body, now);
};
const declare = (body: Buffer, over: Record<string, unknown> = {}) =>
  asDevice('POST', '/api/v1/device/recordings', {
    lessonId,
    seq: 0,
    startedAt: new Date(now).toISOString(),
    durationMs: 60_000,
    size: body.length,
    sha256: sha(body),
    ...over,
  });

function put(id: string, body: Buffer) {
  now += 1;
  const path = `/api/v1/device/recordings/${id}/content`;
  const url = new URL(app.origin);
  const headers = {
    'content-type': 'application/octet-stream',
    'x-ns-device-id': pc.id,
    'x-ns-timestamp': String(now),
    'x-ns-signature': pc.key.sign(signingInput('PUT', path, now, '')),
    'content-length': String(body.length),
  };
  return new Promise<number>((resolve, reject) => {
    const req = httpsRequest(
      { host: '127.0.0.1', port: url.port, servername: 'localhost', ca: app.ca, method: 'PUT', path, headers },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

// Purge testlari uchun to'g'ridan-to'g'ri qator + fayl.
async function seedRow(id: string, seq: number, size: number, createdAt: number) {
  await app.db.db.insert(lessonRecordings).values({
    id,
    organizationId: orgId,
    siteId,
    lessonId,
    deviceId: pc.id,
    seq,
    startedAt: new Date(createdAt),
    durationMs: 60_000,
    size,
    sha256: 'a'.repeat(64),
    status: 'ready',
    createdAt: new Date(createdAt),
  });
  writeFileSync(join(dir, id), Buffer.alloc(size));
}

describe('device uploads recording segments', () => {
  test('declare then PUT makes the segment ready and stores the bytes', async () => {
    const body = randomBytes(2000);
    const declared = await declare(body);
    expect(declared.status).toBe(201);
    expect(await put(declared.json.id, body)).toBe(204);
    const [row] = await app.db.db.select().from(lessonRecordings);
    expect(row).toMatchObject({ id: declared.json.id, status: 'ready', seq: 0, size: 2000, lessonId });
    expect(existsSync(join(dir, declared.json.id))).toBe(true);
    // Qayta yuborish no-op.
    expect(await put(declared.json.id, body)).toBe(204);
  });

  test('declaring the same seq again returns the same id', async () => {
    const body = randomBytes(100);
    const a = await declare(body);
    const b = await declare(body);
    expect(b.json.id).toBe(a.json.id);
    expect(await app.db.db.select().from(lessonRecordings)).toHaveLength(1);
    expect(await put(a.json.id, body)).toBe(204);
    expect((await declare(body)).json.id).toBe(a.json.id);
    expect(await app.db.db.select().from(lessonRecordings)).toHaveLength(1);
  });

  test('a mismatching body is rejected', async () => {
    const body = randomBytes(100);
    const { json } = await declare(body);
    expect(await put(json.id, randomBytes(100))).toBe(400);
    expect(existsSync(join(dir, json.id))).toBe(false);
  });

  test('an upload over the quota evicts the oldest ready segment and stores the new one', async () => {
    const oldId = '00000000-0000-4000-8000-000000000001';
    await seedRow(oldId, 1, 10_000, now - 3_600_000);
    const body = randomBytes(3000); // 10_000 + 3000 > 12_000
    const { json } = await declare(body, { seq: 2 });
    expect(await put(json.id, body)).toBe(204);
    expect(existsSync(join(dir, oldId))).toBe(false);
    expect(existsSync(join(dir, json.id))).toBe(true);
    const rows = await app.db.db.select().from(lessonRecordings);
    expect(rows.map((r) => [r.id, r.status])).toEqual([[json.id, 'ready']]);
  });

  test('a row purged mid-upload is a retriable 503, not a silent 204', async () => {
    const body = randomBytes(100);
    const { json } = await declare(body);
    const svc = app.get<RecordingsService>(RecordingsService);
    // purge qatorni yuklash paytida o'chiradi: oqim ochilganda qator yo'qoladi.
    const stream = Readable.from(
      (async function* () {
        await app.db.db.delete(lessonRecordings).where(eq(lessonRecordings.id, json.id));
        yield body;
      })(),
    );
    await expect(svc.receive({ id: pc.id } as never, json.id, body.length, stream)).rejects.toMatchObject({
      code: 'upstream_unavailable',
    });
    expect(existsSync(join(dir, json.id))).toBe(false);
  });

  test('a device that was in a lesson may upload after it ended', async () => {
    await endLesson(app, teacher, lessonId);
    const body = randomBytes(200);
    const declared = await declare(body);
    expect(declared.status).toBe(201);
    expect(await put(declared.json.id, body)).toBe(204);
    const [row] = await app.db.db.select().from(lessonRecordings);
    expect(row).toMatchObject({ id: declared.json.id, status: 'ready', lessonId });
  });

  test('a released membership still counts (student logged off)', async () => {
    await app.db.db
      .update(lessonDevices)
      .set({ releasedAt: new Date(now) })
      .where(eq(lessonDevices.deviceId, pc.id));
    const body = randomBytes(200);
    const declared = await declare(body);
    expect(declared.status).toBe(201);
    expect(await put(declared.json.id, body)).toBe(204);
  });

  test('a lesson the device was never in is scope_denied', async () => {
    const room2 = await seedRoom(app.db.db, orgId, siteId, '102');
    await seedUser(app.db.db, orgId, 'teacher2', [{ role: 'teacher', siteId }], { roomIds: [room2] });
    const teacher2 = await loginAs(app, 'teacher2');
    const pc2 = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, {
      roomId: room2,
      hostname: 'pc-02',
    });
    await setCapabilities(app.db.db, orgId, pc2, {});
    await setHeartbeat(app.db.db, pc2, now);
    const otherLesson = (await startLesson(app, teacher2, room2)).json.id;
    expect((await declare(randomBytes(10), { lessonId: otherLesson })).status).toBe(403);
  });

  test('a lesson whose membership row is gone is scope_denied', async () => {
    await app.db.db.delete(lessonDevices).where(eq(lessonDevices.deviceId, pc.id));
    expect((await declare(randomBytes(10))).status).toBe(403);
  });

  test('a lesson id that does not exist is scope_denied', async () => {
    expect((await declare(randomBytes(10), { lessonId: '00000000-0000-4000-8000-0000000000ff' })).status).toBe(403);
  });

  test('a segment over the limit is rejected', async () => {
    expect((await declare(randomBytes(6000))).status).toBe(400);
  });

  test('uploads write no audit entry', async () => {
    const before = (await app.db.db.select().from(auditEvents)).length;
    const body = randomBytes(100);
    const { json } = await declare(body);
    await put(json.id, body);
    expect(await app.db.db.select().from(auditEvents)).toHaveLength(before);
  });
});

// Doimiy yozuv (egasi, 2026-12-20): darssiz bo'lak faqat kompyuterga bog'lanadi.
describe('recording outside a lesson', () => {
  const heartbeat = () => asDevice('POST', '/api/v1/device/heartbeat', {});

  test('the heartbeat asks for recording in the lesson, and at the top level once the lesson ends', async () => {
    const inLesson = await heartbeat();
    expect(inLesson.json.lesson.recording).toMatchObject({ segmentSeconds: 60, maxWidth: 1920 });
    expect(inLesson.json.recording).toBeUndefined();
    await endLesson(app, teacher, lessonId);
    const after = await heartbeat();
    expect(after.json.lesson).toBeNull();
    expect(after.json.recording).toEqual(inLesson.json.lesson.recording);
  });

  test('a segment declared without a lesson is stored for the device', async () => {
    const body = randomBytes(300);
    const declared = await declare(body, { lessonId: undefined });
    expect(declared.status).toBe(201);
    expect(await put(declared.json.id, body)).toBe(204);
    const [row] = await app.db.db.select().from(lessonRecordings);
    expect(row).toMatchObject({ status: 'ready', lessonId: null, deviceId: pc.id, organizationId: orgId, siteId });
  });

  test('the same seq without a lesson is one row, and differs from the lesson segment with that seq', async () => {
    const body = randomBytes(100);
    const a = await declare(body, { lessonId: undefined, seq: 7 });
    const b = await declare(body, { lessonId: undefined, seq: 7 });
    expect(b.json.id).toBe(a.json.id);
    const inLesson = await declare(body, { seq: 7 });
    expect(inLesson.json.id).not.toBe(a.json.id);
    expect(await app.db.db.select().from(lessonRecordings)).toHaveLength(2);
  });
});

describe('purge', () => {
  test('files older than the retention are removed', async () => {
    await seedRow('00000000-0000-4000-8000-000000000001', 1, 100, now - 8 * DAY);
    await seedRow('00000000-0000-4000-8000-000000000002', 2, 100, now - DAY);
    expect(await app.get<RecordingsService>(RecordingsService).purge(now)).toBe(1);
    expect(existsSync(join(dir, '00000000-0000-4000-8000-000000000001'))).toBe(false);
    expect(existsSync(join(dir, '00000000-0000-4000-8000-000000000002'))).toBe(true);
  });

  test('over quota the oldest ready segments go first', async () => {
    const [a, b, c] = ['1', '2', '3'].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [string, string, string];
    await seedRow(a, 1, 5000, now - 3 * 3_600_000);
    await seedRow(b, 2, 5000, now - 2 * 3_600_000);
    await seedRow(c, 3, 5000, now - 3_600_000);
    expect(await app.get<RecordingsService>(RecordingsService).purge(now)).toBe(1);
    const left = (await app.db.db.select().from(lessonRecordings)).map((r) => r.id).sort();
    expect(left).toEqual([b, c]);
    expect(existsSync(join(dir, a))).toBe(false);
    expect(existsSync(join(dir, c))).toBe(true);
  });
});
