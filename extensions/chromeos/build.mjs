// ChromeOS managed extension build: dist/ (unpacked; Google Admin orqali majburan o'rnatish uchun).
// Imzolashni do'kon bajaradi — repoda va hub'da extension kaliti yo'q (CLAUDE.md).
//
// Faqat qabul testi: NETSCHOOL_TEST_BUILD='{"hubOrigin":"https://…","enrollmentToken":"nsk_…","machineId":"…"}'.
// Bu qiymat bundle'ga yoziladi va managed storage hamda chrome.enterprise o'rniga ishlatiladi; natija alohida
// dist-test/ga (yoki NETSCHOOL_CHROMEOS_OUT) chiqadi. Oddiy build'da `NETSCHOOL_TEST_BUILD` literal `null`.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = dirname(fileURLToPath(import.meta.url));
const testBuild = process.env.NETSCHOOL_TEST_BUILD ? JSON.parse(process.env.NETSCHOOL_TEST_BUILD) : null;
const dist = process.env.NETSCHOOL_CHROMEOS_OUT || join(root, testBuild ? 'dist-test' : 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
await build({
  entryPoints: {
    background: join(root, 'src/background.ts'),
    popup: join(root, 'src/popup.ts'),
    'lock-page': join(root, 'src/lock-page.ts'),
    'blocked-page': join(root, 'src/blocked-page.ts'),
  },
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: 'chrome137',
  define: { NETSCHOOL_TEST_BUILD: JSON.stringify(testBuild) },
  // Konstant shartlar yig'iladi: oddiy build'da test sozlamasi yo'li bundle'ga kirmaydi.
  minifySyntax: true,
  legalComments: 'none',
});
for (const file of ['manifest.json', 'managed_schema.json', 'icon.png'])
  copyFileSync(join(root, file), join(dist, file));
for (const page of ['popup.html', 'lock.html', 'blocked.html']) copyFileSync(join(root, 'src', page), join(dist, page));
console.log(`extension: ${dist}`);
