import { randomUUID } from 'node:crypto';
import { appBlockSuspensionSchema, helperLockStateSchema, helperPolicySchema } from '@netschool/contracts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents } from '../src/db/schema.ts';
import { MaintenanceWorker } from '../src/modules/workers/maintenance.worker.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, helperRequest, makeDeviceKey, seedDevice } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

const SUSPENSIONS = '/api/v1/policies/app-block-suspensions';
const LOCK_STATE = '/api/v1/device/helper/lock-state';
const HELPER_POLICY = '/api/v1/device/helper/policy';
const MINUTE = 60_000;

interface Pc {
  id: string;
  helper: DeviceKey;
}

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let otherSiteId: string;
let roomId: string;
let otherRoomId: string;
let admin: string;
let it: string;
let teacher: string;
let a: Pc;

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  now += 61_000;
  await app.db.reset();
  ({ orgId, siteId, otherSiteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  otherRoomId = await seedRoom(app.db.db, orgId, siteId, '102');
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'it1', [{ role: 'it_support', siteId }]);
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  admin = await loginAs(app, 'admin1');
  it = await loginAs(app, 'it1');
  teacher = await loginAs(app, 'teacher1');
  a = await pc(siteId, roomId);
});
afterAll(async () => {
  await app?.close();
});

async function pc(site: string, room: string): Promise<Pc> {
  const helper = makeDeviceKey();
  const id = await seedDevice(app.db.db, orgId, site, makeDeviceKey().publicKey, { roomId: room, helperKey: helper });
  return { id, helper };
}

const asHelper = (device: Pc, path: string) => {
  now += 1;
  return helperRequest(app, device.helper, device.id, 'GET', path, undefined, now);
};
const lockOf = async (device: Pc) => (await asHelper(device, LOCK_STATE)).json.appBlockSuspension;
const policyOf = async (device: Pc) => (await asHelper(device, HELPER_POLICY)).json;
const rooms = (...ids: string[]) => ({ kind: 'rooms', roomIds: ids });
const devicesOf = (...list: Pc[]) => ({ kind: 'devices', deviceIds: list.map((d) => d.id) });
const suspend = (body: unknown, cookie = admin, key: string = randomUUID()) =>
  app.request('POST', SUSPENSIONS, { body, cookie, headers: { 'idempotency-key': key } });
const cancel = (id: string, cookie = admin) => app.request('POST', `${SUSPENSIONS}/${id}/cancel`, { cookie });
const auditOf = async (action: string) =>
  (await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action))).length;
const worker = () => app.get<MaintenanceWorker>(MaintenanceWorker);

describe('app block suspensions', () => {
  test('IT admin suspends app blocking for a room', async () => {
    const before = await policyOf(a);
    expect(before.appBlockSuspension).toBeNull();
    expect(await lockOf(a)).toBeNull();

    const key = randomUUID();
    const res = await suspend({ scope: rooms(roomId), minutes: 60 }, it, key);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(appBlockSuspensionSchema.safeParse(res.json).success).toBe(true);
    expect(res.json).toMatchObject({ siteId, deviceCount: 1, cancelledAt: null });

    const lock = await asHelper(a, LOCK_STATE);
    expect(helperLockStateSchema.safeParse(lock.json).success).toBe(true);
    expect(lock.json.appBlockSuspension).toBe(res.json.id);
    const after = await policyOf(a);
    expect(helperPolicySchema.safeParse(after).success).toBe(true);
    expect(after.appBlockSuspension).toEqual({ id: res.json.id, remainingSeconds: 3600 });
    // Baza hujjati va hash istisno tufayli o'zgarmaydi.
    expect(after.baseline).toEqual(before.baseline);
    expect(await auditOf('policy.app_block_suspended')).toBe(1);

    // Takroriy kalit yangi istisno yaratmaydi.
    const again = await suspend({ scope: rooms(roomId), minutes: 60 }, it, key);
    expect(again.json.id).toBe(res.json.id);
    expect(await auditOf('policy.app_block_suspended')).toBe(1);

    const list = await app.request('GET', `${SUSPENSIONS}?siteId=${siteId}`, { cookie: it });
    expect(list.status).toBe(200);
    expect(list.json.suspensions.map((s: { id: string }) => s.id)).toEqual([res.json.id]);
  });

  test('teacher cannot suspend', async () => {
    const res = await suspend({ scope: rooms(roomId), minutes: 30 }, teacher);
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('scope_denied');
    expect(await lockOf(a)).toBeNull();
  });

  test('minutes above 720 and organization scope are rejected', async () => {
    for (const body of [
      { scope: rooms(roomId), minutes: 721 },
      { scope: rooms(roomId), minutes: 0 },
      { scope: { kind: 'organization' }, minutes: 30 },
      { scope: { kind: 'sites', siteIds: [siteId] }, minutes: 30 },
    ]) {
      const res = await suspend(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json.error.code).toBe('validation_failed');
    }
    expect((await suspend({ scope: rooms(roomId), minutes: 720 })).status).toBe(201);
  });

  test('rooms from two sites are rejected', async () => {
    const foreignRoom = await seedRoom(app.db.db, orgId, otherSiteId, '201');
    const res = await suspend({ scope: rooms(roomId, foreignRoom), minutes: 30 });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('validation_failed');
    expect(await lockOf(a)).toBeNull();
  });

  test('empty scope is a conflict and several devices need confirmation', async () => {
    const empty = await suspend({ scope: rooms(otherRoomId), minutes: 30 });
    expect(empty.status).toBe(409);
    expect(empty.json.error.code).toBe('conflict');

    const b = await pc(siteId, roomId);
    const unconfirmed = await suspend({ scope: rooms(roomId), minutes: 30 });
    expect(unconfirmed.status).toBe(409);
    expect(unconfirmed.json.error.code).toBe('confirmation_required');
    const wrong = await suspend({ scope: rooms(roomId), minutes: 30, confirmDeviceCount: 3 });
    expect(wrong.json.error.code).toBe('confirmation_required');
    expect(await lockOf(a)).toBeNull();

    const ok = await suspend({ scope: rooms(roomId), minutes: 30, confirmDeviceCount: 2 });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json.deviceCount).toBe(2);
    expect(await lockOf(a)).toBe(ok.json.id);
    expect(await lockOf(b)).toBe(ok.json.id);
  });

  test('a device outside the scope is not suspended', async () => {
    const b = await pc(siteId, otherRoomId);
    const res = await suspend({ scope: devicesOf(a), minutes: 30 });
    expect(res.status).toBe(201);
    expect(await lockOf(a)).toBe(res.json.id);
    expect(await lockOf(b)).toBeNull();
    expect((await policyOf(b)).appBlockSuspension).toBeNull();
  });

  test('suspension ends by time', async () => {
    const res = await suspend({ scope: rooms(roomId), minutes: 60 });
    expect(await lockOf(a)).toBe(res.json.id);
    now += 61 * MINUTE;
    expect(await lockOf(a)).toBeNull();
    expect((await policyOf(a)).appBlockSuspension).toBeNull();
  });

  test('cancel removes the hint immediately and is audited', async () => {
    const res = await suspend({ scope: rooms(roomId), minutes: 60 });
    expect(await lockOf(a)).toBe(res.json.id);

    const denied = await cancel(res.json.id, teacher);
    expect(denied.status).toBe(403);
    expect(await lockOf(a)).toBe(res.json.id);

    const cancelled = await cancel(res.json.id, it);
    expect(cancelled.status, JSON.stringify(cancelled.json)).toBe(200);
    expect(appBlockSuspensionSchema.safeParse(cancelled.json).success).toBe(true);
    expect(cancelled.json.cancelledAt).not.toBeNull();
    expect(await lockOf(a)).toBeNull();
    expect((await policyOf(a)).appBlockSuspension).toBeNull();
    expect(await auditOf('policy.app_block_resumed')).toBe(1);

    expect((await cancel(res.json.id)).status).toBe(409);
    expect(await auditOf('policy.app_block_resumed')).toBe(1);
    const list = await app.request('GET', `${SUSPENSIONS}?siteId=${siteId}`, { cookie: admin });
    expect(list.json.suspensions).toEqual([]);
  });

  test('with overlapping suspensions the later end wins, cancelling it falls back to the other', async () => {
    const short = (await suspend({ scope: rooms(roomId), minutes: 30 })).json;
    const long = (await suspend({ scope: devicesOf(a), minutes: 60 })).json;
    expect(await lockOf(a)).toBe(long.id);
    expect((await policyOf(a)).appBlockSuspension.remainingSeconds).toBeGreaterThan(1800);

    await cancel(long.id);
    expect(await lockOf(a)).toBe(short.id);
    const left = (await policyOf(a)).appBlockSuspension;
    expect(left.id).toBe(short.id);
    expect(left.remainingSeconds).toBeLessThanOrEqual(1800);
    expect(left.remainingSeconds).toBeGreaterThan(1790);
  });

  test('expiry is audited once', async () => {
    const res = await suspend({ scope: rooms(roomId), minutes: 10 });
    const cancelled = await suspend({ scope: rooms(roomId), minutes: 5 });
    await cancel(cancelled.json.id);
    now += 11 * MINUTE;
    await worker().tick(now);
    await worker().tick(now + 1_000);
    expect(await auditOf('policy.app_block_expired')).toBe(1);
    const [row] = await app.db.db.select().from(auditEvents).where(eq(auditEvents.action, 'policy.app_block_expired'));
    expect(row?.targetId).toBe(res.json.id);
    expect(row?.siteId).toBe(siteId);
  });

  test('policy status exposes suspendedUntil', async () => {
    const b = await pc(siteId, otherRoomId);
    const status = async (room: string, device: Pc) => {
      const r = await app.request('GET', `${'/api/v1/policies/status'}?roomId=${room}`, { cookie: admin });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      return r.json.devices.find((d: { deviceId: string }) => d.deviceId === device.id);
    };
    expect((await status(roomId, a)).suspendedUntil).toBeNull();
    const res = await suspend({ scope: devicesOf(a), minutes: 45 });
    expect((await status(roomId, a)).suspendedUntil).toBe(res.json.endsAt);
    expect(res.json.endsAt).toBe(new Date(now + 45 * MINUTE).toISOString());
    expect((await status(otherRoomId, b)).suspendedUntil).toBeNull();
  });
});
