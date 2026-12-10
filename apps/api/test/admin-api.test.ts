import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEvents, enrollments, users } from '../src/db/schema.ts';
import { startTestApp, type TestApp } from './support/app.ts';
import { loginAs } from './support/login.ts';
import { seedOrg, seedRoom, seedUser } from './support/seed.ts';

let app: TestApp;
let orgId: string;
let siteId: string;
let otherSiteId: string;
let roomId: string;
let teacherId: string;
let boss: string; // org admin
let siteAdmin: string;
let it: string;
let teacher: string;

// Login throttle IP bo'yicha vaqt oynasida: har test o'z soatida.
let now = 1_800_000_000_000;
beforeAll(async () => {
  app = await startTestApp({ now: () => now });
});
beforeEach(async () => {
  now += 3_600_000;
  await app.db.reset();
  ({ orgId, siteId, otherSiteId } = await seedOrg(app.db.db));
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'boss', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'siteadmin', [{ role: 'school_admin', siteId }]);
  await seedUser(app.db.db, orgId, 'itsupport', [{ role: 'it_support', siteId }]);
  teacherId = await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  boss = await loginAs(app, 'boss');
  siteAdmin = await loginAs(app, 'siteadmin');
  it = await loginAs(app, 'itsupport');
  teacher = await loginAs(app, 'teacher1');
});
afterAll(async () => {
  await app?.close();
});

const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(method, `/api/v1${path}`, { cookie, body });
const audit = (action: string) => app.db.db.select().from(auditEvents).where(eq(auditEvents.action, action));

describe('site rename', () => {
  test('only the organization admin renames a site', async () => {
    const res = await call('PATCH', `/sites/${siteId}`, boss, { name: 'Bosh bino' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ id: siteId, name: 'Bosh bino', meshDomainId: null });
    for (const cookie of [siteAdmin, it, teacher]) {
      expect((await call('PATCH', `/sites/${siteId}`, cookie, { name: 'x' })).json.error.code).toBe('scope_denied');
    }
    expect((await audit('site.update')).filter((e) => e.result === 'succeeded')).toMatchObject([{ siteId }]);
  });

  test('a taken name is a conflict with a reason', async () => {
    const res = await call('PATCH', `/sites/${siteId}`, boss, { name: 'Maktab 1 bino B' });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({ code: 'conflict', reason: 'name_taken' });
  });

  test('sites carry their mesh domain', async () => {
    await call('PUT', `/sites/${siteId}/mesh-domain`, boss, { meshDomainId: '' });
    const res = await call('GET', '/sites', boss);
    expect(res.json.sites).toContainEqual(expect.objectContaining({ id: siteId, meshDomainId: '' }));
    expect(res.json.sites).toContainEqual(expect.objectContaining({ id: otherSiteId, meshDomainId: null }));
  });
});

describe('room teachers', () => {
  test('who can assign teachers can list them', async () => {
    for (const cookie of [boss, siteAdmin]) {
      const res = await call('GET', `/rooms/${roomId}/teachers`, cookie);
      expect(res.json).toEqual({ teachers: [{ userId: teacherId, username: 'teacher1', displayName: 'teacher1' }] });
    }
    for (const cookie of [it, teacher]) {
      expect((await call('GET', `/rooms/${roomId}/teachers`, cookie)).status).toBe(403);
    }
  });
});

describe('conflict reasons', () => {
  test('known conflicts say why', async () => {
    const outsider = await seedUser(app.db.db, orgId, 'other1', [{ role: 'teacher', siteId: otherSiteId }]);
    const bossId = (await call('GET', '/me', boss)).json.user.id as string;
    const reason = async (res: Awaited<ReturnType<typeof call>>) => {
      expect(res.status).toBe(409);
      return res.json.error.reason as string;
    };
    expect(await reason(await call('PUT', `/rooms/${roomId}/teachers/${outsider}`, boss))).toBe('not_a_teacher');
    expect(await reason(await call('POST', `/sites/${siteId}/rooms`, boss, { name: '101' }))).toBe('name_taken');
    expect(await reason(await call('PATCH', `/users/${bossId}`, boss, { disabled: true }))).toBe('self_action');
    expect(
      await reason(
        await call('POST', '/users', boss, {
          username: 'teacher1',
          displayName: 'x',
          password: 'Uzun-parol-123',
          roles: [{ role: 'teacher', siteId }],
        }),
      ),
    ).toBe('username_taken');
    expect(await reason(await call('POST', `/users/${teacherId}/roles`, boss, { role: 'teacher', siteId }))).toBe(
      'role_exists',
    );
  });
});

describe('password reset', () => {
  const reset = (userId: string, cookie: string) => call('POST', `/users/${userId}/password-reset`, cookie, {});

  test('gives a one-time password, unlocks and signs the user out', async () => {
    await app.db.db
      .update(users)
      .set({ failedLoginCount: 9, lockedUntil: new Date('2099-01-01') })
      .where(eq(users.id, teacherId));
    const res = await reset(teacherId, siteAdmin);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const password = res.json.password as string;
    expect(password.length).toBeGreaterThanOrEqual(12);
    expect((await call('GET', '/me', teacher)).status).toBe(401);
    const login = await app.request('POST', '/api/v1/auth/login', { body: { username: 'teacher1', password } });
    expect(login.status).toBe(200);
    expect(login.json.user.mustChangePassword).toBe(true);
    const rows = await audit('auth.password_reset');
    expect(rows).toMatchObject([{ siteId, targetId: teacherId, details: { via: 'panel' } }]);
    expect(JSON.stringify(rows)).not.toContain(password);
  });

  test('does not enable a disabled account', async () => {
    await call('PATCH', `/users/${teacherId}`, boss, { disabled: true });
    expect((await reset(teacherId, boss)).status).toBe(201);
    const [row] = await app.db.db.select().from(users).where(eq(users.id, teacherId));
    expect(row?.disabledAt).not.toBeNull();
  });

  test('is limited to who could remove all of the user roles', async () => {
    const both = await seedUser(app.db.db, orgId, 'both', [
      { role: 'teacher', siteId },
      { role: 'teacher', siteId: otherSiteId },
    ]);
    const peer = await seedUser(app.db.db, orgId, 'peer', [{ role: 'school_admin', siteId }]);
    for (const target of [both, peer]) expect((await reset(target, siteAdmin)).status).toBe(403);
    for (const cookie of [it, teacher]) expect((await reset(teacherId, cookie)).status).toBe(403);
    const bossId = (await call('GET', '/me', boss)).json.user.id as string;
    expect((await reset(bossId, boss)).json.error.reason).toBe('self_action');
    // Bir nechta binodagi foydalanuvchi: har bino jurnalida bittadan yozuv.
    expect((await reset(both, boss)).status).toBe(201);
    const sites = (await audit('auth.password_reset')).filter((e) => e.result === 'succeeded').map((e) => e.siteId);
    expect(sites.sort()).toEqual([siteId, otherSiteId].sort());
  });
});

describe('user audit carries the site', () => {
  test('create, roles and disable are visible to the site admin', async () => {
    const created = await call('POST', '/users', boss, {
      username: 'yangi',
      displayName: 'Yangi',
      password: 'Uzun-parol-123',
      roles: [{ role: 'teacher', siteId }],
    });
    const userId = created.json.id as string;
    const added = await call('POST', `/users/${userId}/roles`, boss, { role: 'teacher', siteId: otherSiteId });
    await call('DELETE', `/users/${userId}/roles/${added.json.id}`, boss);
    await call('PATCH', `/users/${userId}`, boss, { disabled: true });
    expect((await audit('user.create')).map((e) => e.siteId)).toEqual([siteId]);
    expect((await audit('role.assign')).map((e) => e.siteId)).toEqual([otherSiteId]);
    expect((await audit('role.remove')).map((e) => e.siteId)).toEqual([otherSiteId]);
    expect((await audit('user.disable')).map((e) => e.siteId)).toEqual([siteId]);
  });
});

describe('batch enrollment tokens', () => {
  const batch = (cookie: string, body: unknown) => call('POST', '/enrollments/batch', cookie, body);

  test('creates many single-use tokens in one audited step', async () => {
    const res = await batch(it, { siteId, roomId, count: 3 });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const list = res.json.enrollments as { token: string; roomId: string; expiresAt: string }[];
    expect(new Set(list.map((e) => e.token)).size).toBe(3);
    expect(list.every((e) => e.roomId === roomId)).toBe(true);
    // Default muddat bir sutka.
    expect(Date.parse(list[0]?.expiresAt ?? '')).toBe(now + 1440 * 60_000);
    const rows = await audit('enrollment.create_batch');
    expect(rows).toMatchObject([{ siteId, details: { count: 3, roomId } }]);
    expect(JSON.stringify(rows)).not.toContain(list[0]?.token);
    expect(await audit('enrollment.create')).toEqual([]);
  });

  test('is all or nothing and limited', async () => {
    const foreign = await seedRoom(app.db.db, orgId, otherSiteId, '201');
    expect((await batch(boss, { siteId, roomId: foreign, count: 2 })).status).toBe(403);
    expect((await batch(boss, { siteId, count: 0 })).status).toBe(400);
    expect((await batch(boss, { siteId, count: 61 })).status).toBe(400);
    expect((await batch(teacher, { siteId, count: 1 })).status).toBe(403);
    expect(await app.db.db.select().from(enrollments)).toEqual([]);
  });
});

describe('audit filters', () => {
  const events = async (query: string, cookie = boss) =>
    (await call('GET', `/audit-events?${query}`, cookie)).json.events as {
      action: string;
      actorName: string | null;
      actorUserId: string | null;
    }[];

  test('by actor, exact action and group, with actor names', async () => {
    await call('PATCH', `/sites/${siteId}`, boss, { name: 'Yangi nom' });
    await call('POST', `/sites/${siteId}/rooms`, siteAdmin, { name: '102' });
    const bossId = (await call('GET', '/me', boss)).json.user.id as string;
    expect((await events(`actorUserId=${bossId}&action=site.update`)).map((e) => e.actorName)).toEqual(['boss']);
    expect((await events('action=room.*')).map((e) => e.action)).toEqual(['room.create']);
    expect(await events('action=roo.*')).toEqual([]);
    expect(await events(`actorUserId=${bossId}&action=room.*`)).toEqual([]);
    // Bir nechta guruh vergul bilan (panelda "Tokenlar" — `enrollment.*,chromeos_token.*`).
    expect((await events('action=room.*,site.*')).map((e) => e.action).sort()).toEqual(['room.create', 'site.update']);
  });

  test('rejects pattern characters', async () => {
    for (const action of ['%', 'role_%', '*', 'role.*x', 'room.*,', ',room.*']) {
      expect((await call('GET', `/audit-events?action=${encodeURIComponent(action)}`, boss)).status).toBe(400);
    }
  });
});
