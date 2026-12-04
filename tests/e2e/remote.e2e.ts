import { tick } from '@netschool/test-support';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import WebSocket from 'ws';
import { remoteSessions } from '../../apps/api/src/db/schema.ts';
import { seedUser } from '../../apps/api/test/support/seed.ts';
import { type ApiInstance, newKey, type SeededLesson, startApi } from '../contracts/harness/api.ts';
import { type MeshCentralInstance, startMeshCentral } from '../contracts/harness/meshcentral.ts';
import { closeBy, waitFor } from '../contracts/harness/viewer.ts';
import { type MeshSpy, spyOnMesh } from './support/mesh-spy.ts';
import { openRelay, type Relay } from './support/relay.ts';

// §15.1: view-only'da klaviatura ishlamaydi; bitta qurilmada ikki control lease yo'q; dars tugashi faol controlni
// muddatda uzadi. Haqiqiy MeshCentral va gateway; relay'ning agent tomonini test bajaradi.

// Sessiya uzilishi chegarasi (reja, Global Constraints).
const REVOKE_BUDGET_MS = 2_000;
// Agent tomonida kiritish hisoblanadigan desktop buyruqlari: klaviatura, sichqoncha va boshqalar.
const INPUT_COMMANDS = [1, 2, 10, 12, 85, 87];
const desktopFrame = (cmd: number) => Buffer.from([0, cmd, 0, 6, 0, 65]);
const KEY_FRAME = desktopFrame(1);
const KEY_HEX = '000100060041';
// Ruxsat etilgan kadr (ekranni yangilash): undan oldin yuborilganlar yetib kelgan bo'lishi kerak edi.
const MARKER = Buffer.from([0, 6, 0, 4]);
const MARKER_HEX = '00060004';

let mc: MeshCentralInstance;
let api: ApiInstance;
let spy: MeshSpy;
const relays: Relay[] = [];

beforeAll(async () => {
  spy = spyOnMesh();
  mc = await startMeshCentral();
  api = await startApi(mc);
});
afterEach(() => {
  for (const relay of relays.splice(0)) relay.close();
});
afterAll(async () => {
  await api?.close();
  await mc?.stop();
  spy?.restore();
});

const openSession = (cookie: string, lesson: SeededLesson, mode: 'view' | 'control') =>
  api.request('POST', `/api/v1/lessons/${lesson.lessonId}/remote-sessions`, {
    cookie,
    body: { deviceId: lesson.deviceId, mode },
    key: newKey(),
  });

async function liveRelay(mode: 'view' | 'control') {
  const lesson = await api.seedLessonWithBoundDevice();
  const teacher = await api.login('teacher1');
  const opened = await openSession(teacher, lesson, mode);
  expect(opened.status).toBe(201);
  const sessionId: string = opened.json.id;
  const relay = await openRelay({ api, mc, spy, cookie: teacher, sessionId, meshNodeId: lesson.meshNodeId });
  relays.push(relay);
  return { lesson, teacher, sessionId, relay };
}

const sessionRows = () => api.db.db.select().from(remoteSessions);

describe('remote control acceptance', () => {
  test('view-only: no input command reaches the agent', async () => {
    const { relay } = await liveRelay('view');
    relay.send(KEY_FRAME); // protokol tanlanishidan oldin
    relay.send('2');
    for (const cmd of INPUT_COMMANDS) relay.send(desktopFrame(cmd));
    relay.send(MARKER);
    await waitFor(() => relay.agentFrames.includes(MARKER_HEX), 8_000, 'marker at the agent');
    expect(relay.agentFrames.filter((f) => f !== 'c')).toEqual(['2', MARKER_HEX]);
    expect(relay.viewer.readyState).toBe(WebSocket.OPEN);
  });

  test('control: the same keyboard frame does reach the agent', async () => {
    const { relay } = await liveRelay('control');
    relay.send('2');
    relay.send(KEY_FRAME);
    relay.send(MARKER);
    await waitFor(() => relay.agentFrames.includes(MARKER_HEX), 8_000, 'marker at the agent');
    expect(relay.agentFrames).toContain(KEY_HEX);
  });

  test('two simultaneous control requests: exactly one wins', async () => {
    const lesson = await api.seedLessonWithBoundDevice();
    const cookies = [await api.login('teacher1'), await api.login('admin1')];
    const before = new Set(await api.principalSessionIds());
    const results = await Promise.all(cookies.map((cookie) => openSession(cookie, lesson, 'control')));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = results.findIndex((r) => r.status === 201);
    const loser = 1 - winner;
    expect(results[loser]?.json.error.code).toBe('control_busy');
    const winnerId: string = results[winner]?.json.id;
    const rows = (await sessionRows()).filter((r) => r.lessonId === lesson.lessonId);
    expect(rows.map((r) => r.id)).toEqual([winnerId]);
    expect((await api.principalSessionIds()).filter((id) => !before.has(id))).toEqual([winnerId]);

    const closed = await api.request('DELETE', `/api/v1/remote-sessions/${winnerId}`, { cookie: cookies[winner] });
    expect(closed.status).toBe(204);
    expect((await openSession(cookies[loser] as string, lesson, 'control')).status).toBe(201);
  });

  test('another teacher of the same room cannot take control', async () => {
    const lesson = await api.seedLessonWithBoundDevice();
    await seedUser(api.db.db, api.orgId, 'teacher2', [{ role: 'teacher', siteId: api.siteId }], {
      roomIds: [lesson.roomId],
    });
    const res = await openSession(await api.login('teacher2'), lesson, 'control');
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('scope_denied');
  });

  test('ending the lesson cuts the live relay within two seconds', async () => {
    const { lesson, teacher, relay } = await liveRelay('control');
    relay.send('2');
    relay.send(MARKER);
    await waitFor(() => relay.agentFrames.includes(MARKER_HEX), 8_000, 'marker at the agent');

    let deadline = Number.POSITIVE_INFINITY;
    const closed = Promise.all([closeBy(relay.viewer, () => deadline), closeBy(relay.agent, () => deadline)]);
    const ended = await api.request('POST', `/api/v1/lessons/${lesson.lessonId}/end`, {
      cookie: teacher,
      body: {},
      key: newKey(),
    });
    deadline = Date.now() + REVOKE_BUDGET_MS;
    expect(ended.status).toBe(200);
    const [viewer, agent] = await closed;
    expect(viewer, 'viewer side stayed open').toBeDefined();
    expect(agent, 'agent side stayed open').toBeDefined();

    const delivered = relay.agentFrames.length;
    relay.send(KEY_FRAME);
    await tick(300);
    expect(relay.agentFrames).toHaveLength(delivered);
  });

  // Oxirgi test: hub'ni qayta ishga tushiradi.
  test('a hub restart cuts the live relay', async () => {
    const { sessionId, relay } = await liveRelay('control');
    let deadline = Number.POSITIVE_INFINITY;
    const closed = Promise.all([closeBy(relay.viewer, () => deadline), closeBy(relay.agent, () => deadline)]);
    await api.restart();
    deadline = Date.now() + REVOKE_BUDGET_MS;
    const [viewer, agent] = await closed;
    expect(viewer, 'viewer side stayed open').toBeDefined();
    expect(agent, 'agent side stayed open').toBeDefined();
    expect((await sessionRows()).find((r) => r.id === sessionId)).toMatchObject({
      status: 'closed',
      closeReason: 'restart',
    });
  });
});
