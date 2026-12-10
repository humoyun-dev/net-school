import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { campusSoftwarePayloadSchema } from '@netschool/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Access } from '../src/common/access.ts';
import { campusActions, softwarePackages } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, makeDeviceKey, signingInput } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedUser } from './support/seed.ts';

const dir = mkdtempSync(join(tmpdir(), 'ns-campus-packages-'));
// MSI — OLE compound fayl.
const MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const msi = () => Buffer.concat([MAGIC, randomBytes(2000)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let orgAdmin: string;
let orgAdminId: string;
let siteIt: string;

beforeAll(async () => {
  app = await startTestApp({ now: () => now, software: { dir, maxBytes: 10_000, publishers: [] } });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  let siteId: string;
  ({ orgId, siteId } = await seedOrg(app.db.db));
  orgAdminId = await seedUser(app.db.db, orgId, 'org1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  orgAdmin = await loginAs(app, 'org1');
  siteIt = await loginAs(app, 'it1');
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

const SYNC = '/api/v1/campus/sync';
const iso = (ms: number) => new Date(ms).toISOString();

function snapshot() {
  const site = randomUUID();
  return {
    hubVersion: '0.9.0',
    takenAt: iso(now),
    sites: [{ id: site, name: 'Kampus binosi' }],
    rooms: [],
    devices: [0, 1].map((i) => ({
      id: randomUUID(),
      siteId: site,
      roomId: null,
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
type Campus = { key: DeviceKey; hubId: string; snap: ReturnType<typeof snapshot> };

// Imzolangan so'rov (GET'da tana bo'sh). Vaqt har chaqiruvda oshadi; `at` bilan qaytarib (replay) yuboriladi.
function signed(c: Campus, method: string, path: string, body?: unknown, at = ++now) {
  const raw = body === undefined ? '' : JSON.stringify(body);
  return app.request(method, path, {
    body,
    origin: null,
    headers: {
      'x-ns-hub-id': c.hubId,
      'x-ns-timestamp': String(at),
      'x-ns-signature': c.key.sign(signingInput(method, path, at, raw)),
    },
  });
}

async function campus(): Promise<Campus> {
  const key = makeDeviceKey();
  const pairing = await app.request('POST', '/api/v1/campus-hubs/pairings', {
    body: { name: 'Kampus 2' },
    cookie: orgAdmin,
  });
  const claimed = await app.request('POST', '/api/v1/campus/claim', {
    origin: null,
    body: { token: pairing.json.token, publicKey: key.publicKey },
  });
  const c = { key, hubId: claimed.json.hubId as string, snap: snapshot() };
  expect((await signed(c, 'POST', SYNC, { snapshot: c.snap, audit: [] })).status).toBe(200);
  return c;
}

async function upload(file: Buffer, fileName = 'app.msi') {
  const res = await app.request('POST', `/api/v1/software/packages?name=7-Zip&version=24.9&fileName=${fileName}`, {
    cookie: orgAdmin,
    raw: file,
  });
  expect(res.status).toBe(201);
  return res.json as { id: string; sha256: string };
}

const body = (c: Campus, packageId: string, over: Record<string, unknown> = {}) => ({
  kind: 'software',
  payload: {
    type: 'install',
    packageId,
    scope: { kind: 'sites', siteIds: [c.snap.sites[0]?.id] },
    batchSize: 2,
    confirmDeviceCount: 2,
    ...over,
  },
});
const create = (c: Campus, b: unknown, cookie = orgAdmin) =>
  app.request('POST', `/api/v1/campus-hubs/${c.hubId}/actions`, {
    body: b,
    cookie,
    headers: { 'idempotency-key': randomUUID() },
  });
const download = (c: Campus, hash: string, at?: number) =>
  signed(c, 'GET', `/api/v1/campus/packages/${hash}`, undefined, at);

describe('campus software actions', () => {
  test('org-wide admin queues a software action for a catalog package', async () => {
    const c = await campus();
    const file = msi();
    const pkg = await upload(file);
    const res = await create(c, body(c, pkg.id));
    expect(res.status).toBe(201);
    expect(res.json.kind).toBe('software');
    expect(campusSoftwarePayloadSchema.parse(res.json.payload)).toEqual({
      type: 'install',
      package: {
        id: pkg.id,
        kind: 'msi',
        name: '7-Zip',
        version: '24.9',
        fileName: 'app.msi',
        size: file.length,
        sha256: sha(file),
      },
      scope: { kind: 'sites', siteIds: [c.snap.sites[0]?.id] },
      batchSize: 2,
      confirmDeviceCount: 2,
    });
  });

  test('a Unix package is queued with its kind and downloaded from its own file', async () => {
    const c = await campus();
    const file = Buffer.concat([Buffer.from('!<arch>\n'), randomBytes(500)]);
    const pkg = await upload(file, 'tool.deb');
    const res = await create(c, body(c, pkg.id));
    expect(res.status).toBe(201);
    expect(campusSoftwarePayloadSchema.parse(res.json.payload).package).toMatchObject({
      kind: 'deb',
      fileName: 'tool.deb',
    });
    const got = await download(c, pkg.sha256);
    expect(got.status).toBe(200);
    expect(got.bytes.equals(file)).toBe(true);
  });

  test('a retired or missing package cannot be queued', async () => {
    const c = await campus();
    const pkg = await upload(msi());
    expect((await create(c, body(c, randomUUID()))).status).toBe(400);
    await app.request('DELETE', `/api/v1/software/packages/${pkg.id}`, { cookie: orgAdmin });
    expect((await create(c, body(c, pkg.id))).status).toBe(400);
  });

  const netschoolPackage = async () => {
    const [pkg] = await app.db.db
      .insert(softwarePackages)
      .values({
        organizationId: orgId,
        name: 'NetSchool',
        version: '2.0.0',
        fileName: 'netschool.nsu',
        format: 'nsu',
        size: 10,
        sha256: 'ab'.repeat(32),
        createdBy: orgAdminId,
        createdAt: new Date(now),
      })
      .returning();
    return pkg?.id as string;
  };

  test('a netschool bundle only goes with update', async () => {
    const c = await campus();
    const id = await netschoolPackage();
    expect((await create(c, body(c, id))).status).toBe(400);
    const ok = await create(c, body(c, id, { type: 'update' }));
    expect(ok.status).toBe(201);
    expect(ok.json.payload.package.kind).toBe('netschool');
  });

  // Org-wide rolda deploy bor-u publish yo'q aktyor yo'q (school_admin hammasini oladi), shuning uchun qoida
  // Access.require orqali rad etiladi: update software.publish'ni ham so'raydi, install so'ramaydi (mahalliy P2g kabi).
  test('update needs software.publish in addition to software.deploy', async () => {
    const c = await campus();
    const id = await netschoolPackage();
    const pkg = await upload(msi());
    const require = Access.prototype.require;
    const asked: string[] = [];
    vi.spyOn(Access.prototype, 'require').mockImplementation(function (this: Access, ctx, action, target, on) {
      asked.push(action);
      return action === 'software.publish' ? this.deny(ctx, action, on) : require.call(this, ctx, action, target, on);
    });
    expect((await create(c, body(c, id, { type: 'update' }))).status).toBe(403);
    expect(await app.db.db.select().from(campusActions)).toHaveLength(0);
    expect((await create(c, body(c, pkg.id))).status).toBe(201);
    // Faqat update so'rovi software.publish'ni so'raydi.
    expect(asked.filter((a) => a === 'software.publish')).toHaveLength(1);
  });

  test('software needs software.deploy at organization scope', async () => {
    const c = await campus();
    const pkg = await upload(msi());
    expect((await create(c, body(c, pkg.id), siteIt)).status).toBe(403);
  });
});

describe('campus package download', () => {
  test('a hub downloads a package of its own software action', async () => {
    const c = await campus();
    const file = msi();
    const pkg = await upload(file);
    expect((await create(c, body(c, pkg.id))).status).toBe(201);
    const res = await download(c, pkg.sha256);
    expect(res.status).toBe(200);
    expect(res.bytes.equals(file)).toBe(true);
    expect(res.headers.get('content-length')).toBe(String(file.length));
  });

  test('a hub cannot download a package not in its actions or of another hub', async () => {
    const c = await campus();
    const other = await campus();
    const pkg = await upload(msi());
    const stray = await upload(msi());
    expect((await create(c, body(c, pkg.id))).status).toBe(201);
    expect((await download(c, stray.sha256)).status).toBe(403);
    expect((await download(other, pkg.sha256)).status).toBe(403);
    expect((await download(c, 'not-a-hash')).status).toBe(403);
  });

  test('a package retired after queuing can still be downloaded for that action', async () => {
    const c = await campus();
    const file = msi();
    const pkg = await upload(file);
    const created = await create(c, body(c, pkg.id));
    await app.request('DELETE', `/api/v1/software/packages/${pkg.id}`, { cookie: orgAdmin });
    expect((await download(c, pkg.sha256)).status).toBe(200);
    // Yakunlangan amal 24 soat ichida ham ruxsat beradi, undan keyin esa yo'q.
    await app.db.db.update(campusActions).set({ status: 'done' }).where(eq(campusActions.id, created.json.id));
    expect((await download(c, pkg.sha256)).status).toBe(200);
    now += 25 * 3_600_000;
    expect((await download(c, pkg.sha256)).status).toBe(403);
  });

  test('an unsigned or replayed download request is rejected', async () => {
    const c = await campus();
    const pkg = await upload(msi());
    expect((await create(c, body(c, pkg.id))).status).toBe(201);
    expect((await app.request('GET', `/api/v1/campus/packages/${pkg.sha256}`, { origin: null })).status).toBe(401);
    const at = ++now;
    expect((await download(c, pkg.sha256, at)).status).toBe(200);
    expect((await download(c, pkg.sha256, at)).status).toBe(401);
  });
});
