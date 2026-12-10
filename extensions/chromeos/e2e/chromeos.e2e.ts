import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestApp, type TestApp } from '../../../apps/api/test/support/app.ts';
import { endLesson, issueCommand, startLesson } from '../../../apps/api/test/support/lesson.ts';
import { loginAs } from '../../../apps/api/test/support/login.ts';
import { seedOrg, seedRoom, seedUser } from '../../../apps/api/test/support/seed.ts';
import { spki } from '../../../apps/web/e2e/harness.ts';
import { text } from '../src/i18n.ts';

// P3b qabul testi: test build'dagi haqiqiy kengaytma Playwright Chromium'ida haqiqiy hub'ga qarshi.
// MV3 kengaytma faqat persistent kontekstda va to'liq Chromium'ning yangi headless rejimida yuklanadi
// (`channel: 'chromium'`; standart headless shell kengaytma yuklamaydi) — ekran kerak emas.
const EXT_ROOT = join(import.meta.dirname, '..');
const MACHINE_ID = 'e2e-chromebook-1';
const TEACHER_TEXT = 'Ekranga qarang, mavzuni tushuntiryapman';
// Heartbeat 10 s; SW o'lsa 30 s alarm qayta boshlaydi.
const SLOW = { timeout: 45_000, interval: 250 };

let app: TestApp;
let context: BrowserContext;
let roomId: string;
let teacher: string;
let extensionId: string;
let firstLessonId: string;

beforeAll(async () => {
  app = await startTestApp({ workers: true });
  const { orgId, siteId } = await seedOrg(app.db.db);
  roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'admin1', [{ role: 'school_admin', siteId: null }]);
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  teacher = await loginAs(app, 'teacher1');

  // Token hub API orqali (IT admin paneldagi kabi); xonaga bog'langan — kengaytma shu xonaga tushadi.
  const created = await app.request('POST', '/api/v1/enrollments/chromeos', {
    body: { siteId, roomId, expiresInDays: 1 },
    cookie: await loginAs(app, 'admin1'),
  });
  expect(created.status).toBe(201);

  // Hub porti tasodifiy: test build shu yerda, hub manzili va token bilan (managed siyosat o'rnida).
  const out = mkdtempSync(join(tmpdir(), 'ns-chromeos-ext-'));
  execFileSync(process.execPath, [join(EXT_ROOT, 'build.mjs')], {
    env: {
      ...process.env,
      NETSCHOOL_TEST_BUILD: JSON.stringify({
        hubOrigin: app.origin,
        enrollmentToken: created.json.token,
        machineId: MACHINE_ID,
      }),
      NETSCHOOL_CHROMEOS_OUT: out,
    },
    stdio: 'inherit',
  });

  context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ns-chromeos-profile-')), {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${out}`,
      `--load-extension=${out}`,
      // TLS tekshiruvi o'chirilmaydi: faqat test sertifikatining public key'i pin qilinadi.
      `--ignore-certificate-errors-spki-list=${spki(app.ca)}`,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
});

afterAll(async () => {
  await context?.close().catch(() => {});
  await app?.close();
});

async function roomDevices() {
  const res = await app.request('GET', `/api/v1/rooms/${roomId}/devices`, { cookie: teacher });
  expect(res.status).toBe(200);
  return res.json.devices as {
    id: string;
    companion: { presence: string };
    capabilities: { os: string } | null;
  }[];
}

const lockUrl = () => `chrome-extension://${extensionId}/lock.html`;
const lockPages = () => context.pages().filter((p) => p.url().startsWith(lockUrl()));

describe('ChromeOS managed extension in Chromium against a real hub', () => {
  test('enrolls, shows online in the room grid, follows a lesson lock and unlock, and sends a help request', async () => {
    // Ro'yxatdan o'tish va presence: o'qituvchining xona ro'yxatida onlayn Chromebook.
    await expect
      .poll(async () => (await roomDevices()).map((d) => [d.companion.presence, d.capabilities?.os]), SLOW)
      .toEqual([['online', 'chromeos']]);
    const [device] = await roomDevices();
    if (!device) throw new Error('no device');

    // Blokdan oldin o'quvchi oddiy sahifada ishlayapti.
    const page = await context.newPage();
    const before = `${app.origin}/api/v1/healthz`;
    const other = `${app.origin}/api/v1/healthz?next=1`;
    await page.goto(before);

    const lesson = await startLesson(app, teacher, roomId);
    expect(lesson.status).toBe(201);
    const lessonId = lesson.json.id as string;
    firstLessonId = lessonId;
    expect(
      (await issueCommand(app, teacher, lessonId, { type: 'overlay.lock', payload: { message: TEACHER_TEXT } })).status,
    ).toBe(202);

    // Blok sahifasi o'qituvchi matni bilan ochiladi.
    await expect.poll(() => lockPages().length, SLOW).toBeGreaterThan(0);
    const [lockTab] = lockPages();
    if (!lockTab) throw new Error('no lock page');
    await expect.poll(() => lockTab.locator('#message').textContent(), SLOW).toBe(TEACHER_TEXT);

    // Sahifaning o'zidan (havola, location) va manzil satridan (goto) navigatsiya blok sahifasiga tushadi.
    await page.evaluate((url) => location.assign(url), other);
    await expect.poll(() => page.url(), SLOW).toBe(lockUrl());
    await expect.poll(() => page.locator('#message').textContent(), SLOW).toBe(TEACHER_TEXT);
    const typed = await context.newPage();
    await typed.goto(other);
    await expect.poll(() => typed.url(), SLOW).toBe(lockUrl());
    await typed.close();

    expect((await issueCommand(app, teacher, lessonId, { type: 'overlay.unlock', payload: {} })).status).toBe(202);

    // Blok olinadi: blok tablari yopiladi yoki oldingi sahifaga qaytadi, navigatsiya yana ishlaydi.
    await expect.poll(() => lockPages().length, SLOW).toBe(0);
    await page.evaluate((url) => location.assign(url), other);
    await expect.poll(() => page.url(), SLOW).toBe(other);
    await page.goto(before);
    expect(page.url()).toBe(before);

    // Popup'dan yordam so'rovi hub'ga yetadi (popup sahifasi tabda ochiladi).
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    const t = text(await popup.evaluate(() => chrome.i18n.getUILanguage()));
    await expect.poll(() => popup.locator('#help').textContent(), { timeout: 10_000 }).toBe(t.help);
    await popup.locator('#help').click();
    await expect.poll(() => popup.locator('#result').textContent(), SLOW).toBe(t.helpSent);
    const events = await app.request('GET', `/api/v1/events?roomId=${roomId}`, { cookie: teacher });
    expect(events.status).toBe(200);
    expect(events.json.snapshot.helpRequests).toEqual([
      expect.objectContaining({ lessonId, deviceId: device.id, clearedAt: null }),
    ]);
  });

  test('during a lesson sends a thumbnail, redirects a blocked site to the blocked page and shows a teacher message', async () => {
    const [device] = await roomDevices();
    if (!device) throw new Error('no device');
    // Oldingi testning darsi tugatiladi: yangi dars bazaviy siyosat bilan boshlanadi.
    expect((await endLesson(app, teacher, firstLessonId)).status).toBe(200);

    // Bazaviy web siyosati: IT admin saytni bloklaydi; kengaytma uni DNR bilan qo'llaydi. 25 pattern = ikki regex
    // guruhi (20 + 5): haqiqiy Chrome 20 patternli guruhni qabul qilishini ham tekshiradi (blocked-site — 2-guruhda).
    const filler = Array.from({ length: 24 }, (_, i) => `a${String(i).padStart(2, '0')}.example`);
    const admin = await loginAs(app, 'admin1');
    const put = await app.request('PUT', '/api/v1/policies/baseline', {
      body: { schemaVersion: 1, web: { blocked: [...filler, 'blocked-site.example'] } },
      cookie: admin,
      headers: { 'if-match': '0' },
    });
    expect(put.status, JSON.stringify(put.json)).toBe(201);

    const page = await context.newPage();
    await page.goto(`${app.origin}/api/v1/healthz`);
    await page.bringToFront();
    const lesson = await startLesson(app, teacher, roomId);
    expect(lesson.status).toBe(201);
    const lessonId = lesson.json.id as string;

    // Miniatura: faol tab kadri imzolangan POST bilan hub'ga yetadi, o'qituvchi uni JPEG sifatida oladi.
    const frame = () =>
      app.request('GET', `/api/v1/lessons/${lessonId}/devices/${device.id}/thumbnail`, { cookie: teacher });
    await expect.poll(async () => (await frame()).status, SLOW).toBe(200);

    // Bloklangan sayt: DNR qoidasi qo'llangach navigatsiya kengaytmaning blocked.html'iga tushadi (tarmoqqa chiqmaydi).
    const blockedUrl = `chrome-extension://${extensionId}/blocked.html`;
    await expect
      .poll(async () => {
        await page.goto('http://blocked-site.example/').catch(() => {});
        return page.url();
      }, SLOW)
      .toBe(blockedUrl);
    await expect
      .poll(() => page.locator('h1').textContent(), SLOW)
      .toBe(text(await page.evaluate(() => chrome.i18n.getUILanguage())).blockedTitle);

    // Birinchi guruhdagi sayt ham bloklanadi (guruh Chrome'da kompilyatsiya bo'lgan).
    await page.goto('http://a00.example/').catch(() => {});
    expect(page.url()).toBe(blockedUrl);

    // Dars allowlist'i: ro'yxatdan tashqari sayt bloklanadi; blok (lock) ostida esa ruxsat etilgan sayt ham
    // lock.html'ga tushadi — sessiya qoidasi dinamik allow qoidalaridan ustun (haqiqiy Chromium'da).
    const lessonPolicy = await app.request('PUT', `/api/v1/lessons/${lessonId}/policy`, {
      body: { schemaVersion: 1, web: { mode: 'allowlist', patterns: ['allowed-site.example'] } },
      cookie: teacher,
      headers: { 'if-match': '0' },
    });
    expect(lessonPolicy.status, JSON.stringify(lessonPolicy.json)).toBe(201);
    await expect
      .poll(async () => {
        await page.goto('http://other-site.example/').catch(() => {});
        return page.url();
      }, SLOW)
      .toBe(blockedUrl);
    expect(
      (await issueCommand(app, teacher, lessonId, { type: 'overlay.lock', payload: { message: TEACHER_TEXT } })).status,
    ).toBe(202);
    await expect
      .poll(async () => {
        await page.goto('http://allowed-site.example/').catch(() => {});
        return page.url();
      }, SLOW)
      .toBe(lockUrl());
    expect((await issueCommand(app, teacher, lessonId, { type: 'overlay.unlock', payload: {} })).status).toBe(202);
    await expect.poll(() => lockPages().length, SLOW).toBe(0);

    // O'qituvchi xabari: buyruq receipt'i `succeeded` bo'ladi.
    const sent = await issueCommand(app, teacher, lessonId, {
      type: 'message.show',
      payload: { text: 'Daftarlarni oching' },
    });
    expect(sent.status).toBe(202);
    await expect
      .poll(
        async () =>
          (await app.request('GET', `/api/v1/commands/${sent.json.id}`, { cookie: teacher })).json.summary.succeeded,
        SLOW,
      )
      .toBe(1);
  });
});
