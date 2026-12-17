// P1f3: o'qituvchi uchun desktop qobig'i — hub panelini alohida oynada ochadi.
//
// TLS: Chromium'ning standart tekshiruvi (OS ishonch ombori). `certificate-error` ushlanmaydi va sertifikat
// tekshiruvi almashtirilmaydi — ishonchsiz sertifikatda panel ochilmaydi (fail-closed). Maktab CA'si brauzer
// uchun qanday o'rnatilgan bo'lsa, qobiq ham shuni ishlatadi.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, desktopCapturer, ipcMain, Notification, session } from 'electron';
import { openScreenPicker } from './picker-window.ts';
import { allowedPermission, hubOrigin, sameHost, sameOrigin } from './policy.ts';
import { chooseScreenSource } from './screen-source.ts';
import { createTray } from './tray.ts';

// Manzil: `--hub=https://...`, NETSCHOOL_HUB yoki userData/config.json `{"hub": "https://..."}`.
function configuredHub(): string | null {
  const flag = process.argv.find((a) => a.startsWith('--hub='))?.slice('--hub='.length);
  let stored: unknown;
  try {
    stored = (JSON.parse(readFileSync(join(app.getPath('userData'), 'config.json'), 'utf8')) as { hub?: unknown }).hub;
  } catch {
    stored = undefined;
  }
  return hubOrigin(flag ?? process.env.NETSCHOOL_HUB ?? (typeof stored === 'string' ? stored : ''));
}

const page = (title: string, detail: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><title>NetSchool</title><body style="font:15px system-ui;margin:48px"><h1>${title}</h1><p>${detail.replace(/[<&]/g, '')}</p>`,
  )}`;

// Oyna yopilganda ilova trayga tushadi; faqat tray'dagi "Chiqish" haqiqatan yopadi.
let quitting = false;
let mainWindow: BrowserWindow | null = null;
let tray: ReturnType<typeof createTray> | null = null; // havola GC tray belgisini yo'qotmasligi uchun; null — tray yo'q (fallback)
// Panel ulashayotganini asosiy oynadan ko'prik orqali xabar qiladi; tray belgisi/menyusi shunga qarab.
let sharing = false;
let hiddenNotified = false; // bitta ulashish sessiyasida bildirishnoma bir marta

function refreshTray(): void {
  tray?.update({ sharing, visible: !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() });
}

function setSharing(on: boolean): void {
  if (on === sharing) return;
  sharing = on;
  if (!on) hiddenNotified = false;
  refreshTray();
}

// Oyna trayga yashirilganda ulashish davom etayotgan bo'lsa, bir marta eslatadi (tray belgisi Windows overflow'ida yashirin bo'lishi mumkin).
function notifyIfHiddenWhileSharing(): void {
  if (!sharing || hiddenNotified) return;
  hiddenNotified = true;
  new Notification({
    title: 'NetSchool',
    body: "Ekran hali ham sinfga ulashilmoqda. To'xtatish uchun tray belgisini o'ng tugma bilan bosing yoki oynani oching.",
  }).show();
}

async function open(): Promise<void> {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'NetSchool',
    // backgroundThrottling o'chiq: tray'dagi yashirin oynada ham ulashish lease'i (10 s) vaqtida yangilansin.
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      backgroundThrottling: false,
      preload: join(__dirname, 'main-preload.cjs'),
    },
  });
  window.setMenuBarVisibility(false);
  mainWindow = window;
  window.on('close', (event) => {
    // Tray yo'q bo'lsa yashirilgan oynani qaytarib bo'lmaydi: oyna yopilib, ilova chiqadi.
    if (quitting) return;
    if (!tray) {
      quitting = true;
      app.quit();
      return;
    }
    event.preventDefault();
    window.hide();
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.on('show', refreshTray);
  // Yashirish qaysi yo'l bilan bo'lmasin (yopish, tray bosilishi, "Yashirish") eslatma; chiqish yo'lida emas.
  window.on('hide', () => {
    refreshTray();
    if (!quitting) notifyIfHiddenWhileSharing();
  });
  // Faqat qabul qilingan (commit) asosiy freym navigatsiyasi: `did-start-navigation` bloklangan o'tishda ham chiqadi,
  // shunda ulashish davom etayotganda indikator o'chib qolardi. Same-document (pushState) `did-navigate-in-page` — tegilmaydi.
  window.webContents.on('did-navigate', () => setSharing(false));
  // Muvaffaqiyatsiz reload (masalan hub o'chiq): sahifa tushiriladi (pagehide ulashishni to'xtatadi), lekin `did-navigate` chiqmaydi.
  // Bekor qilingan (ERR_ABORTED, -3) navigatsiya (bloklangan yoki almashtirilgan) e'tiborsiz: sahifa tushirilmagan, ulashish davom etadi.
  window.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) setSharing(false);
  });
  window.webContents.on('render-process-gone', () => setSharing(false));
  // Windows'da logoff/o'chirish/restartda `before-quit` chiqmaydi; shunda `close` yashirilmasdan o'tishi kerak.
  // `query-session-end` bekor qilinishi mumkin, shuning uchun faqat tasdiqlangan `session-end`da.
  window.on('session-end', () => {
    quitting = true;
  });
  const hub = configuredHub();
  if (!hub) {
    const file = join(app.getPath('userData'), 'config.json');
    await window.loadURL(page('Hub manzili sozlanmagan', `${file} fayliga {"hub": "https://..."} yozing.`));
    return;
  }
  // Faqat asosiy oyna: ichki freym (masofaviy ekran) gateway origin'iga redirect bilan ochiladi va uni panelning
  // CSP `frame-src`i cheklaydi.
  window.webContents.on('will-navigate', (event, url) => {
    if (!sameOrigin(url, hub)) event.preventDefault();
  });
  window.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame && !sameOrigin(event.url, hub)) event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await window.loadURL(hub);
  } catch (err) {
    await window.loadURL(page("Hub'ga ulanib bo'lmadi", `${hub}: ${err instanceof Error ? err.message : err}`));
  }
}

// Trayga tushgan birinchi nusxa bor bo'lsa, ikkinchi ishga tushirish uni ko'rsatadi (ikkinchi tray belgisi yo'q).
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

void app.whenReady().then(async () => {
  if (!primary) return;
  // Windows toast bildirishnomalari uchun ilova identifikatori kerak (aks holda ko'rinmasligi/nomsiz bo'lishi mumkin).
  app.setAppUserModelId('uz.netschool.desktop');
  const hub = configuredHub();
  const allowed = (permission: string, from: string) =>
    hub !== null && allowedPermission(permission) && sameHost(from, hub);
  session.defaultSession.setPermissionRequestHandler((_c, permission, callback, details) =>
    callback(allowed(permission, details.requestingUrl)),
  );
  session.defaultSession.setPermissionCheckHandler((_c, permission, origin) => allowed(permission, origin));
  // Panelning getDisplayMedia'si: butun ekran, audiosiz; tanlovni o'qituvchi picker oynasida qiladi.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      let answered = false;
      try {
        if (hub === null || !sameOrigin(request.securityOrigin, hub)) return callback(null);
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 320, height: 180 },
        });
        const chosen = await chooseScreenSource(
          sources.map((s) => ({ id: s.id, name: s.name })),
          () => openScreenPicker(sources.map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }))),
        );
        const source = chosen && sources.find((s) => s.id === chosen.id);
        answered = true;
        callback(source ? { video: source } : null);
      } catch {
        // har qanday xato (picker yopilishi ham) rad etadi; bitta so'rovga ikki marta javob berilmaydi
        if (!answered) callback(null);
      }
    },
    { useSystemPicker: false },
  );
  const toggle = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible()) mainWindow.hide();
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  };
  ipcMain.on('desktop:sharing', (event, on: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    if (event.senderFrame !== mainWindow.webContents.mainFrame) return;
    if (typeof on !== 'boolean') return;
    setSharing(on);
    if (on && !mainWindow.isVisible()) notifyIfHiddenWhileSharing();
  });
  // Tray oynadan oldin: hub javob bermasa `loadURL` uzoq kutadi va shu payt oyna yopilsa ham ko'rsatish/chiqish yo'li bo'lsin.
  try {
    tray = createTray({
      hub,
      onToggle: toggle,
      onStop: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('desktop:stop');
      },
      onQuit: () => {
        quitting = true;
        app.quit();
      },
    });
  } catch (err) {
    console.error('tray yaratilmadi', err instanceof Error ? err.message : err); // panel baribir ochiladi
  }
  try {
    await open();
  } catch (err) {
    console.error(err); // tray tirik qoladi: "Chiqish" ishlaydi
  }
});
// Tray ilovani tirik tutadi: oxirgi oyna yopilsa ham chiqilmaydi.
app.on('window-all-closed', () => {});
// Har qanday quit yo'li (tray, OS o'chirilishi, Cmd+Q, avtotest) oyna `close`ini bloklamasligi uchun.
app.on('before-quit', () => {
  quitting = true;
});
