import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestApp, type TestApp } from '../../api/test/support/app.ts';

const root = join(import.meta.dirname, '..');
const electronPath = createRequire(join(root, 'package.json'))('electron') as unknown as string;
const dist = join(root, '..', 'web', 'dist');

let app: TestApp;

beforeAll(async () => {
  execFileSync('node', [join(root, 'scripts/build.mjs')]);
  app = await startTestApp({ webDistDir: dist });
});
afterAll(async () => {
  await app?.close();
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

  test('a trusted hub opens its panel without Node access', async () => {
    const spki = createHash('sha256')
      .update(createPublicKey(app.ca).export({ type: 'spki', format: 'der' }))
      .digest('base64');
    // Faqat shu test kalitiga ishonish (web e2e'dagi kabi); TLS tekshiruvi o'chirilmaydi.
    const { electron, window } = await open([`--ignore-certificate-errors-spki-list=${spki}`]);
    try {
      // Til OS sozlamasiga bog'liq: parol maydoni bo'yicha tekshiriladi.
      await expect.poll(() => window.locator('input[type=password]').count(), { timeout: 20_000 }).toBe(1);
      expect(new URL(window.url()).origin).toBe(app.origin);
      expect(await window.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    } finally {
      await electron.close();
    }
  });
});
