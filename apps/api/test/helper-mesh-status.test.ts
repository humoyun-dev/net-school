import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { meshBindings, sites } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, helperRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { FakeMesh } from './support/mesh.ts';
import { seedOrg, seedUser } from './support/seed.ts';

// Helper qotib qolgan MeshAgent'ni faqat hub "oflayn" desa qayta ishga tushiradi: hub aniq bilmasa null.
const mesh = new FakeMesh();
let now = 1_800_000_000_000;
let app: TestApp;
let device: string;
let key: DeviceKey;
let unbound: string;
let unboundKey: DeviceKey;

beforeAll(async () => {
  app = await startTestApp({ now: () => now, deviceManagement: mesh.factory });
});
afterAll(async () => {
  await app?.close();
});
beforeEach(async () => {
  now += 3_600_000;
  mesh.failing = false;
  mesh.nodes.clear();
  mesh.nodes.set('node//a', { domain: '', name: 'a', online: false });
  await app.db.reset();
  const { orgId, siteId } = await seedOrg(app.db.db);
  await app.db.db.update(sites).set({ meshDomainId: '' }).where(eq(sites.id, siteId));
  const userId = await seedUser(app.db.db, orgId, 'boss', [{ role: 'school_admin', siteId: null }]);
  key = makeDeviceKey();
  unboundKey = makeDeviceKey();
  device = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { helperKey: key });
  unbound = await seedDevice(app.db.db, orgId, siteId, makeDeviceKey().publicKey, { helperKey: unboundKey });
  await app.db.db.insert(meshBindings).values({
    deviceId: device,
    organizationId: orgId,
    siteId,
    meshInstanceId: 'local',
    meshDomainId: '',
    meshNodeId: 'node//a',
    boundBy: userId,
  });
});

const poll = async (id = device, k = key) => {
  now += 1;
  const res = await helperRequest(app, k, id, 'GET', '/api/v1/device/helper/lock-state', undefined, now);
  // Fon yangilanishi tugasin: so'rov o'zi MeshCentral'ni kutmaydi.
  await new Promise((r) => setTimeout(r, 50));
  return res.json.meshAgentOnline as boolean | null;
};

describe('mesh agent status for the helper', () => {
  test('comes from a cached snapshot, never from the request itself', async () => {
    const calls = () => [...mesh.listCalls.values()].reduce((a, b) => a + b, 0);
    const before = calls();
    expect(await poll()).toBeNull();
    expect(await poll()).toBe(false);
    expect(await poll()).toBe(false);
    expect(calls() - before).toBe(1);
    mesh.nodes.set('node//a', { domain: '', name: 'a', online: true });
    now += 31_000;
    await poll();
    expect(await poll()).toBe(true);
  });

  test('is unknown for an unbound computer', async () => {
    await poll(unbound, unboundKey);
    expect(await poll(unbound, unboundKey)).toBeNull();
  });

  test('becomes unknown when MeshCentral stops answering', async () => {
    await poll();
    expect(await poll()).toBe(false);
    mesh.failing = true;
    now += 91_000;
    expect(await poll()).toBeNull();
  });
});
