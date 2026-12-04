import { tick } from '@netschool/test-support';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sites } from '../../apps/api/src/db/schema.ts';
import { seedUser } from '../../apps/api/test/support/seed.ts';
import { type ApiInstance, newKey, type SeededLesson, startApi } from '../contracts/harness/api.ts';
import { type MeshCentralInstance, startMeshCentral } from '../contracts/harness/meshcentral.ts';
import { waitFor } from '../contracts/harness/viewer.ts';
import { type MeshSpy, spyOnMesh } from './support/mesh-spy.ts';

// §15.1 va §7.1: markaziy IT admin butun universitet yoki tanlangan bino/xonani o'chiradi, qayta yuklaydi va yoqadi,
// har qurilma natijasi ko'rinadi. So'rovlar haqiqiy MeshCentral'ga boradi; agentning o'chishi harness'da ko'rsatiladi.
let mc: MeshCentralInstance;
let api: ApiInstance;
let spy: MeshSpy;
let orgAdmin: string;
let first: SeededLesson;
let second: SeededLesson;

beforeAll(async () => {
  spy = spyOnMesh();
  mc = await startMeshCentral();
  api = await startApi(mc);
  await seedUser(api.db.db, api.orgId, 'orgadmin', [{ role: 'school_admin', siteId: null }]);
  orgAdmin = await api.login('orgadmin');
  first = await api.seedLessonWithBoundDevice();
  second = await api.seedLessonWithBoundDevice();
});
afterAll(async () => {
  await api?.close();
  await mc?.stop();
  spy?.restore();
});

type Scope = Record<string, unknown>;
interface Target {
  deviceId: string;
  status: string;
  reason: string | null;
}

const create = (cookie: string, body: Record<string, unknown>, key = newKey()) =>
  api.request('POST', '/api/v1/power-actions', { cookie, body, key });

async function started(body: Record<string, unknown>): Promise<string> {
  const res = await create(orgAdmin, body);
  expect(res.status, JSON.stringify(res.json)).toBe(202);
  return res.json.id;
}

const action = async (id: string) =>
  (await api.request('GET', `/api/v1/power-actions/${id}`, { cookie: orgAdmin })).json;
const targetOf = async (id: string, deviceId: string): Promise<Target | undefined> =>
  (await action(id)).targets.find((t: Target) => t.deviceId === deviceId);

const outcome = (id: string, deviceId: string, status: string) =>
  waitFor(async () => (await targetOf(id, deviceId))?.status === status, 20_000, `target ${status}`);

const powerRequests = (nodeId: string, from = 0) =>
  spy.requests.slice(from).filter((r) => r.action === 'poweraction' && JSON.stringify(r.payload).includes(nodeId));

// Ochiq amal keyingi testga o'tmasin (va 60 s dan keyin majburiy buyruq ketmasin): qurilmalar "o'chadi", keyin qaytadi.
async function finish(id: string) {
  for (const d of [first, second]) api.setAgentOnline(d.meshNodeId, false);
  await waitFor(async () => (await action(id)).status === 'completed', 20_000, 'action completed');
  for (const d of [first, second]) api.setAgentOnline(d.meshNodeId, true);
}

const preview = async (scope: Scope) =>
  (await api.request('POST', '/api/v1/power-actions/preview', { cookie: orgAdmin, body: { type: 'shutdown', scope } }))
    .json;

describe('central power management acceptance', () => {
  test('org admin shuts down the whole organization and sees each device', async () => {
    const scope = { kind: 'organization' };
    expect(await preview(scope)).toEqual({ deviceCount: 2, unbound: 0, agentOnline: 2, agentOffline: 0 });
    const from = spy.requests.length;
    const id = await started({ type: 'shutdown', scope, confirmDeviceCount: 2 });
    await outcome(id, first.deviceId, 'sent');
    await outcome(id, second.deviceId, 'sent');
    expect(powerRequests(first.meshNodeId, from)).toHaveLength(1);
    expect(powerRequests(second.meshNodeId, from)).toHaveLength(1);

    api.setAgentOnline(first.meshNodeId, false);
    await outcome(id, first.deviceId, 'succeeded');
    expect((await targetOf(id, second.deviceId))?.status).toBe('sent');
    await finish(id);
  });

  test('building and room scopes reach exactly their devices', async () => {
    const building = { kind: 'sites', siteIds: [api.siteId] };
    expect((await preview(building)).deviceCount).toBe(2);
    const wide = await started({ type: 'shutdown', scope: building, confirmDeviceCount: 2 });
    expect((await action(wide)).targets.map((t: Target) => t.deviceId).sort()).toEqual(
      [first.deviceId, second.deviceId].sort(),
    );
    await finish(wide);

    const room = { kind: 'rooms', roomIds: [first.roomId] };
    expect((await preview(room)).deviceCount).toBe(1);
    const narrow = await started({ type: 'shutdown', scope: room });
    expect((await action(narrow)).targets.map((t: Target) => t.deviceId)).toEqual([first.deviceId]);
    await finish(narrow);
  });

  test('reboot succeeds only after the agent leaves and returns', async () => {
    const id = await started({ type: 'reboot', scope: { kind: 'devices', deviceIds: [first.deviceId] } });
    await outcome(id, first.deviceId, 'sent');
    api.setAgentOnline(first.meshNodeId, false);
    await tick(2_500);
    expect((await targetOf(id, first.deviceId))?.status).toBe('sent');
    api.setAgentOnline(first.meshNodeId, true);
    await outcome(id, first.deviceId, 'succeeded');
  });

  test('wake on a device without network information fails per device', async () => {
    api.setAgentOnline(first.meshNodeId, false);
    try {
      const id = await started({ type: 'wake', scope: { kind: 'devices', deviceIds: [first.deviceId] } });
      await outcome(id, first.deviceId, 'failed');
      expect((await targetOf(id, first.deviceId))?.reason).toBe('wake_unsupported');
    } finally {
      api.setAgentOnline(first.meshNodeId, true);
    }
  });

  test('the same Idempotency-Key sends once', async () => {
    const body = { type: 'shutdown', scope: { kind: 'devices', deviceIds: [first.deviceId] } };
    const key = newKey();
    const from = spy.requests.length;
    const [a, b] = [await create(orgAdmin, body, key), await create(orgAdmin, body, key)];
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(b.json.id).toBe(a.json.id);
    await outcome(a.json.id, first.deviceId, 'sent');
    await tick(2_000);
    expect(powerRequests(first.meshNodeId, from)).toHaveLength(1);
    await finish(a.json.id);
  });

  test("a teacher and another building's IT support are denied", async () => {
    const [other] = await api.db.db.insert(sites).values({ organizationId: api.orgId, name: 'Bino B' }).returning();
    if (!other) throw new Error('seed site');
    await seedUser(api.db.db, api.orgId, 'farit', [{ role: 'it_support', siteId: other.id }]);
    const from = spy.requests.length;
    const scopes: Scope[] = [{ kind: 'organization' }, { kind: 'rooms', roomIds: [first.roomId] }];
    for (const cookie of [await api.login('teacher1'), await api.login('farit')]) {
      for (const scope of scopes) {
        const res = await create(cookie, { type: 'shutdown', scope, confirmDeviceCount: 2 });
        expect([res.status, res.json.error?.code]).toEqual([403, 'scope_denied']);
      }
    }
    await tick(2_000);
    expect(spy.requests.slice(from).filter((r) => r.action === 'poweraction')).toEqual([]);
  });
});
