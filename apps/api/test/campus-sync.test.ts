import { randomUUID } from 'node:crypto';
import { campusHubDetailSchema, campusSyncResultSchema } from '@netschool/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { campusAuditEvents, campusHubs, campusSites } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { type DeviceKey, makeDeviceKey, signingInput } from './support/device.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedUser } from './support/seed.ts';

let now = 1_800_000_000_000;
let app: TestApp;
let orgId: string;
let siteId: string;
let orgAdmin: string;
let siteAdmin: string;
let teacher: string;

beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  now += 61_000;
  await app.db.reset();
  ({ orgId, siteId } = await seedOrg(app.db.db));
  await seedUser(app.db.db, orgId, 'org1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'site1', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }]);
  orgAdmin = await loginAs(app, 'org1');
  siteAdmin = await loginAs(app, 'site1');
  teacher = await loginAs(app, 'teacher1');
});
afterAll(async () => {
  await app?.close();
});

const SYNC = '/api/v1/campus/sync';
const iso = (ms: number) => new Date(ms).toISOString();

async function claimedHub(key: DeviceKey, cookie = orgAdmin) {
  const pairing = await app.request('POST', '/api/v1/campus-hubs/pairings', { body: { name: 'Kampus 2' }, cookie });
  const res = await app.request('POST', '/api/v1/campus/claim', {
    origin: null,
    body: { token: pairing.json.token, publicKey: key.publicKey },
  });
  expect(res.status).toBe(201);
  return res.json.hubId as string;
}

// Soatni oldinga suradi: har imzoli so'rovga yangi (monoton) timestamp.
function tick() {
  now += 1000;
  return now;
}

// Kampus imzosi: qurilma imzosi bilan bir xil kiritma, sarlavhada hub id.
function sync(key: DeviceKey, hubId: string, body: unknown, timestamp = tick()) {
  const raw = JSON.stringify(body);
  return app.request('POST', SYNC, {
    body,
    origin: null,
    headers: {
      'x-ns-hub-id': hubId,
      'x-ns-timestamp': String(timestamp),
      'x-ns-signature': key.sign(signingInput('POST', SYNC, timestamp, raw)),
    },
  });
}

function device(site: string, room: string | null, i: number, over: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    siteId: site,
    roomId: room,
    hostname: `pc-${i}`,
    os: 'Windows 11',
    online: i % 2 === 0,
    lastSeenAt: iso(now),
    helperVersion: '1.4.0',
    policy: { applied: 5, failed: 1, unsupported: 0, pending: 0 },
    ...over,
  };
}

// Bitta binoli kampus: bitta xona, `count` ta kompyuter.
function snapshot(count = 3, site: string = randomUUID()) {
  const room = randomUUID();
  return {
    hubVersion: '0.9.0',
    takenAt: iso(now),
    sites: [{ id: site, name: 'Kampus binosi' }],
    rooms: [{ id: room, siteId: site, name: '101' }],
    devices: Array.from({ length: count }, (_, i) => device(site, i === 0 ? null : room, i)),
    activeLessons: 1,
  };
}

function auditEvent(at: string, over: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    siteId: null,
    actorUserId: randomUUID(),
    action: 'power.request',
    targetType: 'device',
    targetId: randomUUID(),
    result: 'succeeded',
    correlationId: randomUUID(),
    details: { actorName: 'Ali Valiyev' },
    at,
    ...over,
  };
}

const detail = (hubId: string, cookie = orgAdmin) => app.request('GET', `/api/v1/campus-hubs/${hubId}`, { cookie });
const auditRows = () => app.db.db.select().from(campusAuditEvents);

describe('campus sync', () => {
  test('signed sync stores the snapshot and audit and returns the cursor', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const snap = snapshot(3);
    // Tartibsiz partiya; eng kattasi mikrosekund aniqligida.
    const audit = [
      auditEvent('2026-12-09T10:00:01.000Z'),
      auditEvent('2026-12-09T10:00:03.250123Z'),
      auditEvent('2026-12-09T15:00:02+05:00'),
    ];
    const res = await sync(key, hubId, { snapshot: snap, audit });
    expect(res.status).toBe(200);
    expect(campusSyncResultSchema.parse(res.json)).toEqual({
      auditCursor: { at: '2026-12-09T10:00:03.250123Z', id: audit[1]?.id },
      actions: [],
    });

    const got = await detail(hubId);
    expect(got.status).toBe(200);
    expect(campusHubDetailSchema.parse(got.json)).toMatchObject({
      id: hubId,
      lastSyncAt: iso(now),
      snapshotAt: iso(now),
      stale: false,
      devices: { total: 3, online: 2 },
      policyFailed: 3,
    });
    expect(got.json.snapshot).toEqual(snap);

    const rows = await auditRows();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ hubId, organizationId: orgId, receivedAt: new Date(now) });
    }
    expect(await app.db.db.select().from(campusSites)).toEqual([
      { siteId: snap.sites[0]?.id, hubId, organizationId: orgId },
    ]);
  });

  test('a second sync replaces the snapshot', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const first = snapshot(3);
    expect((await sync(key, hubId, { snapshot: first, audit: [] })).status).toBe(200);
    const second = { ...snapshot(1), hubVersion: '1.0.0', activeLessons: 0 };
    const res = await sync(key, hubId, { snapshot: second, audit: [] });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ auditCursor: null, actions: [] });

    const got = await detail(hubId);
    expect(got.json.snapshot).toEqual(second);
    expect(got.json).toMatchObject({ devices: { total: 1, online: 1 }, snapshotAt: iso(now) });
    // Snapshot'dan tushib qolgan bino egasidan olinmaydi: ikkala bino ham shu hub'niki.
    const owned = await app.db.db.select().from(campusSites);
    expect(owned.map((r) => r.siteId).sort()).toEqual([first.sites[0]?.id, second.sites[0]?.id].sort());
    expect(owned.every((r) => r.hubId === hubId)).toBe(true);
  });

  test('the same audit batch twice is stored once', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const snap = snapshot();
    const audit = [auditEvent('2026-12-09T10:00:01.000Z'), auditEvent('2026-12-09T10:00:02.000Z')];
    const first = await sync(key, hubId, { snapshot: snap, audit });
    const second = await sync(key, hubId, { snapshot: snap, audit });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.json).toEqual(first.json);
    expect(await auditRows()).toHaveLength(2);
  });

  test('unsigned, stale-timestamp and replayed requests are rejected', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const snap = snapshot();
    const signedAt = tick();
    expect((await sync(key, hubId, { snapshot: snap, audit: [] }, signedAt)).status).toBe(200);

    const other = { snapshot: snapshot(5), audit: [auditEvent('2026-12-09T10:00:01.000Z')] };
    const rejected = [
      // imzosiz
      await app.request('POST', SYNC, { body: other, origin: null }),
      // boshqa kalit
      await sync(makeDeviceKey(), hubId, other),
      // noma'lum hub
      await sync(key, randomUUID(), other),
      // eski va kelajakdagi vaqt (oynadan tashqarida)
      await sync(key, hubId, other, now - 31_000),
      await sync(key, hubId, other, now + 31_000),
      // aynan o'sha so'rov qayta
      await sync(key, hubId, { snapshot: snap, audit: [] }, signedAt),
      // oynada, lekin oxirgi imzodan eski vaqt
      await sync(key, hubId, other, signedAt - 1),
    ];
    for (const res of rejected) {
      expect(res.status).toBe(401);
      expect(res.json.error.code).toBe('unauthenticated');
    }
    expect((await detail(hubId)).json.snapshot).toEqual(snap);
    expect(await auditRows()).toHaveLength(0);
  });

  test('a revoked hub cannot sync', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const revoke = await app.request('POST', `/api/v1/campus-hubs/${hubId}/revoke`, { cookie: orgAdmin });
    expect(revoke.status).toBe(200);

    const res = await sync(key, hubId, { snapshot: snapshot(), audit: [auditEvent('2026-12-09T10:00:01.000Z')] });
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe('unauthenticated');
    const [hub] = await app.db.db.select().from(campusHubs);
    expect(hub).toMatchObject({ snapshot: null, snapshotAt: null, lastSyncAt: null, lastSignedTs: null });
    expect(await app.db.db.select().from(campusSites)).toHaveLength(0);
    expect(await auditRows()).toHaveLength(0);
  });

  test('a site claimed by another hub is a conflict', async () => {
    const keyA = makeDeviceKey();
    const keyB = makeDeviceKey();
    const hubA = await claimedHub(keyA);
    const hubB = await claimedHub(keyB);
    const snapA = snapshot();
    const auditA = [auditEvent('2026-12-09T10:00:01.000Z')];
    expect((await sync(keyA, hubA, { snapshot: snapA, audit: auditA })).status).toBe(200);

    // B o'z binosi bilan birga A'ning binosini da'vo qiladi.
    const snapB = snapshot(2);
    snapB.sites.push({ id: snapA.sites[0]?.id ?? '', name: 'Begona bino' });
    const res = await sync(keyB, hubB, { snapshot: snapB, audit: [auditEvent('2026-12-09T10:00:02.000Z')] });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ code: 'conflict', reason: 'site_conflict' });

    expect((await detail(hubA)).json.snapshot).toEqual(snapA);
    expect((await detail(hubB)).json).toMatchObject({ snapshot: null, lastSyncAt: null });
    expect(await app.db.db.select().from(campusSites)).toEqual([
      { siteId: snapA.sites[0]?.id, hubId: hubA, organizationId: orgId },
    ]);
    expect((await auditRows()).map((r) => r.id)).toEqual([auditA[0]?.id]);
  });

  test('a re-paired campus takes over sites of its revoked predecessor in the same organization', async () => {
    const oldKey = makeDeviceKey();
    const oldHub = await claimedHub(oldKey);
    const snapOld = snapshot();
    expect((await sync(oldKey, oldHub, { snapshot: snapOld, audit: [] })).status).toBe(200);
    expect((await app.request('POST', `/api/v1/campus-hubs/${oldHub}/revoke`, { cookie: orgAdmin })).status).toBe(200);

    const newKey = makeDeviceKey();
    const newHub = await claimedHub(newKey);
    const snapNew = snapshot(2, snapOld.sites[0]?.id);
    const res = await sync(newKey, newHub, { snapshot: snapNew, audit: [] });
    expect(res.status).toBe(200);
    expect(await app.db.db.select().from(campusSites)).toEqual([
      { siteId: snapOld.sites[0]?.id, hubId: newHub, organizationId: orgId },
    ]);
    expect((await detail(newHub)).json.snapshot).toEqual(snapNew);
    // Bekor qilingan hub ma'lumoti joyida qoladi.
    expect((await detail(oldHub)).json.snapshot).toEqual(snapOld);
  });

  test('a revoked hub of another organization still blocks the site', async () => {
    const other = await seedOrg(app.db.db, 'Maktab 2');
    await seedUser(app.db.db, other.orgId, 'org2admin', [{ role: 'school_admin', siteId: null }]);
    const otherAdmin = await loginAs(app, 'org2admin');
    const otherKey = makeDeviceKey();
    const otherHub = await claimedHub(otherKey, otherAdmin);
    const snapOther = snapshot();
    expect((await sync(otherKey, otherHub, { snapshot: snapOther, audit: [] })).status).toBe(200);
    expect((await app.request('POST', `/api/v1/campus-hubs/${otherHub}/revoke`, { cookie: otherAdmin })).status).toBe(
      200,
    );

    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const res = await sync(key, hubId, { snapshot: snapshot(2, snapOther.sites[0]?.id), audit: [] });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ code: 'conflict', reason: 'site_conflict' });
    expect(await app.db.db.select().from(campusSites)).toEqual([
      { siteId: snapOther.sites[0]?.id, hubId: otherHub, organizationId: other.orgId },
    ]);
    expect((await detail(hubId)).json).toMatchObject({ snapshot: null, lastSyncAt: null });
  });

  test('a campus site id equal to a central site is a conflict', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const res = await sync(key, hubId, { snapshot: snapshot(2, siteId), audit: [] });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ code: 'conflict', reason: 'site_conflict' });
    expect((await detail(hubId)).json).toMatchObject({ snapshot: null, lastSyncAt: null });
    expect(await app.db.db.select().from(campusSites)).toHaveLength(0);
  });

  test('unknown fields in the snapshot are rejected', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const withThumb = snapshot();
    Object.assign(withThumb.devices[0] ?? {}, { thumbnail: 'data:image/jpeg;base64,AAAA' });
    const bodies = [
      { snapshot: withThumb, audit: [] },
      { snapshot: { ...snapshot(), sessions: [] }, audit: [] },
      { snapshot: snapshot(), audit: [{ ...auditEvent('2026-12-09T10:00:01.000Z'), screen: 'x' }] },
      { snapshot: snapshot(), audit: [], users: [] },
    ];
    for (const body of bodies) {
      const res = await sync(key, hubId, body);
      expect(res.status).toBe(400);
      expect(res.json.error.code).toBe('validation_failed');
    }
    expect((await detail(hubId)).json.snapshot).toBeNull();
  });

  test('rooms and devices must belong to the snapshot sites', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const foreignSite = snapshot();
    // Kompyuter da'vo qilinmagan (markazning) binosiga yozilmoqchi.
    Object.assign(foreignSite.devices[0] ?? {}, { siteId });
    const foreignRoom = snapshot();
    Object.assign(foreignRoom.devices[1] ?? {}, { roomId: randomUUID() });
    const roomElsewhere = snapshot();
    Object.assign(roomElsewhere.rooms[0] ?? {}, { siteId: randomUUID() });
    for (const snap of [foreignSite, foreignRoom, roomElsewhere]) {
      const res = await sync(key, hubId, { snapshot: snap, audit: [] });
      expect(res.status).toBe(400);
    }
    expect((await detail(hubId)).json.snapshot).toBeNull();
  });

  test('a snapshot of 5000 devices is accepted', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const big = snapshot(5000);
    // 64 KB umumiy chegaradan ancha katta.
    expect(JSON.stringify(big).length).toBeGreaterThan(1_000_000);
    const res = await sync(key, hubId, { snapshot: big, audit: [] });
    expect(res.status).toBe(200);
    expect((await detail(hubId)).json.devices).toEqual({ total: 5000, online: 2500 });

    const tooMany = snapshot(5001);
    expect((await sync(key, hubId, { snapshot: tooMany, audit: [] })).status).toBe(400);
  });

  test('a body over 64 KB is parsed only for a live hub with a fresh timestamp', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    const body = () => ({ snapshot: snapshot(1000), audit: [] });
    expect(JSON.stringify(body()).length).toBeGreaterThan(64 * 1024);
    // 413 — umumiy 64 KB parser: 8 MiB parser bu so'rovlarni o'qimaydi (o'qisa guard 401 berardi).
    expect((await sync(key, randomUUID(), body())).status).toBe(413);
    expect((await sync(key, hubId, body(), now - 31_000)).status).toBe(413);
    const unsigned = await app.request('POST', SYNC, { body: body(), origin: null });
    expect(unsigned.status).toBe(413);
    expect(unsigned.json.error.code).toBe('validation_failed');

    expect((await sync(key, hubId, body())).status).toBe(200);
    const revoked = await app.request('POST', `/api/v1/campus-hubs/${hubId}/revoke`, { cookie: orgAdmin });
    expect(revoked.status).toBe(200);
    expect((await sync(key, hubId, body())).status).toBe(413);
    // Kichik tana esa guard'ga yetadi.
    expect((await sync(key, hubId, { snapshot: snapshot(), audit: [] })).status).toBe(401);
  });

  test('audit is listed newest first with paging and needs org-wide admin', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    // Ikkitasi bir xil vaqtda: tartib (at, id) bo'yicha.
    const audit = [
      auditEvent('2026-12-09T10:00:01.000Z'),
      auditEvent('2026-12-09T10:00:02.000123Z'),
      auditEvent('2026-12-09T10:00:02.000123Z'),
      auditEvent('2026-12-09T10:00:03.000Z'),
      auditEvent('2026-12-09T10:00:04.000Z', { result: 'denied', details: {} }),
    ];
    expect((await sync(key, hubId, { snapshot: snapshot(), audit })).status).toBe(200);
    const expected = [...audit]
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime() || (a.id < b.id ? 1 : -1))
      .map((e) => e.id);

    const seen: string[] = [];
    let before: string | null = null;
    for (let page = 0; page < 3; page += 1) {
      const query: string = before ? `?limit=2&before=${encodeURIComponent(before)}` : '?limit=2';
      const res = await app.request('GET', `/api/v1/campus-hubs/${hubId}/audit${query}`, { cookie: orgAdmin });
      expect(res.status).toBe(200);
      seen.push(...res.json.events.map((e: { id: string }) => e.id));
      before = res.json.next ? `${res.json.next.at},${res.json.next.id}` : null;
    }
    expect(seen).toEqual(expected);
    expect(before).toBeNull();

    const all = await app.request('GET', `/api/v1/campus-hubs/${hubId}/audit`, { cookie: orgAdmin });
    expect(all.json.next).toBeNull();
    const newest = audit[4];
    expect(all.json.events[0]).toEqual({ ...newest, at: '2026-12-09T10:00:04.000000Z' });

    expect((await app.request('GET', `/api/v1/campus-hubs/${hubId}/audit?before=x`, { cookie: orgAdmin })).status).toBe(
      400,
    );
    for (const cookie of [siteAdmin, teacher]) {
      for (const path of [`/api/v1/campus-hubs/${hubId}`, `/api/v1/campus-hubs/${hubId}/audit`]) {
        const res = await app.request('GET', path, { cookie });
        expect(res.status, path).toBe(403);
        expect(res.json.error.code).toBe('scope_denied');
      }
    }
    // Noma'lum hub mavjudligi oshkor bo'lmaydi.
    for (const id of [randomUUID(), 'not-a-uuid']) {
      expect((await detail(id)).status).toBe(403);
      expect((await app.request('GET', `/api/v1/campus-hubs/${id}/audit`, { cookie: orgAdmin })).status).toBe(403);
    }
  });

  test('stale turns true 180 s after the last sync', async () => {
    const key = makeDeviceKey();
    const hubId = await claimedHub(key);
    expect((await sync(key, hubId, { snapshot: snapshot(), audit: [] })).status).toBe(200);
    const syncedAt = now;
    const stale = async () => {
      const list = await app.request('GET', '/api/v1/campus-hubs', { cookie: orgAdmin });
      return list.json.find((h: { id: string }) => h.id === hubId)?.stale;
    };
    expect(await stale()).toBe(false);
    now = syncedAt + 180_000;
    expect(await stale()).toBe(false);
    now = syncedAt + 180_001;
    expect(await stale()).toBe(true);
    expect((await detail(hubId)).json).toMatchObject({ stale: true, lastSyncAt: iso(syncedAt) });
  });
});
