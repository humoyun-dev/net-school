import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lessonRecordingsSchema } from '@netschool/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, lessonRecordings } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { makeDeviceKey, seedDevice } from './support/device.ts';
import { startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

const dir = mkdtempSync(join(tmpdir(), 'ns-rec-admin-'));
let now = 1_810_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let otherSiteId: string;
let roomId: string;
let lessonId: string;
let pcId: string;
let admin: string;
let teacher: string;
let itSupport: string;
let siteBAdmin: string;

beforeAll(async () => {
  app = await startTestApp({
    now: () => now,
    recordings: { dir, maxSegmentBytes: 5000, quotaBytes: 12_000, retentionDays: 7 },
  });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  ({ orgId, siteId, otherSiteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'adminB', [{ role: 'school_admin', siteId: otherSiteId }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  teacher = await loginAs(app, 'teacher1');
  admin = await loginAs(app, 'admin1');
  siteBAdmin = await loginAs(app, 'adminB');
  itSupport = await loginAs(app, 'it1');
  pcId = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { roomId, hostname: 'pc-01' });
  lessonId = (await startLesson(app, teacher, roomId, { title: 'Algebra' })).json.id;
});
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

async function seg(seq: number, over: Partial<typeof lessonRecordings.$inferInsert> = {}) {
  const id = crypto.randomUUID();
  await app.db.db.insert(lessonRecordings).values({
    id,
    organizationId: orgId,
    siteId,
    lessonId,
    deviceId: pcId,
    seq,
    startedAt: new Date(now + seq * 60_000),
    durationMs: 60_000,
    size: 4,
    sha256: 'a'.repeat(64),
    status: 'ready',
    createdAt: new Date(now),
    ...over,
  });
  writeFileSync(join(dir, id), 'WEBM');
  return id;
}
const list = (cookie: string, room = roomId) => app.request('GET', `/api/v1/rooms/${room}/recordings`, { cookie });
const audits = async () =>
  (await app.db.db.select().from(auditEvents)).filter((e) => e.action === 'recording.view' && e.result === 'succeeded');

describe('admin reads recordings', () => {
  test('school admin sees segments ordered by seq with the gap visible', async () => {
    await seg(3);
    await seg(1);
    await seg(2, { status: 'pending' });
    const res = await list(admin);
    expect(res.status).toBe(200);
    const [l] = lessonRecordingsSchema.array().parse(res.json);
    expect(l).toMatchObject({ lessonId, title: 'Algebra', endedAt: null });
    expect(l?.devices).toHaveLength(1);
    expect(l?.devices[0]).toMatchObject({ deviceId: pcId, hostname: 'pc-01' });
    expect(l?.devices[0]?.segments.map((s) => s.seq)).toEqual([1, 3]);
  });

  test('teacher and it_support are denied', async () => {
    await seg(1);
    expect((await list(teacher)).status).toBe(403);
    expect((await list(itSupport)).status).toBe(403);
    const id = await seg(2);
    expect((await app.request('GET', `/api/v1/recordings/${id}/content`, { cookie: teacher })).status).toBe(403);
    expect((await audits()).length).toBe(0);
  });

  test('another site admin sees nothing of this site', async () => {
    const id = await seg(1);
    expect((await list(siteBAdmin)).status).toBe(403);
    expect((await app.request('GET', `/api/v1/recordings/${id}/content`, { cookie: siteBAdmin })).status).toBe(403);
    expect((await audits()).length).toBe(0);
  });

  test('download is an attachment and writes exactly one metadata-only audit row', async () => {
    const id = await seg(7);
    const res = await app.request('GET', `/api/v1/recordings/${id}/content`, { cookie: admin });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-disposition')).toContain('pc-01-Algebra-7.webm');
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      result: 'succeeded',
      targetId: id,
      details: { recordingId: id, lessonId, deviceId: pcId, seq: 7 },
    });
  });

  test('pending or unknown recording is not downloadable', async () => {
    const pending = await seg(1, { status: 'pending' });
    expect((await app.request('GET', `/api/v1/recordings/${pending}/content`, { cookie: admin })).status).toBe(403);
    expect((await app.request('GET', `/api/v1/recordings/not-a-uuid/content`, { cookie: admin })).status).toBe(403);
    expect((await audits()).length).toBe(0);
  });

  test('a ready row without its file is a clean 404 and writes no succeeded audit row', async () => {
    const id = await seg(1);
    rmSync(join(dir, id));
    const res = await app.request('GET', `/api/v1/recordings/${id}/content`, { cookie: admin });
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.json)).not.toContain(dir);
    expect(await audits()).toHaveLength(0);
  });
});
