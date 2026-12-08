import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeBundle, rawPublicKey } from '../../companion/scripts/bundle.mjs';
import { devices, softwareActions } from '../src/db/schema.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { setHeartbeat } from './support/caps.ts';
import { type DeviceKey, helperRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { idem, startLesson } from './support/lesson.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

// NetSchool'ning o'zini markazdan yangilash (ADR 0021): faqat bosh administrator, faqat reliz kaliti bilan imzolangan
// paket, dars paytida emas.
const dir = mkdtempSync(join(tmpdir(), 'ns-update-'));
const release = generateKeyPairSync('ed25519');
const stranger = generateKeyPairSync('ed25519');
const bundle = (key = release.privateKey, version = 'v2') =>
  makeBundle({ zip: randomBytes(500), privateKey: key, version, sequence: 1_800_000_000, arch: 'amd64' });

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let roomId: string;
let boss: string;
let siteAdmin: string;
let pc: { id: string; key: DeviceKey };

beforeAll(async () => {
  app = await startTestApp({
    now: () => now,
    // Noshirlar ro'yxati bo'sh: yangilanishga u kerak emas (imzo o'rnini bosadi).
    software: { dir, maxBytes: 100_000, publishers: [], updateKey: rawPublicKey(release.publicKey) },
  });
});
afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'boss', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'siteadmin', [{ role: 'school_admin', siteId }]);
  boss = await loginAs(app, 'boss');
  siteAdmin = await loginAs(app, 'siteadmin');
  const key = makeDeviceKey();
  const id = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { roomId, helperKey: key });
  await app.db.db
    .update(devices)
    .set({ helperStatusAt: new Date(now) })
    .where(eq(devices.id, id));
  pc = { id, key };
});

const call = (method: string, path: string, cookie: string, body?: unknown, headers?: Record<string, string>) =>
  app.request(method, `/api/v1${path}`, { cookie, body, headers });
const upload = (file: Buffer, cookie = boss) =>
  app.request('POST', '/api/v1/software/packages?name=x&version=x&fileName=netschool.nsu', { cookie, raw: file });
const body = (packageId: string, over: Record<string, unknown> = {}) => ({
  type: 'update',
  packageId,
  scope: { kind: 'sites', siteIds: [siteId] },
  batchSize: 1,
  ...over,
});
const deploy = async (cookie = boss) => {
  const pkg = (await upload(bundle(release.privateKey, `v${now}`))).json;
  return call('POST', '/software/actions', cookie, { ...body(pkg.id), confirmDeviceCount: 1 }, idem());
};
const helper = async (path: string) => {
  now += 1;
  return (await helperRequest(app, pc.key, pc.id, 'GET', `/api/v1/device/helper${path}`, undefined, now)).json;
};

describe('update packages', () => {
  test('a bundle signed with the release key is listed with its own version', async () => {
    const res = await upload(bundle(release.privateKey, 'abc1234'));
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ kind: 'netschool', name: 'NetSchool', version: 'abc1234' });
  });

  test('a foreign signature or a damaged bundle is refused at upload', async () => {
    const damaged = bundle();
    damaged[damaged.length - 1] = (damaged.at(-1) as number) ^ 1;
    for (const file of [bundle(stranger.privateKey), damaged, randomBytes(400)]) {
      expect((await upload(file)).json.error.code).toBe('validation_failed');
    }
  });
});

describe('update rollout', () => {
  test('only the organization admin deploys it, and it needs no publisher list', async () => {
    const pkg = (await upload(bundle())).json;
    expect((await call('POST', '/software/actions/preview', siteAdmin, body(pkg.id))).status).toBe(403);
    expect((await call('POST', '/software/actions/preview', boss, body(pkg.id))).status).toBe(200);
    const wrong = await call('POST', '/software/actions/preview', boss, body(pkg.id, { type: 'install' }));
    expect(wrong.json.error.reason).toBe('package_kind');
    expect((await deploy()).status).toBe(202);
    expect((await helper('/software-action')).action).toMatchObject({ type: 'update', publishers: [] });
  });

  test('a helper that cannot update itself is reported as outdated', async () => {
    await app.db.db
      .update(devices)
      .set({
        helperStatus: {
          version: '1',
          hook: 'off',
          policy: 'off',
          cad: 'unavailable',
          companion: 'running',
          meshAgent: 'running',
          processGuard: 'off',
          features: ['software'],
        },
      })
      .where(eq(devices.id, pc.id));
    const id = (await deploy()).json.id as string;
    expect((await call('GET', `/software/actions/${id}`, boss)).json.targets[0]).toMatchObject({ code: 'outdated' });
  });

  // Yangilanish Companion'ni qayta ishga tushiradi: dars paytida bloklangan sinf ochilib qolmasin.
  test('waits while the computer is in a lesson, without pausing the rollout', async () => {
    await setHeartbeat(app.db.db, pc.id, now);
    await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
    const teacher = await loginAs(app, 'teacher1');
    expect((await startLesson(app, teacher, roomId)).status).toBe(201);
    await deploy();
    expect((await helper('/lock-state')).softwareAction).toBeNull();
    expect((await helper('/software-action')).action).toBeNull();
    for (let i = 0; i < 4; i += 1) {
      now += 10 * 60_000;
      await app.get<MaintenanceWorker>(MaintenanceWorker).tick(now);
    }
    expect((await app.db.db.select().from(softwareActions))[0]?.status).toBe('running');
  });

  test('is delivered once the lesson has ended', async () => {
    await setHeartbeat(app.db.db, pc.id, now);
    await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
    const teacher = await loginAs(app, 'teacher1');
    const lesson = (await startLesson(app, teacher, roomId)).json.id as string;
    await deploy();
    await call('POST', `/lessons/${lesson}/end`, teacher, { restart: false }, idem());
    expect((await helper('/software-action')).action).toMatchObject({ type: 'update' });
  });

  test('only the organization admin resumes or cancels it', async () => {
    const id = (await deploy()).json.id as string;
    expect((await call('POST', `/software/actions/${id}/cancel`, siteAdmin, {})).status).toBe(403);
    expect((await call('POST', `/software/actions/${id}/resume`, siteAdmin, {})).status).toBe(403);
    expect((await call('GET', `/software/actions/${id}`, siteAdmin)).status).toBe(200);
    expect((await call('POST', `/software/actions/${id}/cancel`, boss, {})).status).toBe(200);
  });
});
