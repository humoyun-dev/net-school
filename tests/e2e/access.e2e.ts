import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import WebSocket from 'ws';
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
const cookies = { owner: '', admin: '', near: '', far: '', farboss: '', farit: '', alien: '' };
// Qurbon: B xona, uning qurilmasi, darsi, buyrug'i, control sessiyasi, yordam so'rovi va rejalangan quvvat amali.
const victim = { room: '', device: '', lesson: '', command: '', session: '', fencing: '', help: '', power: '' };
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

  // Boshqa binoning admin rollari: rol bor, ko'lam begona.
  await seedUser(db, orgId, 'farboss', [{ role: 'school_admin', siteId: farSite.id }]);
  await seedUser(db, orgId, 'farit', [{ role: 'it_support', siteId: farSite.id }]);

  const [other] = await db.insert(organizations).values({ name: 'Maktab 2' }).returning();
  if (!other) throw new Error('seed org');
  const [otherSite] = await db.insert(sites).values({ organizationId: other.id, name: 'Bino X' }).returning();
  if (!otherSite) throw new Error('seed site');
  await seedUser(db, other.id, 'alien', [{ role: 'school_admin', siteId: otherSite.id }]);

  for (const name of Object.keys(cookies) as (keyof typeof cookies)[]) {
    cookies[name] = await api.login(name === 'admin' ? 'admin1' : name);
  }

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
  victim.power = (
    await post(
      '/api/v1/power-actions',
      cookies.admin,
      {
        type: 'shutdown',
        scope: { kind: 'devices', deviceIds: [victim.device] },
        runAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
      202,
    )
  ).id;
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
  const { room, lesson, command, session, device, help, power } = victim;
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
    ['GET', `/api/v1/power-actions/${power}`],
    ['POST', `/api/v1/power-actions/${power}/cancel`],
    ['PUT', `/api/v1/devices/${device}/room`, { roomId: null }],
    ['PUT', `/api/v1/devices/${device}/mesh-binding`, { meshNodeId: student.meshNodeId }],
    ['DELETE', `/api/v1/devices/${device}/mesh-binding`],
    ['DELETE', `/api/v1/devices/${device}`],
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

// O'qituvchi miniaturalarining WS oqimi (xona ekranlari): upgrade natijasi.
function screenStream(cookie: string): Promise<'open' | number> {
  const { port, host } = new URL(api.baseUrl);
  const options: WebSocket.ClientOptions & { servername: string } = {
    ca: api.ca,
    servername: 'localhost',
    origin: api.baseUrl,
    headers: { cookie, host },
  };
  const ws = new WebSocket(`wss://127.0.0.1:${port}/api/v1/lessons/${victim.lesson}/thumbnails/stream`, options);
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      ws.terminate();
      resolve('open');
    });
    ws.once('unexpected-response', (_req, res) => {
      ws.terminate();
      resolve(res.statusCode ?? 0);
    });
    ws.on('error', reject);
  });
}

describe('access across rooms, sites and organizations', () => {
  test('the owner reaches the same paths (positive control)', async () => {
    // Quvvat amali o'qituvchiniki emas: uni bino admini o'qiydi.
    const reads = attempts().filter(([method, path]) => method === 'GET' && !path.includes('/power-actions/'));
    expect((await api.request('GET', `/api/v1/power-actions/${victim.power}`, { cookie: cookies.admin })).status).toBe(
      200,
    );
    expect(await screenStream(cookies.owner)).toBe('open');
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
    ['farboss', 'a school admin of another site'],
    ['farit', 'the IT support of another site'],
    ['alien', 'a school admin of another organization'],
  ] as const)('%s: %s is denied everywhere', async (who, _label) => {
    const list = attempts();
    expect(await outcomes(cookies[who], list)).toEqual(denied(list));
    expect(await screenStream(cookies[who])).toBe(403);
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
    expect((await get(`/api/v1/rooms/${victim.room}/devices`)).devices.map((d: { id: string }) => d.id)).toEqual([
      victim.device,
    ]);
    const action = await api.request('GET', `/api/v1/power-actions/${victim.power}`, { cookie: cookies.admin });
    expect(action.json.status).toBe('scheduled');
    expect(student.last().overlay.locked).toBe(false);
    expect(student.statuses.some((s) => s.overlay.locked)).toBe(false);
  });
});
