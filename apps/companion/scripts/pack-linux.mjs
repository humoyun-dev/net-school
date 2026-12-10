// P2e: Linux uchun Companion + helper paketlari (.deb va .rpm). Electron linux zip'i (SHASUMS bilan tekshirilgan),
// resources/app (oddiy build), netschool-helper va `enroll` yordamchisi `/opt/netschool` ostiga (ADR 0027 layout).
// Paketlar Docker'da standart vositalar bilan (dpkg-deb / rpmbuild) yig'iladi. Hech narsa Mac'da o'rnatilmaydi.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ELECTRON_VERSION, filesUnder, flipFuses } from './pack-win.mjs';
import { readZip } from './zip.mjs';

const ROOT = '/opt/netschool';
const COMPANION = `${ROOT}/companion`;
const HELPER = `${ROOT}/helper/netschool-helper`;
const COMPANION_EXE = `${COMPANION}/netschool-companion`;
const SANDBOX = `${COMPANION}/chrome-sandbox`;

// Electron arch → [deb arch, rpm arch, Go arch (`pnpm build:helper`: native/helper/dist/netschool-helper-linux-<goarch>)].
const ARCH = { x64: ['amd64', 'x86_64', 'amd64'], arm64: ['arm64', 'aarch64', 'arm64'] };

// Electron hujjatidagi Linux ish vaqti kutubxonalari (minimal). t64 nomi birinchi: Ubuntu 24.04'da `libasound2` virtual
// paket va apt uni yetishmaydigan `liboss4-salsa-asound2` bilan qondirishi mumkin (Electron yiqiladi).
const DEB_DEPENDS = [
  'libgtk-3-0t64 | libgtk-3-0',
  'libnss3',
  'libxss1',
  'libxtst6',
  'libatspi2.0-0t64 | libatspi2.0-0',
  'libgbm1',
  'libasound2t64 | libasound2',
  'xdg-utils',
].join(', ');
const RPM_REQUIRES = [
  'gtk3',
  'nss',
  'libXScrnSaver',
  'libXtst',
  'at-spi2-core',
  'mesa-libgbm',
  'alsa-lib',
  'xdg-utils',
];

// `enroll` Windows'dagi enroll.cmd kabi: Electron Node sifatida enroll.mjs'ni ishga tushiradi (RunAsNode fuse'i
// yoqiq qoladi). Helper o'rnatuvchi allaqachon paket bilan o'rnatilgan: tartib install → sudo enroll (ADR 0027).
const ENROLL_SH = `#!/bin/sh
# Ro'yxatdan o'tkazish (root sifatida): sudo ${ROOT}/enroll --hub https://<hub> --ca <hub-ca.pem>
if [ "$(id -u)" -ne 0 ]; then
  echo "enroll root huquqini talab qiladi: sudo ${ROOT}/enroll --hub https://<hub> --ca <hub-ca.pem>" >&2
  exit 5
fi
ELECTRON_RUN_AS_NODE=1 exec ${COMPANION_EXE} ${COMPANION}/resources/app/dist/enroll.mjs "$@"
`;

// Helper'ni o'zi o'rnatgan layout yo'lidan ishga tushiramiz (u o'zini nusxalamaydi). systemd ishlamasa (konteyner,
// chroot) xizmat yoqilmaydi, lekin paket xatosiz o'rnatiladi va xabar chiqadi; systemd bor-u helper yiqilsa skript
// xato bilan tugaydi (dpkg paketni "sozlanmagan" holda qoldiradi, `dpkg --configure -a` bilan qayta uriniladi).
// chrome-sandbox'ning setuid biti helper nusxalashidan keyin tiklanadi (usiz Electron sandbox'siz ishga tushmaydi).
const POST_BODY = `if [ -d /run/systemd/system ]; then
  ${HELPER} install --companion-dir ${COMPANION}
else
  echo "netschool: systemd ishlamayapti, helper xizmati yoqilmadi. systemd bor tizimda ishga tushiring: ${HELPER} install --companion-dir ${COMPANION}" >&2
fi
chmod 4755 ${SANDBOX}`;

// Faqat to'liq o'chirishda: uninstall helper.key va device.json'ni ham o'chiradi, yangilashda esa ular saqlanishi kerak.
const UNINSTALL_RUN = `if [ -x ${HELPER} ]; then
  ${HELPER} uninstall
fi`;

export const DEB_POSTINST = `#!/bin/sh
set -e
case "$1" in
  configure)
${POST_BODY.replace(/^/gm, '    ')}
    ;;
esac
exit 0
`;

export const DEB_PRERM = `#!/bin/sh
set -e
case "$1" in
  remove)
${UNINSTALL_RUN.replace(/^/gm, '    ')}
    ;;
esac
exit 0
`;

export function debControl({ version, debArch, installedSize }) {
  return `${[
    'Package: netschool',
    `Version: ${version}`,
    `Architecture: ${debArch}`,
    'Maintainer: NetSchool <netschool@localhost>',
    `Installed-Size: ${installedSize}`,
    `Depends: ${DEB_DEPENDS}`,
    'Section: admin',
    'Priority: optional',
    'Description: NetSchool classroom management: Companion and helper',
    ' Companion (Electron) and the OS helper service for NetSchool student computers.',
  ].join('\n')}\n`;
}

// Har fayl uchun aniq %attr: rejimlar (setuid chrome-sandbox) buildroot'ga bog'liq emas. strip/brp o'chiq: ular
// Electron binarisini (fuse'lar) o'zgartirmasin. /pkg — konteyner ichida tayyorlangan payload.
export function rpmSpec({ version, files, dirs }) {
  return `${[
    'Name:       netschool',
    `Version:    ${version}`,
    'Release:    1',
    'Summary:    NetSchool classroom management: Companion and helper',
    'License:    Proprietary',
    'AutoReqProv: no',
    `Requires:   ${RPM_REQUIRES.join(', ')}`,
    '%global debug_package %{nil}',
    '%global _build_id_links none',
    '%global __os_install_post %{nil}',
    '',
    '%description',
    'Companion (Electron) and the OS helper service for NetSchool student computers.',
    '',
    '%install',
    'cp -a /pkg/. %{buildroot}/',
    '',
    '%post',
    POST_BODY,
    '',
    '%preun',
    'if [ "$1" -eq 0 ]; then',
    UNINSTALL_RUN.replace(/^/gm, '  '),
    'fi',
    '',
    '%files',
    '%defattr(-,root,root,-)',
    ...dirs.map((d) => `%dir ${d}`),
    ...files.map((f) => `%attr(${f.mode},root,root) ${f.path}`),
  ].join('\n')}\n`;
}

function readHelper(helperDistDir, arch) {
  const file = join(helperDistDir, `netschool-helper-linux-${ARCH[arch][2]}`);
  let data;
  try {
    data = readFileSync(file);
  } catch {
    throw new Error(`refusing to pack without the helper: ${file} is missing (run pnpm build:helper)`);
  }
  if (data.subarray(0, 4).toString('latin1') !== '\x7fELF')
    throw new Error(`the helper ${file} is not a Linux executable`);
  return data;
}

const fmtMode = (m) => (m & 0o7777).toString(8).padStart(4, '0');

// Docker'da yig'ish: stage faqat o'qiladi, rejimlar `modes` fayldan (bind-mount rejimlariga ishonilmaydi) qo'llanadi.
const modesLoop = (withDebian) =>
  `while read -r m p; do case "$p" in /*) chmod "$m" "/pkg$p";; *) ${withDebian ? 'chmod "$m" "/pkg/$p"' : ':'};; esac; done < /in/modes`;
const PREPARE = 'mkdir /pkg && cp -a /in/payload/. /pkg/ && find /pkg -type d -exec chmod 755 {} +';

export function dockerBuild({ kind, stage, out, rpmArch }) {
  const outDir = dirname(out);
  const file = out.slice(outDir.length + 1);
  const run = (image, script) =>
    execFileSync(
      'docker',
      ['run', '--rm', '-v', `${stage}:/in:ro`, '-v', `${outDir}:/out`, image, 'sh', '-ec', script],
      { stdio: 'inherit' },
    );
  if (kind === 'deb') {
    run(
      'debian:12',
      [
        PREPARE,
        'cp -a /in/DEBIAN /pkg/DEBIAN && chmod 755 /pkg/DEBIAN',
        modesLoop(true),
        `dpkg-deb --build --root-owner-group -Zxz /pkg /out/${file}`,
      ].join('\n'),
    );
  } else {
    run(
      'fedora:41',
      [
        'dnf install -y rpm-build',
        PREPARE,
        modesLoop(false),
        `rpmbuild -bb --target ${rpmArch} --define '_topdir /root/rpmbuild' --define '_rpmdir /out' --define '_rpmfilename ${file}' /in/netschool.spec`,
      ].join('\n'),
    );
  }
}

export async function packLinux({
  arch,
  appDistDir,
  helperDistDir,
  outDir,
  getElectronZip,
  pkgVersion,
  version = ELECTRON_VERSION,
  build = dockerBuild,
}) {
  if (!ARCH[arch]) throw new Error('arch must be x64 or arm64');
  const [debArch, rpmArch] = ARCH[arch];
  const helper = readHelper(helperDistDir, arch);
  const main = readFileSync(join(appDistDir, 'main.cjs'), 'utf8');
  // Yashirin sinov rejimi faqat e2e test build'ida: o'quvchi kompyuteriga hech qachon tushmasin.
  if (main.includes('NETSCHOOL_COMPANION_TEST_HIDDEN')) throw new Error('refusing to pack a test build');
  // Rejimlar: group/other yozish biti olib tashlanadi, setuid (chrome-sandbox) saqlanadi.
  const files = [];
  const add = (path, data, mode) => files.push({ path, data, mode: fmtMode(mode & ~0o022) });
  for (const e of readZip(await getElectronZip({ version, arch }), { withModes: true })) {
    if (e.name === 'resources/default_app.asar') continue;
    if (((e.mode ?? 0) & 0o170000) === 0o120000)
      throw new Error(`refusing to pack: symlink ${e.name} in the Electron zip`);
    if (e.name === 'electron') add(COMPANION_EXE, flipFuses(e.data), 0o755);
    else add(`${COMPANION}/${e.name}`, e.data, e.mode ?? 0o644);
  }
  add(
    `${COMPANION}/resources/app/package.json`,
    Buffer.from(JSON.stringify({ name: 'netschool-companion', version: '0.0.0', main: 'dist/main.cjs' }, null, 2)),
    0o644,
  );
  for (const file of filesUnder(appDistDir)) {
    if (file.endsWith('.map')) continue;
    add(
      `${COMPANION}/resources/app/dist/${relative(appDistDir, file).split('\\').join('/')}`,
      readFileSync(file),
      0o644,
    );
  }
  add(HELPER, helper, 0o755);
  add(`${ROOT}/enroll`, Buffer.from(ENROLL_SH), 0o755);

  const dirs = [...new Set(files.flatMap((f) => parents(f.path)))].sort();
  const stage = mkdtempSync(join(tmpdir(), 'netschool-pkg-'));
  try {
    for (const f of files) {
      const p = join(stage, 'payload', f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.data);
    }
    const scripts = { 'DEBIAN/postinst': DEB_POSTINST, 'DEBIAN/prerm': DEB_PRERM };
    const size = Math.ceil(files.reduce((n, f) => n + f.data.length, 0) / 1024);
    mkdirSync(join(stage, 'DEBIAN'));
    writeFileSync(join(stage, 'DEBIAN/control'), debControl({ version: pkgVersion, debArch, installedSize: size }));
    for (const [name, text] of Object.entries(scripts)) writeFileSync(join(stage, name), text);
    writeFileSync(join(stage, 'netschool.spec'), rpmSpec({ version: pkgVersion, files, dirs }));
    writeFileSync(
      join(stage, 'modes'),
      `${[...files.map((f) => `${f.mode} ${f.path}`), ...Object.keys(scripts).map((n) => `0755 ${n}`)].join('\n')}\n`,
    );
    mkdirSync(outDir, { recursive: true });
    const deb = join(outDir, `netschool_${pkgVersion}_${debArch}.deb`);
    const rpm = join(outDir, `netschool-${pkgVersion}-1.${rpmArch}.rpm`);
    await build({ kind: 'deb', stage, out: deb, rpmArch });
    await build({ kind: 'rpm', stage, out: rpm, rpmArch });
    return { deb, rpm };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// /opt/netschool/a/b → [/opt/netschool, /opt/netschool/a] (/opt'ni filesystem paketi egallaydi).
function parents(path) {
  const out = [];
  for (let d = dirname(path); d !== '/opt' && d !== '/'; d = dirname(d)) out.push(d);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const archArg = process.argv[process.argv.indexOf('--arch') + 1];
  const arch = process.argv.includes('--arch') ? archArg : 'x64';
  const build = mkdtempSync(join(tmpdir(), 'companion-linux-'));
  try {
    const env = { ...process.env, NETSCHOOL_COMPANION_OUT: build };
    delete env.NETSCHOOL_COMPANION_TEST_BUILD;
    execFileSync(process.execPath, [join(root, 'scripts/build.mjs')], { env, stdio: 'inherit' });
    const { downloadArtifact } = await import('@electron/get');
    const out = await packLinux({
      arch,
      appDistDir: build,
      helperDistDir: join(root, '..', '..', 'native', 'helper', 'dist'),
      outDir: join(root, 'out'),
      pkgVersion: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
      // @electron/get SHASUMS256.txt bo'yicha tekshiradi.
      getElectronZip: async ({ version, arch: a }) =>
        readFileSync(await downloadArtifact({ version, platform: 'linux', arch: a, artifactName: 'electron' })),
    });
    console.log(out.deb);
    console.log(out.rpm);
  } finally {
    rmSync(build, { recursive: true, force: true });
  }
}
