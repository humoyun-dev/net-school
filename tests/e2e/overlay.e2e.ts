import { tick } from '@netschool/test-support';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { seedRoom } from '../../apps/api/test/support/seed.ts';
import { HubClient } from '../../apps/companion/src/core/hub-client.ts';
import { type ApiInstance, newKey, startApi } from '../contracts/harness/api.ts';
import { type MeshCentralInstance, startMeshCentral } from '../contracts/harness/meshcentral.ts';
import { waitFor } from '../contracts/harness/viewer.ts';
import { enrollStudent, type Student } from './support/student.ts';

// §15.1: server o'chsa overlay cheksiz qolmaydi; qurilma reboot yoki reconnectdan keyin eskirgan lock qaytmaydi.
let mc: MeshCentralInstance;
let api: ApiInstance;
let admin: string;
const students: Student[] = [];
let seq = 0;

beforeAll(async () => {
  mc = await startMeshCentral();
  api = await startApi(mc);
  admin = await api.login('admin1');
});
afterEach(async () => {
  for (const pc of students.splice(0)) await pc.close();
});
afterAll(async () => {
  await api?.close();
  await mc?.stop();
});

async function classroom() {
  const n = ++seq;
  const roomId = await seedRoom(api.db.db, api.orgId, api.siteId, `room-${n}`);
  const pc = await enrollStudent(api, { roomId, name: `pc-${n}` });
  students.push(pc);
  await pc.start();
  const started = await api.request('POST', `/api/v1/rooms/${roomId}/lessons`, {
    cookie: admin,
    body: {},
    key: newKey(),
  });
  expect(started.status).toBe(201);
  const lessonId: string = started.json.id;
  await waitFor(() => pc.last().lessonId === lessonId, 20_000, 'student joined the lesson');
  await waitFor(
    async () => {
      const res = await api.request('GET', `/api/v1/rooms/${roomId}/devices`, { cookie: admin });
      return res.json.devices[0]?.capabilities?.capabilities['classroom.overlay'] !== undefined;
    },
    20_000,
    'capabilities reported',
  );
  const command = async (type: 'overlay.lock' | 'overlay.unlock') => {
    const res = await api.request('POST', `/api/v1/lessons/${lessonId}/commands`, {
      cookie: admin,
      body: { type, payload: {} },
      key: newKey(),
    });
    expect(res.status, JSON.stringify(res.json)).toBe(202);
  };
  const lock = async () => {
    await command('overlay.lock');
    await waitFor(() => pc.last().overlay.locked, 20_000, 'overlay locked');
  };
  return { pc, lessonId, command, lock };
}

const locked = (pc: Student) => pc.last().overlay.locked;
const everLocked = (pc: Student, from = 0) => pc.statuses.slice(from).some((s) => s.overlay.locked);
const onlineAndUnlocked = (pc: Student) =>
  waitFor(() => pc.last().hub === 'online' && !locked(pc), 20_000, 'online and unlocked');

// Agent ishlab turganda hub o'chadi; `body`dan keyin agent to'xtatilib hub qaytariladi.
async function withHubDown(pc: Student, body: () => Promise<void>) {
  const closed = api.halt();
  try {
    await waitFor(() => pc.last().hub === 'offline', 20_000, 'hub offline');
    await body();
  } finally {
    await pc.stop();
    await closed;
    await api.relaunch();
  }
}

async function expectLeaseEnds(pc: Student) {
  expect(locked(pc)).toBe(true);
  pc.clock.advance(100_000);
  await tick(200);
  expect(locked(pc)).toBe(true);
  pc.clock.advance(20_001);
  await waitFor(() => !locked(pc), 5_000, 'overlay released after the lease');
  expect(pc.last().hub).toBe('offline');
}

describe('overlay acceptance', () => {
  test('with the hub down the overlay falls when the 120 s lease ends', async () => {
    const { pc, lock } = await classroom();
    await lock();
    await withHubDown(pc, () => expectLeaseEnds(pc));
  });

  test('moving the wall clock back does not extend the lease', async () => {
    const { pc, lock } = await classroom();
    await lock();
    await withHubDown(pc, async () => {
      pc.clock.setWall(-86_400_000);
      await expectLeaseEnds(pc);
    });
  });

  test('after a reboot with the hub down the lock does not come back', async () => {
    const { pc, lock } = await classroom();
    await lock();
    await pc.stop();
    pc.reboot();
    await api.halt();
    try {
      await pc.start();
      expect(pc.statuses[0]?.overlay.locked).toBe(false);
      await tick(1_000);
      expect(everLocked(pc)).toBe(false);
    } finally {
      await pc.stop();
      await api.relaunch();
    }
  });

  test('an unlock issued while the device was off wins over the cached lock', async () => {
    const { pc, command, lock } = await classroom();
    await lock();
    await pc.stop();
    await command('overlay.unlock');
    await pc.start();
    await onlineAndUnlocked(pc);
    const from = pc.statuses.length;
    await tick(3_000);
    expect(locked(pc)).toBe(false);
    expect(everLocked(pc, from)).toBe(false);
  });

  test('a lock issued and cancelled while the device was off is never shown', async () => {
    const { pc, command } = await classroom();
    await pc.stop();
    await command('overlay.lock');
    await command('overlay.unlock');
    await pc.start();
    await onlineAndUnlocked(pc);
    await tick(3_000);
    expect(everLocked(pc)).toBe(false);
    expect(pc.overlayChanges.filter((v) => v.locked)).toEqual([]);
  });

  // Tarmoqda heartbeat javobi buyruqlar javobidan kech kelishi mumkin.
  test('a cancelled lock is never shown even when commands arrive before the first heartbeat', async () => {
    const { pc, command } = await classroom();
    await pc.stop();
    await command('overlay.lock');
    await command('overlay.unlock');
    const original = HubClient.prototype.json;
    const slow = vi.spyOn(HubClient.prototype, 'json').mockImplementation(async function (
      this: HubClient,
      ...args: Parameters<typeof original>
    ) {
      if (args[1] === '/api/v1/device/heartbeat') await tick(1_000);
      return original.apply(this, args) as Promise<never>;
    });
    try {
      await pc.start();
      await onlineAndUnlocked(pc);
      expect(pc.overlayChanges.filter((v) => v.locked)).toEqual([]);
    } finally {
      slow.mockRestore();
    }
  });

  test('a lesson ended while the device was off leaves nothing locked', async () => {
    const { pc, lessonId, lock } = await classroom();
    await lock();
    await pc.stop();
    const ended = await api.request('POST', `/api/v1/lessons/${lessonId}/end`, {
      cookie: admin,
      body: {},
      key: newKey(),
    });
    expect(ended.status).toBe(200);
    await pc.start();
    await waitFor(
      () => pc.last().hub === 'online' && !locked(pc) && pc.last().lessonId === null,
      20_000,
      'online, unlocked, no lesson',
    );
  });

  test('a lock the hub still holds is re-applied after reboot', async () => {
    const { pc, lock } = await classroom();
    await lock();
    await pc.stop();
    pc.reboot();
    await pc.start();
    await waitFor(() => locked(pc), 20_000, 'lock re-applied');
  });
});
