import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { organizations, sites } from '../../apps/api/src/db/schema.ts';
import { seedRoom, seedUser } from '../../apps/api/test/support/seed.ts';
import { type ApiInstance, newKey, startApi } from '../contracts/harness/api.ts';
import { type MeshCentralInstance, startMeshCentral } from '../contracts/harness/meshcentral.ts';
import { waitFor } from '../contracts/harness/viewer.ts';
import { enrollStudent, type Student } from './support/student.ts';

// §15.1: boshqa xona / maktab qurilmasiga kirish rad etiladi.
let mc: MeshCentralInstance;
let api: ApiInstance;
let student: Student;
const cookies: Record<'owner' | 'near' | 'far' | 'alien', string> = { owner: '', near: '', far: '', alien: '' };
// Qurbon: B xona, uning qurilmasi, darsi, buyrug'i, control sessiyasi va yordam so'rovi.
const victim = { room: '', device: '', lesson: '', command: '', session: '', fencing: '', help: '' };
let ownRoom = ''; // `near` o'qituvchisining xonasi

async function post(path: string, cookie: string, body: unknown, status: number) {
  const res = await api.request('POST', path, { cookie, body, key: newKey() });
  expect(res.status, `${path}: ${JSON.stringify(res.json)}`).toBe(status);
  return res.json;
}

beforeAll(async () => {
  mc = await startMeshCentral();
  api = await startApi(mc);
  const { db } = api.db;
  const { orgId, siteId } = api;

  victim.room = await seedRoom(db, orgId, siteId, 'B');
  ownRoom = await seedRoom(db, orgId, siteId, 'A');
  await seedUser(db, orgId, 'owner', [{ role: 'teacher', siteId }], { roomIds: [victim.room] });
  await seedUser(db, orgId, 'near', [{ role: 'teacher', siteId }], { roomIds: [ownRoom] });

  const [farSite] = await db.insert(sites).values({ organizationId: orgId, name: 'Bino B' }).returning();
  if (!farSite) throw new Error('seed site');
  const farRoom = await seedRoom(db, orgId, farSite.id, 'C');
  await seedUser(db, orgId, 'far', [{ role: 'teacher', siteId: farSite.id }], { roomIds: [farRoom] });

  const [other] = await db.insert(organizations).values({ name: 'Maktab 2' }).returning();
  if (!other) throw new Error('seed org');
  const [otherSite] = await db.insert(sites).values({ organizationId: other.id, name: 'Bino X' }).returning();
  if (!otherSite) throw new Error('seed site');
  await seedUser(db, other.id, 'alien', [{ role: 'school_admin', siteId: otherSite.id }]);

  for (const name of Object.keys(cookies) as (keyof typeof cookies)[]) cookies[name] = await api.login(name);

  student = await enrollStudent(api, { roomId: victim.room, name: 'pc-victim' });
  victim.device = student.deviceId;
  await student.start();
  victim.lesson = (await post(`/api/v1/rooms/${victim.room}/lessons`, cookies.owner, {}, 201)).id;
  await waitFor(() => student.last().lessonId === victim.lesson, 20_000, 'student joined the lesson');
  await waitFor(
    async () => {
      const res = await api.request('GET', `/api/v1/rooms/${victim.room}/devices`, { cookie: cookies.owner });
      return res.json.devices[0]?.capabilities?.capabilities['classroom.message'] !== undefined;
    },
    20_000,
    'capabilities reported',
  );
  victim.command = (
    await post(
      `/api/v1/lessons/${victim.lesson}/commands`,
      cookies.owner,
      { type: 'message.show', payload: { text: 'Salom' } },
      202,
    )
  ).id;
  const session = await post(
    `/api/v1/lessons/${victim.lesson}/remote-sessions`,
    cookies.owner,
    { deviceId: victim.device, mode: 'control' },
    201,
  );
  victim.session = session.id;
  victim.fencing = session.lease.fencing;
  await student.agent.raiseHelp();
  victim.help = student.last().help?.id ?? '';
  expect(victim.help).not.toBe('');
});

afterAll(async () => {
  await student?.close();
  await api?.close();
  await mc?.stop();
});

const renew = () =>
  post(`/api/v1/remote-sessions/${victim.session}/renew`, cookies.owner, { fencing: victim.fencing }, 200);

function attempts(): [method: string, path: string, body?: unknown][] {
  const { room, lesson, command, session, device, help } = victim;
  return [
    ['GET', `/api/v1/rooms/${room}/devices`],
    ['GET', `/api/v1/rooms/${room}/lessons/active`],
    ['POST', `/api/v1/rooms/${room}/lessons`, {}],
    ['GET', `/api/v1/lessons/${lesson}`],
    ['POST', `/api/v1/lessons/${lesson}/end`, {}],
    ['POST', `/api/v1/lessons/${lesson}/commands`, { type: 'overlay.lock', payload: {} }],
    ['GET', `/api/v1/commands/${command}`],
    ['POST', `/api/v1/lessons/${lesson}/remote-sessions`, { deviceId: device, mode: 'view' }],
    ['GET', `/api/v1/remote-sessions/${session}`],
    ['POST', `/api/v1/remote-sessions/${session}/ticket`],
    ['POST', `/api/v1/remote-sessions/${session}/renew`, {}],
    ['DELETE', `/api/v1/remote-sessions/${session}`],
    ['GET', `/api/v1/lessons/${lesson}/devices/${device}/thumbnail`],
    ['GET', `/api/v1/events?roomId=${room}`],
    ['DELETE', `/api/v1/help-requests/${help}`],
    ['POST', '/api/v1/power-actions', { type: 'shutdown', scope: { kind: 'devices', deviceIds: [device] } }],
  ];
}

async function outcomes(cookie: string, list: ReturnType<typeof attempts>) {
  const seen: string[] = [];
  for (const [method, path, body] of list) {
    const res = await api.request(method, path, { cookie, body, key: newKey() });
    seen.push(`${method} ${path} → ${res.status} ${res.json?.error?.code ?? ''}`);
  }
  return seen;
}
const denied = (list: ReturnType<typeof attempts>) => list.map(([m, p]) => `${m} ${p} → 403 scope_denied`);

describe('access across rooms, sites and organizations', () => {
  test('the owner reaches the same paths (positive control)', async () => {
    const reads = attempts().filter(([method]) => method === 'GET');
    for (const [method, path] of reads) {
      const res = await api.request(method, path, { cookie: cookies.owner });
      // Miniatura hali yuborilmagan: ruxsat bor, kadr yo'q.
      expect(res.status, path).toBe(path.endsWith('/thumbnail') ? 404 : 200);
    }
    await post(`/api/v1/remote-sessions/${victim.session}/ticket`, cookies.owner, undefined, 200);
    await renew();
  });

  test.each([
    ['near', 'a teacher of another room in the same site'],
    ['far', 'a teacher of another site'],
    ['alien', 'a school admin of another organization'],
  ] as const)('%s: %s is denied everywhere', async (who, _label) => {
    const list = attempts();
    expect(await outcomes(cookies[who], list)).toEqual(denied(list));
  });

  test('an own lesson cannot reach a foreign device', async () => {
    const own = (await post(`/api/v1/rooms/${ownRoom}/lessons`, cookies.near, {}, 201)).id;
    const list: ReturnType<typeof attempts> = [
      ['POST', `/api/v1/lessons/${own}/remote-sessions`, { deviceId: victim.device, mode: 'view' }],
      ['GET', `/api/v1/lessons/${own}/devices/${victim.device}/thumbnail`],
    ];
    expect(await outcomes(cookies.near, list)).toEqual(denied(list));
  });

  test('the victim room is untouched', async () => {
    await renew();
    const get = async (path: string) => (await api.request('GET', path, { cookie: cookies.owner })).json;
    expect((await get(`/api/v1/lessons/${victim.lesson}`)).status).toBe('active');
    expect((await get(`/api/v1/remote-sessions/${victim.session}`)).status).toBe('active');
    expect((await get(`/api/v1/events?roomId=${victim.room}`)).snapshot.helpRequests).toHaveLength(1);
    expect(student.last().overlay.locked).toBe(false);
    expect(student.statuses.some((s) => s.overlay.locked)).toBe(false);
  });
});
