import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCert } from '@netschool/test-support';
import { _electron } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestApp, type TestApp } from '../../api/test/support/app.ts';
import { loginAs } from '../../api/test/support/login.ts';
import { PASSWORD, seedOrg, seedRoom, seedUser } from '../../api/test/support/seed.ts';

const root = join(import.meta.dirname, '..');
const electronPath = createRequire(join(root, 'package.json'))('electron') as unknown as string;
const dist = join(root, '..', 'web', 'dist');

let app: TestApp;
let gatewayCert: string;

// Gateway o'rinbosari: panel CSP'si ruxsat bergan ikkinchi origin, bilet → redirect → sahifa (ADR 0003 oqimi).
let gateway: Server;
let gatewayOrigin: string;

beforeAll(async () => {
  execFileSync('node', [join(root, 'scripts/build.mjs')]);
  const cert = await makeCert('localhost');
  gateway = createServer(cert, (req, res) => {
    if (req.url === '/open') res.writeHead(302, { location: '/screen' }).end();
    else res.writeHead(200, { 'content-type': 'text/html' }).end('<body>masofaviy ekran</body>');
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  gatewayOrigin = `https://localhost:${(gateway.address() as { port: number }).port}`;
  gatewayCert = cert.cert;
  app = await startTestApp({ webDistDir: dist, gatewayOrigin });
  const { orgId, siteId } = await seedOrg(app.db.db);
  const roomId = await seedRoom(app.db.db, orgId, siteId, '101');
  await seedUser(app.db.db, orgId, 'teacher1', [{ role: 'teacher', siteId }], { roomIds: [roomId] });
  await loginAs(app, 'teacher1');
});
afterAll(async () => {
  await app?.close();
  gateway?.close();
});

async function open(extra: string[] = []) {
  const userData = mkdtempSync(join(tmpdir(), 'ns-desktop-'));
  writeFileSync(join(userData, 'config.json'), JSON.stringify({ hub: app.origin }));
  const electron = await _electron.launch({
    executablePath: electronPath,
    args: [`--user-data-dir=${userData}`, ...(process.env.CI ? ['--no-sandbox'] : []), ...extra, root],
  });
  const window = await electron.firstWindow();
  return { electron, window };
}

describe('desktop shell in real Electron', () => {
  // Sinov hub'i o'z-o'zidan imzolangan sertifikat bilan: OS unga ishonmaydi — panel ochilmasligi shart.
  test('an untrusted hub certificate is refused', async () => {
    const { electron, window } = await open();
    try {
      await expect.poll(() => window.textContent('body'), { timeout: 20_000 }).toContain("Hub'ga ulanib bo'lmadi");
      expect(window.url().startsWith('data:')).toBe(true);
    } finally {
      await electron.close();
    }
  });

  test('a teacher signs in, opens the room and the remote screen frame loads', async () => {
    const spki = (pem: string) =>
      createHash('sha256')
        .update(createPublicKey(pem).export({ type: 'spki', format: 'der' }))
        .digest('base64');
    // Faqat shu test kalitlariga ishonish (web e2e'dagi kabi); TLS tekshiruvi o'chirilmaydi.
    const { electron, window } = await open([
      `--ignore-certificate-errors-spki-list=${spki(app.ca)},${spki(gatewayCert)}`,
      '--lang=uz',
    ]);
    try {
      await expect.poll(() => window.locator('input[type=password]').count(), { timeout: 20_000 }).toBe(1);
      expect(new URL(window.url()).origin).toBe(app.origin);
      expect(await window.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
      // Ko'prik faqat ikki funksiya beradi; `ipcRenderer` sahifaga o'tmaydi.
      expect(
        await window.evaluate(() => ({
          keys: Object.keys((globalThis as unknown as { netschoolDesktop: object }).netschoolDesktop).sort(),
          ipc: typeof (globalThis as { ipcRenderer?: unknown }).ipcRenderer,
        })),
      ).toEqual({ keys: ['onStop', 'sharing'], ipc: 'undefined' });
      await window.locator('input:not([type=password])').first().fill('teacher1');
      await window.locator('input[type=password]').fill(PASSWORD);
      await window.locator('button[type=submit]').click();
      await window.getByRole('main').getByRole('link', { name: '101' }).click();
      await expect.poll(() => window.url()).toContain('/rooms/');

      // Masofaviy ekran: boshqa origin'dagi iframe, redirect bilan.
      await window.evaluate((src) => {
        const frame = document.createElement('iframe');
        frame.src = src;
        document.body.append(frame);
      }, `${gatewayOrigin}/open`);
      await expect
        .poll(
          () =>
            window
              .frames()
              .find((f) => f.url() === `${gatewayOrigin}/screen`)
              ?.textContent('body'),
          {
            timeout: 10_000,
          },
        )
        .toBe('masofaviy ekran');
      // Asosiy oyna esa hub'dan chiqmaydi.
      await window.evaluate((href) => location.assign(href), `${gatewayOrigin}/screen`);
      await new Promise((r) => setTimeout(r, 1000));
      expect(new URL(window.url()).origin).toBe(app.origin);
    } finally {
      await electron.close();
    }
  });
});
