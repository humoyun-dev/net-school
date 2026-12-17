// P2e: Linux va macOS paketlovchilari (pack-linux.mjs, pack-mac.mjs) uchun umumiy qadamlar. pack-win.mjs ataylab
// alohida qoladi (Windows paketlash o'zgarmaydi).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filesUnder } from './pack-win.mjs';

// Yashirin sinov rejimi faqat e2e test build'ida: o'quvchi kompyuteriga hech qachon tushmasin.
export function assertNotTestBuild(appDistDir) {
  if (readFileSync(join(appDistDir, 'main.cjs'), 'utf8').includes('NETSCHOOL_COMPANION_TEST_HIDDEN'))
    throw new Error('refusing to pack a test build');
}

// `pnpm build:helper` natijasi: native/helper/dist/netschool-helper-<os>-<goArch>. `magic` — shu OS'ning bajariladigan
// fayl sarlavhasi (ELF yoki Mach-O), boshqa OS'ning helper'i o'rniga qo'yilmasin.
export function readHelper({ helperDistDir, os, goArch, magic, kind }) {
  const file = join(helperDistDir, `netschool-helper-${os}-${goArch}`);
  let data;
  try {
    data = readFileSync(file);
  } catch {
    throw new Error(`refusing to pack without the helper: ${file} is missing (run pnpm build:helper)`);
  }
  if (!data.subarray(0, magic.length).equals(magic)) throw new Error(`the helper ${file} is not a ${kind} executable`);
  return data;
}

// resources/app tarkibi (oddiy build, sourcemap'larsiz): yo'llar resources/app'ga nisbatan, rejim 0644.
export function appPayloadEntries(appDistDir) {
  const entries = [
    {
      path: 'package.json',
      data: Buffer.from(
        JSON.stringify({ name: 'netschool-companion', version: '0.0.0', main: 'dist/main.cjs' }, null, 2),
      ),
    },
  ];
  for (const file of filesUnder(appDistDir)) {
    if (file.endsWith('.map')) continue;
    entries.push({ path: `dist/${relative(appDistDir, file).split('\\').join('/')}`, data: readFileSync(file) });
  }
  return entries;
}

// `node scripts/pack-<os>.mjs [--arch x64|arm64] [--update-zip <yo'l>] [--pkg-version <v>]`: production build, Electron zip (@electron/get SHASUMS256 bo'yicha
// tekshiradi) va helper (build-helper.mjs) yig'iladi, so'ng `pack` chaqiriladi. Natijani chaqiruvchi chop etadi.
export async function runPackCli({ platform, tmpPrefix, pack }) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const archArg = process.argv[process.argv.indexOf('--arch') + 1];
  const arch = process.argv.includes('--arch') ? archArg : 'x64';
  const flag = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const updateZipOut = flag('--update-zip');
  const pkgVersion = flag('--pkg-version') ?? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const build = mkdtempSync(join(tmpdir(), tmpPrefix));
  try {
    const env = { ...process.env, NETSCHOOL_COMPANION_OUT: build };
    delete env.NETSCHOOL_COMPANION_TEST_BUILD;
    execFileSync(process.execPath, [join(root, 'scripts/build.mjs')], { env, stdio: 'inherit' });
    // Eskirgan helper paketga tushmasin: faqat shu OS/arch uchun yig'iladi (Windows'da release.mjs ham shunday qiladi).
    execFileSync(process.execPath, [join(root, '..', '..', 'scripts', 'build-helper.mjs')], {
      env: {
        ...process.env,
        NETSCHOOL_HELPER_OSES: platform,
        NETSCHOOL_HELPER_ARCHES: arch === 'x64' ? 'amd64' : arch,
      },
      stdio: 'inherit',
    });
    const { downloadArtifact } = await import('@electron/get');
    return await pack({
      arch,
      appDistDir: build,
      helperDistDir: join(root, '..', '..', 'native', 'helper', 'dist'),
      outDir: join(root, 'out'),
      pkgVersion,
      updateZipOut,
      getElectronZip: async ({ version, arch: a }) =>
        readFileSync(await downloadArtifact({ version, platform, arch: a, artifactName: 'electron' })),
    });
  } finally {
    rmSync(build, { recursive: true, force: true });
  }
}
