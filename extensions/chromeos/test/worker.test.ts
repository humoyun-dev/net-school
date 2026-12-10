import { readFileSync } from 'node:fs';
import { capabilityReportSchema } from '@netschool/contracts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { gateTarget } from '../../../packages/domain/src/commands.ts';
import { text } from '../src/i18n.ts';
import {
  bodyOf,
  CONFIG,
  EXT_ID,
  fakeDocument,
  fakeHub,
  install,
  json,
  lesson,
  must,
  overlayCommand,
  settle,
  until,
} from './fakes.ts';

const T = 1_800_000_000_000;
const LOCK_URL = `chrome-extension://${EXT_ID}/lock.html`;
const uz = text('uz');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: T });
});

afterEach(async () => {
  // Uchib yurgan tick tugab keyingisini (soxta taymer bilan) rejalashtirsin, keyin tozalanadi: aks holda u haqiqiy
  // taymer bilan keyingi testga o'tib ketardi. Sikl to'xtagan testda taymer yo'q — kutish qisqa.
  await until(() => vi.getTimerCount() > 0, 'drain', 300).catch(() => undefined);
  await settle();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

// Service worker ishga tushdi (yoki o'lgandan keyin uyg'ondi): modul yuqori darajasi listener'larni ulaydi.
const wake = () => import('../src/background.ts');

function setup() {
  const hub = fakeHub();
  const fx = install({ managed: CONFIG, hub: hub.handle });
  const count = (path: string) => fx.requests.filter((r) => new URL(r.url).pathname === path).length;
  return {
    hub,
    fx,
    // Hub qabul qilgan heartbeat'lar va (hub o'chiq bo'lsa ham) urinishlar.
    beats: () => hub.accepted.filter((r) => r === 'POST /api/v1/device/heartbeat').length,
    attempts: () => count('/api/v1/device/heartbeat'),
    claims: () => fx.requests.filter((r) => r.url.endsWith('/api/v1/enrollments/claim')),
    lockTabs: (windowId?: number) =>
      fx.chrome.tabs.all.filter((t) => t.url === LOCK_URL && (windowId === undefined || t.windowId === windowId)),
    activeUrl: (windowId: number) => fx.chrome.tabs.all.find((t) => t.windowId === windowId && t.active)?.url,
  };
}

// Joriy sikl tugab, keyingi heartbeat taymeri qo'yilgan (yagona soxta taymer).
const scheduled = () => until(() => vi.getTimerCount() > 0, 'next heartbeat scheduled');

// Keyingi heartbeat'gacha (10 s) vaqtni suradi va u tugashini kutadi.
async function nextBeat(attempts: () => number) {
  await scheduled();
  const before = attempts();
  vi.advanceTimersByTime(10_000);
  await until(() => attempts() > before, 'heartbeat');
  await settle();
}

// O'qituvchi darsni blokladi (seq 5, matn bilan): heartbeat holatni, buyruq matnni olib keladi.
async function lockedClass() {
  const env = setup();
  await wake();
  await until(() => env.beats() === 1, 'first heartbeat');
  env.hub.lesson = lesson({ locked: true, sequence: '5' });
  env.hub.commands.push(overlayCommand('overlay.lock', '5', { message: 'Doskaga qarang' }));
  await nextBeat(env.attempts);
  await until(() => env.lockTabs().length === 2, 'lock tabs');
  await settle();
  return env;
}

describe('chromeos service worker', () => {
  test('heartbeat runs every 10 s and an alarm restarts the loop after the worker dies', async () => {
    const { fx, beats, claims } = setup();
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    expect(fx.chrome.alarms.all.get('netschool-loop')).toEqual({ periodInMinutes: 0.5 });

    await scheduled();
    vi.advanceTimersByTime(9_999);
    await settle();
    expect(beats()).toBe(1);
    vi.advanceTimersByTime(1);
    await until(() => beats() === 2, 'second heartbeat');
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 3, 'third heartbeat');
    await scheduled();

    fx.restartWorker();
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(beats()).toBe(3); // SW o'lik: hech narsa ishlamaydi

    await wake(); // alarm SW'ni uyg'otdi
    fx.chrome.alarms.fire('netschool-loop');
    await until(() => beats() === 4, 'heartbeat after wake');
    await settle();
    expect(beats()).toBe(4); // uyg'onish, onStartup va alarm bitta sikl
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 5, 'loop resumed');
    expect(claims()).toHaveLength(1);
  });

  test('capability report says chromeos, soft overlay and unsupported remote, power, software, os rules', async () => {
    const { hub, beats, claims } = setup();
    const { REPORT } = await import('../src/capabilities.ts');
    const report = capabilityReportSchema.parse(REPORT);
    expect(report.os).toBe('chromeos');
    expect(report.capabilities['classroom.overlay']).toEqual({ state: 'available', enforcement: 'soft' });
    expect(report.capabilities['classroom.help']).toEqual({ state: 'available' });
    expect(report.capabilities['classroom.message']).toEqual({ state: 'available' });
    expect(report.capabilities['classroom.thumbnails']).toEqual({ state: 'degraded', reason: 'active_tab_only' });
    for (const name of [
      'remote.desktop',
      'power.shutdown',
      'power.reboot',
      'software.install',
      'os.restrictions',
      'classroom.files',
    ]) {
      expect(report.capabilities[name], name).toEqual({ state: 'unsupported', reason: expect.any(String) });
    }
    const available = Object.entries(report.capabilities).filter(([, c]) => c.state === 'available');
    expect(available.map(([name]) => name).sort()).toEqual([
      'classroom.help',
      'classroom.message',
      'classroom.overlay',
    ]);
    // Hub qoidasi: blok va xabar buyruqlari Chromebook'ka yetadi, fayl buyrug'i darhol `unsupported`.
    expect(gateTarget('overlay.lock', report.capabilities)).toEqual({ status: 'pending' });
    expect(gateTarget('message.show', report.capabilities)).toEqual({ status: 'pending' });
    expect(gateTarget('file.deliver', report.capabilities)).toEqual({ status: 'failed', reason: 'unsupported' });

    await wake();
    await until(() => hub.capabilities.length === 1, 'capabilities');
    expect(bodyOf(claims()[0]).capabilities).toEqual(REPORT);
    expect(hub.capabilities[0]).toEqual(REPORT);
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 2, 'second heartbeat');
    await settle();
    expect(hub.capabilities).toHaveLength(1); // faqat o'zgarganda qayta yuboriladi
  });

  test('a lesson lock opens the lock page in every window and redirects navigation', async () => {
    const { hub, fx, lockTabs, activeUrl } = await lockedClass();
    const command = must(hub.commands[0], 'lock command').commandId;
    expect(hub.receipts).toEqual([
      { commandId: command, status: 'acknowledged' },
      { commandId: command, status: 'succeeded' },
    ]);
    // Har oddiy oynada bitta faol blok sahifasi; o'quvchining tablari yopilmaydi (ish yo'qolmaydi).
    for (const windowId of [1, 2]) {
      expect(lockTabs(windowId)).toHaveLength(1);
      expect(activeUrl(windowId)).toBe(LOCK_URL);
    }
    expect(fx.chrome.tabs.all.filter((t) => t.url.startsWith('https://'))).toHaveLength(3);
    expect(fx.chrome.declarativeNetRequest.session).toEqual([
      {
        id: expect.any(Number),
        priority: expect.any(Number),
        action: { type: 'redirect', redirect: { extensionPath: '/lock.html' } },
        condition: { resourceTypes: ['main_frame'] },
      },
    ]);

    // O'quvchi boshqa tabga o'tsa yoki yangi oyna ochsa ham blok sahifasi oldinda.
    await fx.chrome.tabs.update(10, { active: true });
    await settle();
    expect(activeUrl(1)).toBe(LOCK_URL);
    const opened = fx.chrome.windows.open();
    await settle();
    expect(lockTabs(opened)).toHaveLength(1);
    expect(activeUrl(opened)).toBe(LOCK_URL);
    expect(lockTabs()).toHaveLength(3);

    // Blok sahifasi o'qituvchi matnini ko'rsatadi.
    const page = fakeDocument();
    await import('../src/lock-page.ts');
    await settle();
    expect(page.el('title').textContent).toBe(uz.lockTitle);
    expect(page.el('message').textContent).toBe('Doskaga qarang');

    fx.chrome.tabs.navigate(11, 'https://games.example/');
    expect(fx.chrome.tabs.all.find((t) => t.id === 11)?.url).toBe(LOCK_URL);
  });

  test('unlock restores tabs and removes the redirect rule', async () => {
    const { hub, fx, attempts, lockTabs, activeUrl } = await lockedClass();
    fx.chrome.tabs.navigate(11, 'https://games.example/'); // blok paytida bosilgan havola
    hub.lesson = lesson({ locked: false, sequence: '6' });
    hub.commands.push(overlayCommand('overlay.unlock', '6'));
    await nextBeat(attempts);
    await until(() => lockTabs().length === 0, 'lock tabs closed');
    await settle();

    expect(hub.receipts.map((r) => r.status)).toEqual(['acknowledged', 'succeeded', 'acknowledged', 'succeeded']);
    expect(fx.chrome.declarativeNetRequest.session).toEqual([]);
    expect(fx.chrome.alarms.all.has('netschool-lease')).toBe(false);
    // Blokdan oldingi faol tablar qaytadi; yo'naltirilgan tab oldingi sahifasiga qaytadi.
    expect(activeUrl(1)).toBe('https://a.example/');
    expect(activeUrl(2)).toBe('https://c.example/');
    expect(fx.chrome.tabs.all.map((t) => t.url).sort()).toEqual([
      'https://a.example/',
      'https://b.example/',
      'https://c.example/',
    ]);
    fx.chrome.tabs.navigate(10, 'https://docs.example/');
    expect(activeUrl(1)).toBe('https://docs.example/');
  });

  test('the lock lease ends by itself when the hub is gone', async () => {
    const { hub, fx, attempts, lockTabs } = await lockedClass();
    const lockedAt = T + 10_000;
    expect(fx.local.lock).toMatchObject({ locked: true, until: lockedAt + 120_000 });
    // SW o'lik bo'lsa ham lease tugaganda uyg'otadi.
    expect(fx.chrome.alarms.all.get('netschool-lease')).toEqual({ when: lockedAt + 120_000 });

    hub.down = true;
    for (let i = 1; i < 12; i++) await nextBeat(attempts); // lease tugashiga 10 s qoldi
    expect(Date.now()).toBe(lockedAt + 110_000);
    expect(lockTabs()).toHaveLength(2);
    expect(fx.chrome.declarativeNetRequest.session).toHaveLength(1);

    await nextBeat(attempts);
    await until(() => lockTabs().length === 0, 'lease expiry');
    expect(fx.chrome.declarativeNetRequest.session).toEqual([]);
    expect(fx.local.lock).toMatchObject({ locked: false, sequence: '5' });

    // Hub qaytdi va blok hali turibdi: qayta bloklanadi. Keyin soat orqaga surildi — lease cho'zilmaydi.
    hub.down = false;
    await nextBeat(attempts);
    await until(() => lockTabs().length === 2, 'locked again');
    hub.down = true;
    vi.setSystemTime(Date.now() - 3_600_000);
    await nextBeat(attempts);
    await until(() => lockTabs().length === 0, 'unlock after clock jump');
  });

  test('lock state survives a worker restart', async () => {
    const { hub, fx, attempts, beats, lockTabs, activeUrl } = await lockedClass();
    const deadline = must(fx.local.lock as { until?: number }, 'lock').until;
    fx.restartWorker();
    hub.down = true;
    vi.advanceTimersByTime(30_000);
    await wake(); // alarm SW'ni uyg'otdi, hub javob bermayapti
    fx.chrome.alarms.fire('netschool-loop');
    await until(() => attempts() === 3, 'heartbeat after restart');
    await settle();

    expect(fx.chrome.declarativeNetRequest.session).toHaveLength(1);
    expect(fx.local.lock).toMatchObject({ locked: true, message: 'Doskaga qarang', until: deadline });
    const opened = fx.chrome.windows.open(); // listener'lar qayta ulangan
    await settle();
    expect(activeUrl(opened)).toBe(LOCK_URL);

    // Hub qaytdi: shu blok davom etadi, o'qituvchi matni saqlanadi; eskirgan holat blokni ochmaydi.
    hub.down = false;
    await nextBeat(attempts);
    expect(fx.local.lock).toMatchObject({ locked: true, message: 'Doskaga qarang', until: Date.now() + 120_000 });
    hub.lesson = lesson({ locked: false, sequence: '4' });
    await nextBeat(attempts);
    expect(beats()).toBe(4);
    expect(fx.local.lock).toMatchObject({ locked: true, sequence: '5' });
    expect(lockTabs()).toHaveLength(3);
  });

  test('help request from the popup reaches the hub', async () => {
    const { hub, fx, beats } = setup();
    hub.lesson = lesson({ locked: false, sequence: null });
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    // Hub heartbeat'ni sanagach ham worker holatni hali yozmagan bo'lishi mumkin: popup yozilgan holatni o'qiydi.
    await until(() => (fx.local.status as { online?: boolean } | undefined)?.online === true, 'online status');

    const page = fakeDocument();
    await import('../src/popup.ts');
    expect(page.el('status').textContent).toBe(uz.online);
    expect(page.el('help').textContent).toBe(uz.help);
    await page.el('help').click();
    expect(hub.help).toBe(1);
    expect(hub.accepted).toContain('POST /api/v1/device/help-request'); // worker imzosi hub tekshiruvidan o'tdi
    expect(page.el('result').textContent).toBe(uz.helpSent);

    hub.lesson = null;
    await page.el('help').click();
    expect(page.el('result').textContent).toBe(uz.noLesson);

    // Boshqa kengaytma yoki sahifa xabari e'tiborsiz; popup o'zi imzolamaydi (kalit va timestamp faqat worker'da).
    const ignored = fx.chrome.runtime.onMessage.emit({ type: 'help' }, { id: 'other-extension' }, () => undefined);
    expect(ignored).not.toContain(true);
    const source = readFileSync(new URL('../src/popup.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/hub\.ts|identity\.ts|enroll\.ts|loop\.ts/);
  });

  test('message.show shows a notification and succeeds', async () => {
    const { hub, fx, beats } = setup();
    hub.lesson = lesson({ locked: false, sequence: null });
    hub.commands.push(overlayCommand('message.show', '1', { text: 'Daftarlarni oching' }));
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    const command = must(hub.commands[0], 'message command').commandId;
    await until(() => hub.receipts.length === 2, 'receipts');
    expect(hub.receipts).toEqual([
      { commandId: command, status: 'acknowledged' },
      { commandId: command, status: 'succeeded' },
    ]);
    expect(fx.chrome.notifications.shown).toHaveLength(1);
    expect(fx.chrome.notifications.shown[0]?.options).toMatchObject({
      type: 'basic',
      title: uz.messageTitle,
      message: 'Daftarlarni oching',
      iconUrl: `chrome-extension://${EXT_ID}/icon.png`,
    });
    expect(fx.local.lastMessage).toEqual({ text: 'Daftarlarni oching', at: T });
  });

  test('a bad message payload fails without breaking the loop', async () => {
    const { hub, fx, beats } = setup();
    hub.lesson = lesson({ locked: false, sequence: null });
    const bad = [
      overlayCommand('message.show', '1', {}),
      overlayCommand('message.show', '2', { text: '' }),
      overlayCommand('message.show', '3', { text: 'x'.repeat(501) }),
      overlayCommand('message.show', '4', { text: 5 }),
      overlayCommand('message.show', '5', { text: 'ok', extra: 1 }),
    ];
    hub.commands.push(...bad, overlayCommand('message.show', '6', { text: 'Yaxshi' }));
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await until(() => hub.receipts.length === 2 * (bad.length + 1), 'receipts');
    expect(hub.receipts.filter((r) => r.status === 'failed')).toHaveLength(bad.length);
    expect(hub.receipts.filter((r) => r.status === 'succeeded')).toHaveLength(1);
    expect(fx.chrome.notifications.shown.map((n) => n.options.message)).toEqual(['Yaxshi']);
    // Sikl yashaydi: keyingi heartbeat ketadi.
    await nextBeat(() => beats());
    expect(beats()).toBe(2);
  });

  test('a rejected notification fails the command without breaking the loop', async () => {
    const { hub, fx, beats } = setup();
    hub.lesson = lesson({ locked: false, sequence: null });
    fx.chrome.notifications.fail = true;
    hub.commands.push(overlayCommand('message.show', '1', { text: 'Salom' }));
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await until(() => hub.receipts.length === 2, 'receipts');
    expect(hub.receipts[1]?.status).toBe('failed');
    await nextBeat(() => beats());
  });

  test('popup shows the last message', async () => {
    const { fx } = setup();
    const page = fakeDocument();
    await import('../src/popup.ts');
    expect(page.el('message').textContent).toBe(''); // xabar yo'q — bo'sh
    vi.resetModules();
    fx.local.lastMessage = { text: 'Daftarlarni oching', at: T };
    for (const [lang, label] of [
      ['uz', text('uz').messageLabel],
      ['ru', text('ru').messageLabel],
      ['en', text('en').messageLabel],
    ] as const) {
      fx.chrome.i18n.getUILanguage = () => lang;
      vi.resetModules();
      const doc = fakeDocument();
      await import('../src/popup.ts');
      expect(doc.el('message').textContent).toBe(`${label}: Daftarlarni oching`);
    }
  });

  test('a device re-keyed by another profile enrolls again with its own key after a backoff', async () => {
    const { hub, fx, beats, claims } = setup();
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    const ownKey = bodyOf(claims()[0]).publicKey;

    // Shu Chromebook'dagi boshqa profil shu machineId bilan claim qildi: hub kalitni almashtirdi, imzomiz 401.
    hub.key = 'other-profile-key';
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => fx.local.enrollment === undefined, 're-key detected');
    await settle();
    expect(vi.getTimerCount()).toBe(0); // sikl to'xtadi, qayta claim'ni alarm boshlaydi
    vi.advanceTimersByTime(29_000);
    fx.chrome.alarms.fire('netschool-loop');
    await settle();
    expect(claims()).toHaveLength(1); // darhol emas: kutish

    vi.advanceTimersByTime(1_000);
    fx.chrome.alarms.fire('netschool-loop');
    await until(() => beats() === 2, 'heartbeat after re-enroll');
    expect(claims()).toHaveLength(2);
    expect(bodyOf(claims()[1]).publicKey).toBe(ownKey); // kalit o'sha, yangi kalit yaratilmaydi

    // Yana almashtirildi: kutish ikki baravar (ikki profil bir-birini har 10 s almashtirmaydi).
    hub.key = 'other-profile-key';
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => fx.local.enrollment === undefined, 'second re-key');
    await settle();
    vi.advanceTimersByTime(30_000);
    fx.chrome.alarms.fire('netschool-loop');
    await settle();
    expect(claims()).toHaveLength(2);
    vi.advanceTimersByTime(30_000);
    fx.chrome.alarms.fire('netschool-loop');
    await until(() => beats() === 3, 'heartbeat after second re-enroll');
    expect(claims()).toHaveLength(3);
  });

  // `n` marta alarm (soxta vaqt `stepMs` oldinga), har biridan keyin sikl tugashini kutadi. Haqiqiy alarm har 30 s;
  // uzun kutishlar test tez bo'lishi uchun kattaroq qadam bilan.
  async function alarms(fx: ReturnType<typeof setup>['fx'], n: number, stepMs = 30_000) {
    for (let i = 0; i < n; i++) {
      vi.advanceTimersByTime(stepMs);
      fx.chrome.alarms.fire('netschool-loop');
      await settle();
    }
  }

  test('a rejected claim backs off instead of retrying every 30 s; an expired token waits up to an hour', async () => {
    const { hub, fx, beats, claims } = setup();
    // Token muddati o'tgan yoki bekor qilingan: har rad hub'da audit yozuvi, butun sinf bitta NAT throttle'ida.
    hub.claimReject = () => json(401, { error: { code: 'unauthenticated' } });
    await wake();
    await until(() => claims().length === 1, 'first claim');
    await settle();
    expect(fx.local.enrollError).toBe('unauthenticated');
    // Kutish 30 s, 1, 2, 4, 8, 16, 32 daqiqa, keyin soatiga bir marta.
    await alarms(fx, 1);
    expect(claims()).toHaveLength(2);
    await alarms(fx, 1);
    expect(claims()).toHaveLength(2); // 30 s o'tdi, kutish endi 1 daqiqa
    await alarms(fx, 48, 300_000); // 4 soat
    expect(claims().length).toBeGreaterThanOrEqual(8);
    expect(claims().length).toBeLessThanOrEqual(12);
    const before = claims().length;
    await alarms(fx, 12, 300_000); // yana 1 soat
    expect(claims().length - before).toBeLessThanOrEqual(1);

    // Admin yangi token qo'ydi (hub qabul qiladi): kutish tugagach ro'yxatdan o'tadi.
    hub.claimReject = null;
    await alarms(fx, 12, 300_000);
    await until(() => beats() >= 1, 'enrolled after the backoff');
  });

  test('a retired device stops claiming for this profile', async () => {
    const { hub, fx, beats, claims } = setup();
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    // Admin qurilmani hisobdan chiqardi: heartbeat 401, o'sha kalit bilan claim — `device_retired` (409, sabab bilan).
    hub.key = 'retired';
    hub.claimReject = () =>
      json(409, { error: { code: 'conflict', message: 'Device is retired', reason: 'device_retired' } });
    await scheduled();
    vi.advanceTimersByTime(10_000);
    await until(() => fx.local.enrollment === undefined, 'retired detected');
    await alarms(fx, 3);
    expect(claims()).toHaveLength(2); // bitta urinish, tez qayta urinishsiz
    expect(fx.local.enrollError).toBe('device_retired');
    await alarms(fx, 24, 300_000);
    expect(claims()).toHaveLength(2); // yakuniy: shu profil boshqa claim qilmaydi
  });
});
