// P2e: macOS uchun Companion + helper paketi (.pkg). Electron darwin zip'i (SHASUMS bilan tekshirilgan) →
// `NetSchool Companion.app`, resources/app (oddiy build), netschool-helper va `enroll` yordamchisi `/Library/NetSchool`
// ostiga (ADR 0027 layout). Paket shu Mac'dagi `pkgbuild` bilan yig'iladi; hech narsa o'rnatilmaydi, ishga tushirilmaydi.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPayloadEntries, assertNotTestBuild, readHelper, runPackCli } from './pack-common.mjs';
import { ELECTRON_VERSION, flipFuses } from './pack-win.mjs';
import { readZip, writeZip } from './zip.mjs';

const ROOT = '/Library/NetSchool';
const COMPANION = `${ROOT}/companion`;
const HELPER = `${ROOT}/helper/netschool-helper`;
const APP_NAME = 'NetSchool Companion';
const APP = `${COMPANION}/${APP_NAME}.app`;
const COMPANION_EXE = `${APP}/Contents/MacOS/${APP_NAME}`;
const APP_ID = 'uz.netschool.companion';
const PKG_ID = 'uz.netschool.pkg';

// Electron arch → Go arch (`pnpm build:helper`: native/helper/dist/netschool-helper-darwin-<goarch>).
const ARCH = { x64: 'amd64', arm64: 'arm64' };

// Electron macOS'da yordamchi ilovalarini asosiy bundle nomidan topadi ("<ilova nomi> Helper*.app"), shuning uchun
// @electron/packager (mac.ts) kabi: papka, ichidagi ijro fayli va Info.plist (CFBundleName/DisplayName/Executable,
// CFBundleIdentifier = <ilova id>.helper[.GPU|.Plugin|.Renderer]) qayta nomlanadi. Electron zip'idagi nomlar: "Electron Helper*".
export const HELPER_APPS = [
  { suffix: '', idSuffix: '' },
  { suffix: ' (GPU)', idSuffix: '.GPU' },
  { suffix: ' (Plugin)', idSuffix: '.Plugin' },
  { suffix: ' (Renderer)', idSuffix: '.Renderer' },
].map((h) => ({ ...h, from: `Electron Helper${h.suffix}`, name: `${APP_NAME} Helper${h.suffix}` }));

// Info.plist XML formatida (Electron zip'ida shunday). Faqat yuqori darajadagi kalitlar tahrirlanadi.
const lastDict = (xml) => {
  const i = xml.lastIndexOf('</dict>');
  if (i < 0) throw new Error('refusing to pack: not an Info.plist');
  return i;
};
function setKey(xml, key, valueXml) {
  const re = new RegExp(`(<key>${key}</key>\\s*)(<string>[^<]*</string>|<true/>|<false/>)`);
  if (re.test(xml)) return xml.replace(re, (_, k) => `${k}${valueXml}`);
  const i = lastDict(xml);
  return `${xml.slice(0, i)}\t<key>${key}</key>\n\t${valueXml}\n${xml.slice(i)}`;
}
const setString = (xml, key, value) => setKey(xml, key, `<string>${value}</string>`);

// Ichma-ich <dict> li kalitni olib tashlaydi (ElectronAsarIntegrity): default_app.asar paketda yo'q, yozuv eskirgan bo'lardi.
function removeDictKey(xml, key) {
  const start = xml.indexOf(`<key>${key}</key>`);
  if (start < 0) return xml;
  const tag = /<dict>|<\/dict>/g;
  tag.lastIndex = xml.indexOf('<dict>', start);
  let depth = 0;
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    depth += m[0] === '<dict>' ? 1 : -1;
    if (depth === 0)
      return xml.slice(0, start).replace(/[ \t]*$/, '') + xml.slice(tag.lastIndex).replace(/^[ \t]*\n/, '');
  }
  throw new Error('refusing to pack: unbalanced Info.plist');
}

export function mainPlist(xml) {
  let out = setString(xml, 'CFBundleName', APP_NAME);
  out = setString(out, 'CFBundleDisplayName', APP_NAME);
  out = setString(out, 'CFBundleExecutable', APP_NAME);
  out = setString(out, 'CFBundleIdentifier', APP_ID);
  out = setKey(out, 'LSUIElement', '<true/>'); // Dock'da belgisiz: Companion fon ilovasi
  return removeDictKey(out, 'ElectronAsarIntegrity');
}

export function helperPlist(xml, suffix) {
  const h = HELPER_APPS.find((x) => x.suffix === suffix);
  if (!h) throw new Error(`unknown helper app suffix ${JSON.stringify(suffix)}`);
  let out = setString(xml, 'CFBundleName', h.name);
  out = setString(out, 'CFBundleDisplayName', h.name);
  out = setString(out, 'CFBundleExecutable', h.name);
  return setString(out, 'CFBundleIdentifier', `${APP_ID}.helper${h.idSuffix}`);
}

// Installer bundle'ni "ko'chirmasin" (diskda bir xil bundle id li boshqa nusxaga) va har yangilashda almashtirsin
// (Electron CFBundleVersion'i Companion reliz versiyasiga bog'liq emas, versiya tekshiruvi yangilanishni o'tkazib yuborardi).
export function lockBundles(components) {
  return components.map((c) => ({ ...c, BundleIsRelocatable: false, BundleIsVersionChecked: false }));
}

// Helper'ni o'zi o'rnatgan layout yo'lidan ishga tushiramiz. Xato bo'lsa skript (va o'rnatish) yiqiladi; boshqa diskka
// o'rnatishda (`installer -target /Volumes/X`) ishlayotgan tizimga LaunchDaemon yozilmaydi.
export const POSTINSTALL = `#!/bin/sh
set -e
if [ "$3" != "/" ]; then
  echo "netschool: o'rnatish maqsadi \\"$3\\", \\"/\\" emas: helper xizmati yoqilmadi. Ishga tushirgan tizimda: ${HELPER} install --companion-dir ${COMPANION}" >&2
  exit 0
fi
${HELPER} install --companion-dir ${COMPANION}
`;

// `enroll` Windows'dagi enroll.cmd kabi: Electron Node sifatida enroll.mjs'ni ishga tushiradi (RunAsNode fuse'i yoqiq qoladi).
// Tartib: pkg o'rnatish (helper allaqachon xizmat) → sudo enroll (ADR 0027).
export const ENROLL_SH = `#!/bin/sh
# Ro'yxatdan o'tkazish (root sifatida): sudo NETSCHOOL_ENROLL_TOKEN=nse_... ${ROOT}/enroll --hub https://<hub> --ca <hub-ca.pem>
if [ "$(id -u)" -ne 0 ]; then
  echo "enroll root huquqini talab qiladi: sudo NETSCHOOL_ENROLL_TOKEN=nse_... ${ROOT}/enroll --hub https://<hub> --ca <hub-ca.pem> (yoki --token nse_...)" >&2
  exit 5
fi
ELECTRON_RUN_AS_NODE=1 exec "${COMPANION_EXE}" "${APP}/Contents/Resources/app/dist/enroll.mjs" "$@"
`;

const sh = (cmd, args, opts) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

// Ad-hoc imzo (identity "-"): Apple Silicon imzosiz arm64 kodni ishga tushirmaydi. Developer ID yo'q: ADR'da.
export const defaultTools = {
  codesign(path, { deep = false } = {}) {
    sh('codesign', ['--force', ...(deep ? ['--deep'] : []), '-s', '-', path]);
  },
  pkgbuild({ root, scripts, out, identifier, version }) {
    const tmp = mkdtempSync(join(tmpdir(), 'netschool-pkgbuild-'));
    try {
      const analyzed = join(tmp, 'analyzed.plist');
      sh('pkgbuild', ['--analyze', '--root', root, analyzed], { stdio: ['ignore', 'ignore', 'inherit'] });
      const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', analyzed], { encoding: 'utf8' });
      writeFileSync(join(tmp, 'locked.json'), JSON.stringify(lockBundles(JSON.parse(json))));
      const component = join(tmp, 'component.plist');
      sh('plutil', ['-convert', 'xml1', '-o', component, join(tmp, 'locked.json')]);
      sh('pkgbuild', [
        '--root',
        root,
        '--identifier',
        identifier,
        '--version',
        version,
        '--install-location',
        '/',
        '--scripts',
        scripts,
        '--component-plist',
        component,
        '--ownership',
        'recommended',
        out,
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  },
};

// Zip yozuvini payload ichidagi yo'lga o'tkazadi; null — paketga kirmaydi.
function mapEntry(name) {
  if (name.startsWith('/') || name.split('/').includes('..')) throw new Error(`refusing to pack: bad zip path ${name}`);
  if (!name.startsWith('Electron.app/')) return `${COMPANION}/${name}`; // LICENSE, LICENSES.chromium.html, version
  let rel = name.slice('Electron.app/'.length);
  if (rel === 'Contents/Resources/default_app.asar') return null;
  if (rel === 'Contents/MacOS/Electron') rel = `Contents/MacOS/${APP_NAME}`;
  for (const h of HELPER_APPS) {
    const from = `Contents/Frameworks/${h.from}.app/`;
    if (!rel.startsWith(from)) continue;
    const inner = rel.slice(from.length);
    rel = `Contents/Frameworks/${h.name}.app/${inner === `Contents/MacOS/${h.from}` ? `Contents/MacOS/${h.name}` : inner}`;
    break;
  }
  return `${APP}/${rel}`;
}

// Helper `Extract` qoidasi bilan bir xil: bundan ortig'i kompyuterda baribir rad etilardi.
const MAX_ZIP_ENTRIES = 5000;

// Helper `linkTarget` qoidasi (native/helper/internal/update): bo'sh emas, `\\` va NUL yo'q, mutlaq emas, `..` elementi yo'q.
function validLinkTarget(target) {
  return target !== '' && !/[\\\0]/.test(target) && !target.startsWith('/') && !target.split('/').includes('..');
}

// Staging root'dagi Companion (yo'llar COMPANION'ga nisbatan) + ildizda netschool-helper; enroll kirmaydi.
// lstat: havola → havola yozuvi (ma'lumot = maqsad), fayl → o'z rejimi.
function updateEntries(root) {
  const entries = [{ name: 'netschool-helper', data: readFileSync(join(root, HELPER)), mode: 0o755 }];
  const walk = (dir, prefix) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      const name = `${prefix}${e.name}`;
      if (e.isDirectory()) {
        walk(p, `${name}/`);
        continue;
      }
      if (lstatSync(p).isSymbolicLink()) {
        const target = readlinkSync(p);
        if (!validLinkTarget(target)) throw new Error(`refusing to pack the update zip: symlink ${name} -> ${target}`);
        entries.push({ name, data: Buffer.from(target), mode: 0o120777 });
      } else entries.push({ name, data: readFileSync(p), mode: lstatSync(p).mode & 0o7777 });
    }
  };
  walk(join(root, COMPANION), '');
  if (entries.length > MAX_ZIP_ENTRIES)
    throw new Error(`refusing to pack the update zip: ${entries.length} entries (limit ${MAX_ZIP_ENTRIES})`);
  return entries;
}

const FRAMEWORK_BIN = `${APP}/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework`;

export async function packMac({
  arch,
  appDistDir,
  helperDistDir,
  outDir,
  getElectronZip,
  pkgVersion,
  updateZipOut,
  version = ELECTRON_VERSION,
  tools = defaultTools,
}) {
  if (!ARCH[arch]) throw new Error('arch must be x64 or arm64');
  // Mach-O 64-bit little-endian (Go amd64/arm64).
  const helper = readHelper({
    helperDistDir,
    os: 'darwin',
    goArch: ARCH[arch],
    magic: Buffer.from([0xcf, 0xfa, 0xed, 0xfe]),
    kind: 'macOS',
  });
  assertNotTestBuild(appDistDir);

  // Payload xotirada: yo'l → { data, mode } yoki { link }. group/other yozish biti olib tashlanadi.
  const items = new Map();
  const add = (path, data, mode) => items.set(path, { data, mode: mode & 0o7777 & ~0o022 });
  const seen = new Set();
  for (const e of readZip(await getElectronZip({ version, arch }), { withModes: true })) {
    const path = mapEntry(e.name);
    if (path === null) continue;
    if (((e.mode ?? 0) & 0o170000) === 0o120000) {
      // Framework'lar nisbiy simvolik havolalarga tayanadi (Versions/Current → A); bundle'dan chiqib ketmasin.
      const target = e.data.toString('utf8');
      if (target.startsWith('/') || posix.normalize(posix.join(dirname(path), target)).indexOf(`${APP}/`) !== 0)
        throw new Error(`refusing to pack: symlink ${e.name} points outside the bundle`);
      // Yaroqsiz maqsad (`..`, bo'sh, `\`) staging'dan oldin rad etiladi: Linux'da bo'sh maqsadli symlink yaratib bo'lmaydi.
      if (!validLinkTarget(target)) throw new Error(`refusing to pack the update zip: symlink ${e.name} -> ${target}`);
      items.set(path, { link: target });
      continue;
    }
    let data = e.data;
    if (path === `${APP}/Contents/Info.plist`) {
      data = Buffer.from(mainPlist(data.toString('utf8')));
      seen.add('main');
    }
    for (const h of HELPER_APPS)
      if (path === `${APP}/Contents/Frameworks/${h.name}.app/Contents/Info.plist`) {
        data = Buffer.from(helperPlist(data.toString('utf8'), h.suffix));
        seen.add(h.name);
      }
    if (path === COMPANION_EXE) seen.add('exe');
    // Fuse sim'i macOS'da asosiy ijro faylida emas, Electron Framework binarida.
    if (path === FRAMEWORK_BIN) {
      data = flipFuses(data);
      seen.add('fuses');
    }
    add(path, data, e.mode ?? 0o644);
  }
  for (const need of ['main', 'exe', 'fuses', ...HELPER_APPS.map((h) => h.name)])
    if (!seen.has(need)) throw new Error(`refusing to pack: the Electron zip has no ${need}`);

  for (const e of appPayloadEntries(appDistDir)) add(`${APP}/Contents/Resources/app/${e.path}`, e.data, 0o644);
  add(HELPER, helper, 0o755);
  add(`${ROOT}/enroll`, Buffer.from(ENROLL_SH), 0o755);

  const stage = mkdtempSync(join(tmpdir(), 'netschool-pkg-'));
  try {
    const root = join(stage, 'root');
    for (const [path, item] of items) {
      const p = join(root, path);
      mkdirSync(dirname(p), { recursive: true });
      if (item.link !== undefined) symlinkSync(item.link, p);
      else {
        writeFileSync(p, item.data);
        chmodSync(p, item.mode);
      }
    }
    // Papkalar umask'ka emas, 0755'ga bog'liq (pkgbuild stage rejimlarini payload'ga yozadi).
    const dirs = (d) => {
      chmodSync(d, 0o755);
      for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) dirs(join(d, e.name));
    };
    dirs(root);
    const scripts = join(stage, 'scripts');
    mkdirSync(scripts);
    writeFileSync(join(scripts, 'postinstall'), POSTINSTALL);
    chmodSync(join(scripts, 'postinstall'), 0o755);

    // Imzo bundle'ga barcha o'zgartirishlardan keyin (fuse, Info.plist, nomlar, resources/app): aks holda imzo buziladi.
    tools.codesign(join(root, HELPER));
    tools.codesign(join(root, APP), { deep: true });
    // Yangilanish zip'i imzodan KEYIN yig'iladi: imzolar zip ichida bo'ladi.
    let updateZip;
    if (updateZipOut) {
      mkdirSync(dirname(updateZipOut), { recursive: true });
      writeFileSync(updateZipOut, writeZip(updateEntries(root)));
      updateZip = updateZipOut;
    }
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, `netschool-${pkgVersion}-${arch}.pkg`);
    tools.pkgbuild({ root, scripts, out, identifier: PKG_ID, version: pkgVersion });
    return { pkg: out, updateZip };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await runPackCli({ platform: 'darwin', tmpPrefix: 'companion-mac-', pack: packMac });
  console.log(out.pkg);
  if (out.updateZip) console.log(out.updateZip);
}
