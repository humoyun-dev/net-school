import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, campusHubs, campusPairings } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { makeDeviceKey } from './support/device.ts';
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
  now += 61_000; // claim IP oynasi har testda yangidan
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

async function pair(cookie = orgAdmin) {
  const res = await app.request('POST', '/api/v1/campus-hubs/pairings', { body: { name: 'Kampus 2' }, cookie });
  expect(res.status).toBe(201);
  return res.json as { id: string; name: string; token: string; expiresAt: string };
}

function claim(token: string, publicKey: string = makeDeviceKey().publicKey) {
  return app.request('POST', '/api/v1/campus/claim', { origin: null, body: { token, publicKey } });
}

async function claimedHub() {
  const { token } = await pair();
  const res = await claim(token);
  expect(res.status).toBe(201);
  return res.json.hubId as string;
}

const audits = (action: string) => app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action));

describe('campus pairing', () => {
  test('org-wide IT admin creates a pairing token shown once', async () => {
    const created = await pair();
    expect(created.token.length).toBeGreaterThanOrEqual(43);
    expect(new Date(created.expiresAt).getTime()).toBe(now + 24 * 3600_000);
    const [row] = await app.db.db.select().from(campusPairings);
    expect(Buffer.from(row?.tokenHash ?? []).equals(createHash('sha256').update(created.token).digest())).toBe(true);

    const list = await app.request('GET', '/api/v1/campus-hubs', { cookie: orgAdmin });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.json)).not.toContain(created.token);
    const logged = await audits('campus.pairing_created');
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain(created.token);
  });

  test('site IT admin and teacher cannot manage campus hubs', async () => {
    const hubId = await claimedHub();
    for (const cookie of [siteAdmin, teacher]) {
      for (const [method, path, body] of [
        ['POST', '/api/v1/campus-hubs/pairings', { name: 'x' }],
        ['GET', '/api/v1/campus-hubs', undefined],
        ['POST', `/api/v1/campus-hubs/${hubId}/revoke`, undefined],
      ] as const) {
        const res = await app.request(method, path, { cookie, body });
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(res.json.error.code).toBe('scope_denied');
      }
    }
    expect((await app.db.db.select().from(campusHubs))[0]?.revokedAt).toBeNull();
  });

  test('claim with a valid token returns the hub id once', async () => {
    const { token } = await pair();
    const key = makeDeviceKey();
    const res = await claim(token, key.publicKey);
    expect(res.status).toBe(201);
    expect(res.json).toEqual({ hubId: expect.any(String), organizationName: 'Maktab 1' });
    const [hub] = await app.db.db.select().from(campusHubs);
    expect(hub).toMatchObject({ id: res.json.hubId, organizationId: orgId, name: 'Kampus 2' });
    expect(Buffer.from(hub?.publicKey ?? []).toString('base64url')).toBe(key.publicKey);
    expect(await audits('campus.claimed')).toHaveLength(1);

    const again = await claim(token);
    expect(again.status).toBe(401);
    expect(await app.db.db.select().from(campusHubs)).toHaveLength(1);
  });

  test('parallel claims with one token let only one through', async () => {
    const { token } = await pair();
    const results = await Promise.all([claim(token), claim(token), claim(token)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 401, 401]);
    expect(await app.db.db.select().from(campusHubs)).toHaveLength(1);
  });

  test('expired token is rejected', async () => {
    const { token } = await pair();
    now += 24 * 3600_000 + 1000;
    expect((await claim(token)).status).toBe(401);
    expect(await app.db.db.select().from(campusHubs)).toHaveLength(0);
  });

  test('claim rejects a non-Ed25519 or malformed key', async () => {
    const { token } = await pair();
    const rsa = (await import('node:crypto'))
      .generateKeyPairSync('rsa', { modulusLength: 2048 })
      .publicKey.export({ type: 'spki', format: 'der' })
      .toString('base64url');
    for (const publicKey of [rsa, 'not-a-key', '']) expect((await claim(token, publicKey)).status).toBe(400);
    // Noto'g'ri kalit tokenni sarflamaydi.
    expect((await claim(token)).status).toBe(201);
  });

  test('revoked hub is listed with revokedAt', async () => {
    const hubId = await claimedHub();
    const res = await app.request('POST', `/api/v1/campus-hubs/${hubId}/revoke`, { cookie: orgAdmin });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ id: hubId, revokedAt: new Date(now).toISOString() });
    const list = await app.request('GET', '/api/v1/campus-hubs', { cookie: orgAdmin });
    expect(list.json).toHaveLength(1);
    expect(list.json[0]).toMatchObject({ id: hubId, name: 'Kampus 2', revokedAt: new Date(now).toISOString() });
    expect(await audits('campus.revoked')).toHaveLength(1);
  });

  test('stale is true before the first sync', async () => {
    await claimedHub();
    const list = await app.request('GET', '/api/v1/campus-hubs', { cookie: orgAdmin });
    expect(list.json[0]).toMatchObject({
      lastSyncAt: null,
      stale: true,
      devices: { total: 0, online: 0 },
      policyFailed: 0,
    });
  });
});
