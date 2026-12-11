// P1f3: o'qituvchi uchun desktop qobig'i — hub panelini alohida oynada ochadi.
//
// TLS: Chromium'ning standart tekshiruvi (OS ishonch ombori). `certificate-error` ushlanmaydi va sertifikat
// tekshiruvi almashtirilmaydi — ishonchsiz sertifikatda panel ochilmaydi (fail-closed). Maktab CA'si brauzer
// uchun qanday o'rnatilgan bo'lsa, qobiq ham shuni ishlatadi.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { allowedPermission, hubOrigin, sameHost, sameOrigin } from './policy.ts';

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

async function open(): Promise<void> {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'NetSchool',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
  });
  window.setMenuBarVisibility(false);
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

void app.whenReady().then(async () => {
  const hub = configuredHub();
  const allowed = (permission: string, from: string) =>
    hub !== null && allowedPermission(permission) && sameHost(from, hub);
  session.defaultSession.setPermissionRequestHandler((_c, permission, callback, details) =>
    callback(allowed(permission, details.requestingUrl)),
  );
  session.defaultSession.setPermissionCheckHandler((_c, permission, origin) => allowed(permission, origin));
  await open();
});
app.on('window-all-closed', () => app.quit());
