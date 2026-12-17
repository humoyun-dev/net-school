import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, meshBindings } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, deviceRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { FakeMesh } from './support/mesh.ts';
import { seedOrg, seedUser } from './support/seed.ts';

const mesh = new FakeMesh();
let app: TestApp;
let orgId: string;
let siteId: string;
let admin: string;
let ts = Date.now();

beforeAll(async () => {
  app = await startTestApp({ deviceManagement: mesh.factory });
});
beforeEach(async () => {
  mesh.nodes.clear();
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId: null }]);
  admin = await loginAs(app, 'admin1');
  await app.request('PUT', `/api/v1/sites/${siteId}/mesh-domain`, { body: { meshDomainId: '' }, cookie: admin });
});
afterAll(async () => {
  await app?.close();
});

// FakeMesh node hostname = `${name}.lan`.
async function pc(hostname = 'pc-01.lan'): Promise<{ id: string; key: DeviceKey }> {
  const key = makeDeviceKey();
  return { id: await seedDevice(app.db.db, orgId, siteId, key.publicKey, { hostname }), key };
}
const auto = (d: { id: string; key: DeviceKey }) =>
  deviceRequest(app, d.key, d.id, 'POST', '/api/v1/device/mesh-binding/auto', undefined, ++ts);
const node = (name: string, online = true) => mesh.nodes.set(`node-${name}`, { domain: '', name, online });

describe('POST /api/v1/device/mesh-binding/auto', () => {
  test('binds the single matching online unbound node, bound_by null, audit via auto', async () => {
    const d = await pc();
    node('pc-01');
    node('pc-02');
    const res = await auto(d);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ meshNodeId: 'node-pc-01' });
    const [row] = await app.db.db.select().from(meshBindings);
    expect(row).toMatchObject({ deviceId: d.id, meshNodeId: 'node-pc-01', boundBy: null });
    const [audit] = await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'device.bind'));
    expect(audit).toMatchObject({ actorUserId: null, targetId: d.id });
    expect(audit?.details).toEqual({ meshNodeId: 'node-pc-01', via: 'auto' });
  });

  test('no matching node is mesh_node_not_found', async () => {
    const d = await pc();
    node('pc-02');
    const res = await auto(d);
    expect(res.status).toBe(409);
    expect(res.json.error.reason).toBe('mesh_node_not_found');
    expect(await app.db.db.select().from(meshBindings)).toHaveLength(0);
  });

  test('two matching nodes are mesh_node_ambiguous and nothing is bound', async () => {
    const d = await pc();
    mesh.nodes.set('node-1', { domain: '', name: 'pc-01', online: true });
    mesh.nodes.set('node-2', { domain: '', name: 'PC-01', online: true });
    const res = await auto(d);
    expect(res.status).toBe(409);
    expect(res.json.error.reason).toBe('mesh_node_ambiguous');
    expect(await app.db.db.select().from(meshBindings)).toHaveLength(0);
  });

  test('offline or already bound nodes are not candidates', async () => {
    const d = await pc();
    const other = await pc('pc-01.lan');
    node('pc-01', false);
    expect((await auto(d)).json.error.reason).toBe('mesh_node_not_found');
    mesh.nodes.set('node-b', { domain: '', name: 'pc-01', online: true });
    expect((await auto(other)).status).toBe(200);
    // node-b endi `other`ga bog'langan; `d` uchun faqat oflayn node qoldi.
    const res = await auto(d);
    expect(res.status).toBe(409);
    expect(res.json.error.reason).toBe('mesh_node_not_found');
  });

  test('hostname match ignores case', async () => {
    const d = await pc('PC-01.LAN');
    node('pc-01');
    expect((await auto(d)).json).toEqual({ meshNodeId: 'node-pc-01' });
  });

  test('an already bound device gets its node back; another node stays untouched', async () => {
    const d = await pc();
    node('pc-01');
    expect((await auto(d)).status).toBe(200);
    node('pc-extra');
    const again = await auto(d);
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ meshNodeId: 'node-pc-01' });
    expect(await app.db.db.select().from(meshBindings)).toHaveLength(1);
    expect(await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'device.bind'))).toHaveLength(1);
  });

  test('a device bound manually to a different node gets that node back', async () => {
    const d = await pc();
    node('pc-01');
    node('pc-09');
    await app.request('PUT', `/api/v1/devices/${d.id}/mesh-binding`, {
      body: { meshNodeId: 'node-pc-09' },
      cookie: admin,
    });
    const res = await auto(d);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ meshNodeId: 'node-pc-09' });
  });

  test('site without a mesh domain is capability_unavailable', async () => {
    await app.db.reset();
    ({ orgId, siteId } = await seedOrg(app.db.db));
    const d = await pc();
    const res = await auto(d);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('capability_unavailable');
  });
});
