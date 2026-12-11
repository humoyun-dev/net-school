import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, deviceRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedUser } from './support/seed.ts';

const dir = mkdtempSync(join(tmpdir(), 'ns-wallpaper-'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const png = () => Buffer.concat([PNG, randomBytes(500)]);
const jpg = () => Buffer.concat([JPG, randomBytes(500)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const MAX = 10 * 1024 * 1024;

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let otherSiteId: string;
let boss: string;
let itSupport: string;
let teacher: string;
let pc: { id: string; key: DeviceKey };

beforeAll(async () => {
  app = await startTestApp({
    now: () => now,
    files: { dir, maxBytes: 5000, quotaBytes: 12_000, retentionDays: 30 },
  });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  ({ orgId, siteId, otherSiteId } = await seedOrg(app.db.db));
  await seedUser(app.db.db, orgId, 'boss', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'itsupport', [{ role: 'it_support', siteId }]);
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }]);
  boss = await loginAs(app, 'boss');
  itSupport = await loginAs(app, 'itsupport');
  teacher = await loginAs(app, 'teacher1');
  const key = makeDeviceKey();
  pc = { id: await seedDevice(app.db.db, orgId, siteId, key.publicKey, { hostname: 'pc-01' }), key };
});
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

const upload = (file: Buffer, cookie = boss, site?: string, headers?: Record<string, string>) =>
  app.request('POST', `/api/v1/policies/wallpaper-image${site ? `?siteId=${site}` : ''}`, {
    cookie,
    raw: file,
    headers,
  });
const putBaseline = (wallpaperImage: unknown, site?: string, cookie = boss, ifMatch = '0') =>
  app.request('PUT', `/api/v1/policies/baseline${site ? `?siteId=${site}` : ''}`, {
    cookie,
    body: { schemaVersion: 1, os: { wallpaperImage } },
    headers: { 'if-match': ifMatch },
  });
const download = (digest: string, d = pc) => {
  now += 1;
  const path = `/api/v1/device/wallpaper/${digest}`;
  return deviceRequest(app, d.key, d.id, 'GET', path, undefined, now);
};
const audit = (action: string) => app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action));

describe('wallpaper image upload', () => {
  test('uploading a png returns its sha256 and stores the file', async () => {
    const file = png();
    const res = await upload(file);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json).toEqual({ sha256: sha(file), contentType: 'image/png', size: file.length });
    expect(readFileSync(join(dir, 'wallpapers', `${sha(file)}.png`))).toEqual(file);
    // Takror yuklash ham muvaffaqiyatli (bir xil fayl), vaqtinchalik fayl qolmaydi.
    expect((await upload(file)).status).toBe(201);
    expect(readdirSync(join(dir, 'wallpapers'))).toEqual([`${sha(file)}.png`]);
    const jpeg = jpg();
    expect((await upload(jpeg)).json).toMatchObject({ contentType: 'image/jpeg' });
    expect(existsSync(join(dir, 'wallpapers', `${sha(jpeg)}.jpg`))).toBe(true);
    // Audit: faqat sha256/o'lcham, baytlar emas.
    const [row] = await audit('policy.wallpaper_upload');
    expect(row?.details).toEqual({ sha256: sha(file), size: file.length, contentType: 'image/png' });
  });

  test('a non-image or over 10 MB upload is rejected', async () => {
    expect((await upload(randomBytes(500))).status).toBe(400);
    expect((await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status).toBe(400);
    expect((await upload(Buffer.concat([Buffer.from('GIF89a'), randomBytes(100)]))).status).toBe(400);
    expect((await upload(Buffer.alloc(0))).status).toBe(400);
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(MAX - PNG.length + 1)]))).status).toBe(400);
    expect((await upload(png(), boss, undefined, { 'content-type': 'application/json' })).status).toBe(400);
    // Aynan 10 MiB — chegara ichida.
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(MAX - PNG.length)]))).status).toBe(201);
  });

  test('only policy.manage may upload', async () => {
    expect((await upload(png(), teacher, siteId)).status).toBe(403);
    // Site IT admini tashkilot bazasiga yuklay olmaydi, o'z binosiga — ha.
    expect((await upload(png(), itSupport)).status).toBe(403);
    expect((await upload(png(), itSupport, otherSiteId)).status).toBe(403);
    expect((await upload(png(), itSupport, siteId)).status).toBe(201);
    expect((await upload(png(), boss, siteId)).status).toBe(201);
    expect((await app.request('POST', '/api/v1/policies/wallpaper-image', { raw: png() })).status).toBe(401);
  });

  test('without file storage the upload is unavailable', async () => {
    const bare = await startTestApp({ db: app.db });
    try {
      const cookie = await loginAs(bare, 'boss');
      const res = await bare.request('POST', '/api/v1/policies/wallpaper-image', { cookie, raw: png() });
      expect(res.status).toBe(409);
      expect(res.json.error.code).toBe('capability_unavailable');
    } finally {
      await bare.close();
    }
  });
});

describe('wallpaper image in the baseline', () => {
  const stored = async (file: Buffer, site?: string) => (await upload(file, boss, site)).json;

  test('a baseline may only point at an uploaded image', async () => {
    const ghost = { sha256: 'a'.repeat(64), contentType: 'image/png', size: 10 };
    expect((await putBaseline(ghost)).status).toBe(400);
    expect((await putBaseline({ ...ghost, sha256: 'xyz' })).status).toBe(400);
    expect((await putBaseline(await stored(png()))).status).toBe(201);
    expect((await putBaseline(null, undefined, boss, '1')).status).toBe(201);
  });

  test('restoring a version whose image is gone is rejected', async () => {
    const file = png();
    const image = await stored(file);
    const v1 = await putBaseline(image);
    expect((await putBaseline(null, undefined, boss, '1')).status).toBe(201);
    const restore = () =>
      app.request('POST', `/api/v1/policies/baseline/versions/${v1.json.id}/restore`, {
        cookie: boss,
        headers: { 'if-match': '2' },
      });
    rmSync(join(dir, 'wallpapers', `${image.sha256}.png`));
    const res = await restore();
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('validation_failed');
    // Rasm qaytarilsa tiklash o'tadi.
    await upload(file);
    expect((await restore()).status).toBe(201);
  });

  test('the panel cannot read an image that only another site references', async () => {
    const mine = await stored(png());
    const theirs = await stored(png());
    await putBaseline(mine, siteId);
    await putBaseline(theirs, otherSiteId);
    const get = (digest: string, site?: string, cookie = itSupport) =>
      app.request('GET', `/api/v1/policies/wallpaper-image/${digest}${site ? `?siteId=${site}` : ''}`, { cookie });
    expect((await get(mine.sha256, siteId)).status).toBe(200);
    expect((await get(theirs.sha256, siteId)).status).toBe(404);
    expect((await get(theirs.sha256, otherSiteId)).status).toBe(403);
    // Tashkilot qatlamidagi rasm sayt ko'lamida ham o'qiladi, sayt rasmi tashkilot ko'lamida o'qilmaydi.
    const org = await stored(png());
    await putBaseline(org);
    expect((await get(org.sha256, siteId)).status).toBe(200);
    expect((await get(mine.sha256, undefined, boss)).status).toBe(404);
    expect((await get(theirs.sha256, otherSiteId, boss)).status).toBe(200);
  });

  test('a device downloads only the image of its effective baseline', async () => {
    const file = png();
    const image = await stored(file);
    const other = await stored(png());
    expect((await download(image.sha256)).status).toBe(404);
    expect((await putBaseline(image)).status).toBe(201);
    const ok = await download(image.sha256);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.bytes).toEqual(file);
    // Yuklangan, lekin bazada yo'q va begona sha256 — 404.
    expect((await download(other.sha256)).status).toBe(404);
    expect((await download('f'.repeat(64))).status).toBe(404);
    expect((await download('..%2F..%2Fetc')).status).toBe(404);
    // Siyosat hujjati qurilmaga rasm izini beradi.
    const policy = await deviceRequest(app, pc.key, pc.id, 'GET', '/api/v1/device/policy', undefined, now + 5);
    expect(policy.json.baseline.document.os.wallpaperImage).toEqual(image);
  });

  test('site image wins over the organisation image', async () => {
    const orgImage = await stored(png());
    const siteImage = await stored(jpg(), siteId);
    await putBaseline(orgImage);
    expect((await download(orgImage.sha256)).status).toBe(200);
    expect((await putBaseline(siteImage, siteId)).status).toBe(201);
    expect((await download(siteImage.sha256)).status).toBe(200);
    expect((await download(orgImage.sha256)).status).toBe(404);
    const other = makeDeviceKey();
    const elsewhere = {
      id: await seedDevice(app.db.db, orgId, otherSiteId, other.publicKey, { hostname: 'pc-b' }),
      key: other,
    };
    expect((await download(orgImage.sha256, elsewhere)).status).toBe(200);
    expect((await download(siteImage.sha256, elsewhere)).status).toBe(404);
  });

  test('a device from another organisation cannot download it', async () => {
    const image = await stored(png());
    await putBaseline(image);
    const foreign = await seedOrg(app.db.db, 'Maktab 2');
    const key = makeDeviceKey();
    const alien = { id: await seedDevice(app.db.db, foreign.orgId, foreign.siteId, key.publicKey), key };
    expect((await download(image.sha256, alien)).status).toBe(404);
  });

  test('the panel reads the image of a saved baseline only', async () => {
    const file = png();
    const image = await stored(file);
    const get = (digest: string, cookie = boss) =>
      app.request('GET', `/api/v1/policies/wallpaper-image/${digest}`, { cookie });
    expect((await get(image.sha256)).status).toBe(404);
    await putBaseline(image);
    const res = await get(image.sha256);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.bytes).toEqual(file);
    expect((await get(image.sha256, teacher)).status).toBe(403);
    expect((await get('nope')).status).toBe(404);
  });
});
