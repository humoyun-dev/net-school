import { afterAll, beforeAll, expect, test } from 'vitest';
import { seedRoom } from '../../apps/api/test/support/seed.ts';
import { type ApiInstance, startApi } from '../contracts/harness/api.ts';
import { type MeshCentralInstance, startMeshCentral } from '../contracts/harness/meshcentral.ts';
import { waitFor } from '../contracts/harness/viewer.ts';
import { enrollStudent, type Student } from './support/student.ts';

let mc: MeshCentralInstance;
let api: ApiInstance;
let student: Student | undefined;

beforeAll(async () => {
  mc = await startMeshCentral();
  api = await startApi(mc);
});
afterAll(async () => {
  await student?.close();
  await api?.close();
  await mc?.stop();
});

test('a real enrollment, bind and companion reach the hub', async () => {
  const roomId = await seedRoom(api.db.db, api.orgId, api.siteId, 'smoke');
  const pc = await enrollStudent(api, { roomId, name: 'pc-smoke' });
  student = pc;
  await pc.start();
  const admin = await api.login('admin1');
  await waitFor(
    async () => {
      const res = await api.request('GET', `/api/v1/rooms/${roomId}/devices`, { cookie: admin });
      const d = res.json.devices.find((x: { id: string }) => x.id === pc.deviceId);
      return d?.capabilities?.capabilities['classroom.overlay'] !== undefined;
    },
    20_000,
    'capabilities reported',
  );
  const nodes = await api.request('GET', `/api/v1/sites/${api.siteId}/mesh-nodes`, { cookie: admin });
  expect(nodes.json.nodes).toContainEqual(
    expect.objectContaining({ meshNodeId: pc.meshNodeId, boundDeviceId: pc.deviceId }),
  );
});
