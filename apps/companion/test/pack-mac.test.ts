import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  ENROLL_SH,
  HELPER_APPS,
  helperPlist,
  lockBundles,
  mainPlist,
  POSTINSTALL,
  packMac,
} from '../scripts/pack-mac.mjs';
import { FUSE_SENTINEL, flipFuses } from '../scripts/pack-win.mjs';
import { readZip, writeZip } from '../scripts/zip.mjs';

const MACHO = Buffer.from([0xcf, 0xfa, 0xed, 0xfe]);
const APP = '/Library/NetSchool/companion/NetSchool Companion.app';

const plistOf = (dict: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${dict}</dict>\n</plist>\n`;

// Haqiqiy Electron 45 Info.plist'idan: nomlar, nested LSEnvironment va ElectronAsarIntegrity (ichma-ich dict).
const MAIN_PLIST = plistOf(`\t<key>CFBundleDisplayName</key>
\t<string>Electron</string>
\t<key>CFBundleExecutable</key>
\t<string>Electron</string>
\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron</string>
\t<key>CFBundleName</key>
\t<string>Electron</string>
\t<key>ElectronAsarIntegrity</key>
\t<dict>
\t\t<key>Resources/default_app.asar</key>
\t\t<dict>
\t\t\t<key>algorithm</key>
\t\t\t<string>SHA256</string>
\t\t\t<key>hash</key>
\t\t\t<string>abc</string>
\t\t</dict>
\t</dict>
\t<key>LSEnvironment</key>
\t<dict>
\t\t<key>MallocNanoZone</key>
\t\t<string>0</string>
\t</dict>
\t<key>NSHighResolutionCapable</key>
\t<true/>
`);
// Haqiqiy helper plist'larida CFBundleExecutable/CFBundleDisplayName yo'q va LSUIElement allaqachon true.
const helperPlistXml = (name: string) =>
  plistOf(`\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron.helper</string>
\t<key>CFBundleName</key>
\t<string>${name}</string>
\t<key>LSEnvironment</key>
\t<dict>
\t\t<key>MallocNanoZone</key>
\t\t<string>0</string>
\t</dict>
\t<key>LSUIElement</key>
\t<true/>
`);

const SUFFIXES = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'];
const FW = 'Electron.app/Contents/Frameworks/Electron Framework.framework';
const fuseWire = (fuses = '101100011') =>
  Buffer.concat([Buffer.from(FUSE_SENTINEL), Buffer.from([1, fuses.length]), Buffer.from(fuses, 'latin1')]);
const frameworkBin = (arch: string) => Buffer.concat([MACHO, Buffer.from(` framework ${arch} `), fuseWire()]);

function fakeElectronZip(arch: string, omit = ''): Buffer {
  const entries = [
    { name: 'LICENSE', data: Buffer.from('license'), mode: 0o644 },
    { name: 'LICENSES.chromium.html', data: Buffer.from('<html/>'), mode: 0o644 },
    { name: 'version', data: Buffer.from('45.2.1'), mode: 0o644 },
    { name: 'Electron.app/Contents/Info.plist', data: Buffer.from(MAIN_PLIST), mode: 0o644 },
    { name: 'Electron.app/Contents/MacOS/Electron', data: Buffer.concat([MACHO, Buffer.from(' main')]), mode: 0o755 },
    { name: 'Electron.app/Contents/Resources/electron.icns', data: Buffer.from('icns'), mode: 0o644 },
    { name: 'Electron.app/Contents/Resources/default_app.asar', data: Buffer.from('asar'), mode: 0o644 },
    { name: `${FW}/Versions/A/Electron Framework`, data: frameworkBin(arch), mode: 0o755 },
    { name: `${FW}/Versions/A/Resources/Info.plist`, data: Buffer.from('fw plist'), mode: 0o644 },
    { name: `${FW}/Versions/Current`, data: Buffer.from('A'), mode: 0o120755 },
    { name: `${FW}/Electron Framework`, data: Buffer.from('Versions/Current/Electron Framework'), mode: 0o120755 },
    ...SUFFIXES.flatMap((s) => {
      const base = `Electron.app/Contents/Frameworks/Electron Helper${s}.app/Contents`;
      return [
        { name: `${base}/Info.plist`, data: Buffer.from(helperPlistXml(`Electron Helper${s}`)), mode: 0o644 },
        { name: `${base}/MacOS/Electron Helper${s}`, data: Buffer.concat([MACHO, Buffer.from(` h${s}`)]), mode: 0o755 },
      ];
    }),
  ].filter((e) => !omit || !e.name.includes(omit));
  return writeZip(entries);
}

let dir: string;
let appDist: string;
let helperDist: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pack-mac-'));
  appDist = join(dir, 'dist');
  mkdirSync(join(appDist, 'renderer'), { recursive: true });
  writeFileSync(join(appDist, 'main.cjs'), 'require("electron")');
  writeFileSync(join(appDist, 'main.cjs.map'), '{}');
  writeFileSync(join(appDist, 'enroll.mjs'), 'export {}');
  writeFileSync(join(appDist, 'renderer', 'status.html'), '<html></html>');
  helperDist = join(dir, 'helper-dist');
  mkdirSync(helperDist);
  for (const goArch of ['amd64', 'arm64'])
    writeFileSync(join(helperDist, `netschool-helper-darwin-${goArch}`), Buffer.concat([MACHO, Buffer.from(goArch)]));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Soxta asboblar: chaqiruv paytida stage'ni (keyin o'chiriladi) ro'yxatga oladi.
interface Snapshot {
  tree: Map<string, string>; // payload ichidagi yo'l (root'dan) → 'file' | 'dir' | 'link:<target>'
  files: Map<string, Buffer>;
  modes: Map<string, number>;
  scripts: Map<string, string>;
}
const calls: { tool: string; args: unknown; snap?: Snapshot }[] = [];
function snapshot(root: string, scripts: string): Snapshot {
  const tree = new Map<string, string>();
  const files = new Map<string, Buffer>();
  const modes = new Map<string, number>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const rel = `/${relative(root, p)}`;
      const st = lstatSync(p);
      modes.set(rel, st.mode & 0o7777);
      if (st.isSymbolicLink()) tree.set(rel, `link:${readlinkSync(p)}`);
      else if (st.isDirectory()) {
        tree.set(rel, 'dir');
        walk(p);
      } else {
        tree.set(rel, 'file');
        files.set(rel, readFileSync(p));
      }
    }
  };
  walk(root);
  const sc = new Map<string, string>();
  for (const name of readdirSync(scripts)) sc.set(name, readFileSync(join(scripts, name), 'utf8'));
  return { tree, files, modes, scripts: sc };
}
const tools = {
  codesign(path: string, opts: { deep?: boolean } = {}) {
    calls.push({ tool: 'codesign', args: { path, deep: !!opts.deep } });
  },
  pkgbuild(req: { root: string; scripts: string; out: string; identifier: string; version: string }) {
    calls.push({ tool: 'pkgbuild', args: req, snap: snapshot(req.root, req.scripts) });
  },
};
beforeEach(() => {
  calls.length = 0;
});

const pack = (arch: 'x64' | 'arm64' = 'x64', pkgVersion = '1.2.3', zip = fakeElectronZip, updateZipOut?: string) =>
  packMac({
    updateZipOut,
    arch,
    appDistDir: appDist,
    helperDistDir: helperDist,
    outDir: join(dir, 'out'),
    pkgVersion,
    getElectronZip: async (o: { arch: string }) => zip(o.arch),
    tools,
  });
const lastPkgbuild = () => {
  const c = calls.find((x) => x.tool === 'pkgbuild');
  return { req: c?.args as { out: string; identifier: string; version: string }, snap: c?.snap as Snapshot };
};

describe('macOS package', () => {
  test('one pkg per arch, named after the version, identifier uz.netschool.pkg', async () => {
    const { pkg: out, updateZip } = await pack('arm64', '1.2.3');
    expect(updateZip).toBeUndefined();
    expect(out).toBe(join(dir, 'out', 'netschool-1.2.3-arm64.pkg'));
    const { req } = lastPkgbuild();
    expect(req).toMatchObject({ out, identifier: 'uz.netschool.pkg', version: '1.2.3' });
    expect(lastPkgbuild().snap.files.get('/Library/NetSchool/helper/netschool-helper')?.toString('latin1')).toContain(
      'arm64',
    );
    await expect(pack('ia32' as 'x64')).rejects.toThrow(/arch/);
  });

  test('payload layout matches the helper layout (ADR 0027)', async () => {
    await pack();
    const { tree, files, modes } = lastPkgbuild().snap;
    const names = [...tree.keys()];
    expect(names).toEqual(
      expect.arrayContaining([
        '/Library/NetSchool/helper/netschool-helper',
        '/Library/NetSchool/enroll',
        `${APP}/Contents/MacOS/NetSchool Companion`,
        `${APP}/Contents/Info.plist`,
        `${APP}/Contents/Resources/electron.icns`,
        `${APP}/Contents/Resources/app/package.json`,
        `${APP}/Contents/Resources/app/dist/main.cjs`,
        `${APP}/Contents/Resources/app/dist/enroll.mjs`,
        `${APP}/Contents/Resources/app/dist/renderer/status.html`,
        '/Library/NetSchool/companion/LICENSE',
        '/Library/NetSchool/companion/version',
      ]),
    );
    // Electron'ning o'z nomi, default app va sourcemap'lar paketga kirmaydi.
    expect(names.some((n) => n.includes('Electron.app') || n.endsWith('/Electron'))).toBe(false);
    expect(names.some((n) => n.includes('default_app.asar') || n.endsWith('.map'))).toBe(false);
    expect(modes.get('/Library/NetSchool/helper/netschool-helper')).toBe(0o755);
    expect(modes.get('/Library/NetSchool/enroll')).toBe(0o755);
    expect(modes.get(`${APP}/Contents/MacOS/NetSchool Companion`)).toBe(0o755);
    expect(modes.get(`${APP}/Contents/Resources/app/dist/main.cjs`)).toBe(0o644);
    // Hech narsa group/world-writable emas; papkalar 0755.
    for (const [p, mode] of modes) {
      if (tree.get(p)?.startsWith('link:')) continue;
      expect(mode & 0o022, p).toBe(0);
      if (tree.get(p) === 'dir') expect(mode, p).toBe(0o755);
    }
    expect(JSON.parse(files.get(`${APP}/Contents/Resources/app/package.json`)?.toString() ?? '{}')).toMatchObject({
      main: 'dist/main.cjs',
    });
  });

  test('framework symlinks stay relative symlinks', async () => {
    await pack();
    const { tree } = lastPkgbuild().snap;
    const fw = `${APP}/Contents/Frameworks/Electron Framework.framework`;
    expect(tree.get(`${fw}/Versions/Current`)).toBe('link:A');
    expect(tree.get(`${fw}/Electron Framework`)).toBe('link:Versions/Current/Electron Framework');
  });

  // Electron macOS'da yordamchi ilovalarini asosiy bundle nomidan topadi: "<ilova nomi> Helper*.app".
  // @electron/packager (mac.ts) ham shuni qiladi: papka, ichidagi ijro fayli va Info.plist qayta nomlanadi.
  test('helper apps are renamed after the app and their Info.plist is patched', async () => {
    await pack();
    const { tree, files } = lastPkgbuild().snap;
    expect(HELPER_APPS.map((h: { name: string }) => h.name)).toEqual([
      'NetSchool Companion Helper',
      'NetSchool Companion Helper (GPU)',
      'NetSchool Companion Helper (Plugin)',
      'NetSchool Companion Helper (Renderer)',
    ]);
    const ids = ['', '.GPU', '.Plugin', '.Renderer'];
    for (const [i, s] of SUFFIXES.entries()) {
      const name = `NetSchool Companion Helper${s}`;
      const base = `${APP}/Contents/Frameworks/${name}.app/Contents`;
      expect(tree.get(`${base}/MacOS/${name}`)).toBe('file');
      expect(tree.has(`${base}/MacOS/Electron Helper${s}`)).toBe(false);
      const plist = files.get(`${base}/Info.plist`)?.toString() ?? '';
      for (const [key, value] of [
        ['CFBundleName', name],
        ['CFBundleDisplayName', name],
        ['CFBundleExecutable', name],
        ['CFBundleIdentifier', `uz.netschool.companion.helper${ids[i]}`],
      ])
        expect(plist).toContain(`<key>${key}</key>\n\t<string>${value}</string>`);
      expect(plist).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    }
    expect([...tree.keys()].some((n) => n.includes('Electron Helper'))).toBe(false);
  });

  test('main Info.plist: names, identifier, LSUIElement, no stale asar integrity', async () => {
    await pack();
    const plist = lastPkgbuild().snap.files.get(`${APP}/Contents/Info.plist`)?.toString() ?? '';
    for (const [key, value] of [
      ['CFBundleName', 'NetSchool Companion'],
      ['CFBundleDisplayName', 'NetSchool Companion'],
      ['CFBundleExecutable', 'NetSchool Companion'],
      ['CFBundleIdentifier', 'uz.netschool.companion'],
    ])
      expect(plist).toContain(`<key>${key}</key>\n\t<string>${value}</string>`);
    expect(plist).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    expect(plist).not.toContain('ElectronAsarIntegrity');
    expect(plist).not.toContain('default_app.asar');
    // Boshqa kalitlar o'zgarmaydi.
    expect(plist).toContain('<key>LSEnvironment</key>');
    expect(plist).toContain('<key>NSHighResolutionCapable</key>');
  });

  test('plist edits are pure and idempotent', () => {
    const once = mainPlist(MAIN_PLIST);
    expect(mainPlist(once)).toBe(once);
    expect(helperPlist(helperPlistXml('x'), ' (GPU)')).toContain('uz.netschool.companion.helper.GPU');
    expect(() => mainPlist('<plist></plist>')).toThrow(/plist/);
  });

  // Windows'dagi bilan bir xil fuse holati, lekin macOS'da sim Electron Framework ichida (asosiy ijro faylida emas).
  test('fuses are flipped in the Electron Framework binary like on Windows and RunAsNode stays', async () => {
    await pack();
    const { files } = lastPkgbuild().snap;
    const fw = files.get(`${APP}/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework`);
    const at = (fw?.indexOf(Buffer.from(FUSE_SENTINEL)) ?? -1) + FUSE_SENTINEL.length;
    expect(fw?.subarray(at + 2, at + 11).toString('latin1')).toBe('100000011');
    expect(fw).toEqual(flipFuses(frameworkBin('x64')));
    // Asosiy ijro fayli tegilmaydi.
    expect(files.get(`${APP}/Contents/MacOS/NetSchool Companion`)?.toString('latin1')).toContain(' main');
  });

  test('signs the helper, then the whole bundle last, then builds the pkg', async () => {
    await pack();
    expect(calls.map((c) => c.tool)).toEqual(['codesign', 'codesign', 'pkgbuild']);
    const [helper, app] = calls
      .filter((c) => c.tool === 'codesign')
      .map((c) => c.args as { path: string; deep: boolean });
    expect(helper?.path.endsWith('/Library/NetSchool/helper/netschool-helper')).toBe(true);
    expect(helper?.deep).toBe(false);
    expect(app?.path.endsWith(APP)).toBe(true);
    expect(app?.deep).toBe(true);
  });

  describe('update zip', () => {
    const zipOut = () => join(dir, 'upd', 'mac.zip');

    // Zip codesign'dan KEYIN yig'iladi (imzo zip ichida), shuning uchun pkgbuild'dan oldin yoziladi.
    test('is built after codesign from the staged root, with links as link entries', async () => {
      let existedAtSign = false;
      const spy = {
        ...tools,
        codesign(path: string, opts?: { deep?: boolean }) {
          existedAtSign ||= existsSync(zipOut());
          tools.codesign(path, opts);
        },
      };
      const res = await packMac({
        arch: 'x64',
        appDistDir: appDist,
        helperDistDir: helperDist,
        outDir: join(dir, 'out'),
        pkgVersion: '1.2.3',
        getElectronZip: async (o: { arch: string }) => fakeElectronZip(o.arch),
        tools: spy,
        updateZipOut: zipOut(),
      });
      expect(res.updateZip).toBe(zipOut());
      expect(existedAtSign).toBe(false);
      const z = new Map(readZip(readFileSync(zipOut()), { withModes: true }).map((e) => [e.name, e]));
      const app = 'NetSchool Companion.app';
      const fw = `${app}/Contents/Frameworks/Electron Framework.framework`;
      expect(z.get(`${fw}/Versions/Current`)).toMatchObject({ mode: 0o120777, data: Buffer.from('A') });
      expect(z.get(`${fw}/Electron Framework`)?.data.toString()).toBe('Versions/Current/Electron Framework');
      expect(z.get(`${fw}/Electron Framework`)?.mode).toBe(0o120777);
      expect(z.get('netschool-helper')?.mode).toBe(0o100755);
      expect(z.get('netschool-helper')?.data.subarray(0, 4)).toEqual(MACHO);
      expect(z.get(`${app}/Contents/MacOS/NetSchool Companion`)?.mode).toBe(0o100755);
      expect(z.get(`${app}/Contents/Resources/app/dist/main.cjs`)?.mode).toBe(0o100644);
      expect(z.has('LICENSE')).toBe(true);
      expect([...z.keys()].some((n) => n.startsWith('/') || n.startsWith('Library/') || n === 'enroll')).toBe(false);
    });

    // Helper `Extract` qoidasi bilan bir xil: bunday zip kompyuterda baribir rad etilardi.
    test('refuses links with `..` or absolute targets and more than 5000 entries', async () => {
      const withEntry = (extra: { name: string; data: Buffer; mode: number }[]) => (arch: string) =>
        writeZip([...readZip(fakeElectronZip(arch), { withModes: true }), ...extra] as never);
      const link = (target: string) =>
        withEntry([{ name: 'Electron.app/Contents/Frameworks/L', data: Buffer.from(target), mode: 0o120755 }]);
      // `..` (bundle ichida qolsa ham), bo'sh maqsad va `\` yangilanish zip'i qo'riqchisiga tushadi; mutlaq maqsadni
      // staging'dan oldingi tekshiruv ushlaydi (u ham "refusing to pack").
      const guard = /refusing to pack the update zip: symlink/;
      const early = /refusing to pack: symlink/;
      await expect(pack('x64', '1.2.3', link('../Resources'), zipOut())).rejects.toThrow(guard);
      await expect(pack('x64', '1.2.3', link(''), zipOut())).rejects.toThrow(guard);
      await expect(pack('x64', '1.2.3', link('Res\\ources'), zipOut())).rejects.toThrow(guard);
      await expect(pack('x64', '1.2.3', link('/etc/passwd'), zipOut())).rejects.toThrow(early);
      await expect(pack('x64', '1.2.3', link('Resources'), zipOut())).resolves.toBeDefined();
      const many = withEntry(
        Array.from({ length: 5000 }, (_, i) => ({ name: `Electron.app/x/${i}`, data: Buffer.from('x'), mode: 0o644 })),
      );
      await expect(pack('x64', '1.2.3', many, zipOut())).rejects.toThrow(/5000/);
      // Oltita pack (5000 yozuvli zip bilan) ~1 s; to'liq to'plam yuklamasida 5 s'lik standart muddatdan oshib ketardi.
    }, 30_000);
  });

  test('refuses test builds, a missing or non-macOS helper, and bundles without all helper apps', async () => {
    writeFileSync(join(appDist, 'main.cjs'), 'const x = "NETSCHOOL_COMPANION_TEST_HIDDEN";');
    await expect(pack()).rejects.toThrow(/test build/);
    writeFileSync(join(appDist, 'main.cjs'), 'ok');
    rmSync(join(helperDist, 'netschool-helper-darwin-amd64'));
    await expect(pack('x64')).rejects.toThrow(/netschool-helper-darwin-amd64/);
    writeFileSync(join(helperDist, 'netschool-helper-darwin-amd64'), '\x7fELF linux');
    await expect(pack('x64')).rejects.toThrow(/helper/);
    writeFileSync(join(helperDist, 'netschool-helper-darwin-amd64'), MACHO);
    await expect(pack('x64')).resolves.toBeDefined();
    await expect(pack('x64', '1.2.3', (a) => fakeElectronZip(a, '(Renderer)'))).rejects.toThrow(/Renderer/);
    expect(calls.filter((c) => c.tool === 'pkgbuild')).toHaveLength(1);
  });

  test('postinstall installs the helper from the layout path and fails loudly', () => {
    expect(POSTINSTALL.startsWith('#!/bin/sh\nset -e\n')).toBe(true);
    expect(POSTINSTALL).toContain(
      '/Library/NetSchool/helper/netschool-helper install --companion-dir /Library/NetSchool/companion',
    );
    // Boshqa diskka o'rnatishda ishlayotgan tizimga xizmat yozilmasin.
    expect(POSTINSTALL).toMatch(/"\$3" != "\/"/);
    expect(POSTINSTALL).not.toMatch(/\|\| true/);
  });

  test('postinstall is shipped executable next to the payload', async () => {
    await pack();
    expect(lastPkgbuild().snap.scripts.get('postinstall')).toBe(POSTINSTALL);
  });

  test('the enroll wrapper runs enroll.mjs through Electron as Node, as root', () => {
    expect(ENROLL_SH.startsWith('#!/bin/sh\n')).toBe(true);
    expect(ENROLL_SH).toContain('id -u');
    expect(ENROLL_SH).toContain('exit 5');
    expect(ENROLL_SH).toContain('ELECTRON_RUN_AS_NODE=1 exec');
    expect(ENROLL_SH).toContain(`"${APP}/Contents/MacOS/NetSchool Companion"`);
    expect(ENROLL_SH).toContain(`"${APP}/Contents/Resources/app/dist/enroll.mjs" "$@"`);
  });

  test('every bundle in the component plist is non-relocatable and always installed', () => {
    const out = lockBundles([
      { RootRelativeBundlePath: 'a/NetSchool Companion.app', BundleIsRelocatable: true, BundleIsVersionChecked: true },
      { RootRelativeBundlePath: 'a/F.framework', BundleHasStrictIdentifier: true },
    ]);
    for (const c of out) expect(c).toMatchObject({ BundleIsRelocatable: false, BundleIsVersionChecked: false });
    expect(out[1]?.RootRelativeBundlePath).toBe('a/F.framework');
  });
});

// Haqiqiy asboblar (pkgbuild, codesign, pkgutil): faqat macOS'da va Electron zip'i keshda bo'lsa. O'rnatilmaydi.
const cached = (() => {
  try {
    const root = join(homedir(), 'Library', 'Caches', 'electron');
    for (const h of readdirSync(root)) {
      const f = join(root, h, 'electron-v45.2.1-darwin-arm64.zip');
      if (existsSync(f)) return f;
    }
  } catch {}
  return undefined;
})();
const realHelper = join(__dirname, '../../../native/helper/dist/netschool-helper-darwin-arm64');
const real = process.platform === 'darwin' && cached && existsSync(realHelper);

describe.skipIf(!real)('macOS package with the real toolchain', () => {
  test('pkgutil payload, scripts, ad-hoc signature, fuses and plists', async () => {
    const { pkg: out } = await packMac({
      arch: 'arm64',
      appDistDir: appDist,
      helperDistDir: join(realHelper, '..'),
      outDir: join(dir, 'out'),
      pkgVersion: '9.9.9',
      getElectronZip: async () => readFileSync(cached as string),
    });
    const sh = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { encoding: 'utf8' });
    const payload = sh('pkgutil', '--payload-files', out).split('\n');
    expect(payload).toEqual(
      expect.arrayContaining([
        './Library/NetSchool/helper/netschool-helper',
        './Library/NetSchool/enroll',
        `.${APP}/Contents/MacOS/NetSchool Companion`,
        `.${APP}/Contents/Frameworks/NetSchool Companion Helper (Renderer).app/Contents/MacOS/NetSchool Companion Helper (Renderer)`,
        `.${APP}/Contents/Resources/app/dist/main.cjs`,
      ]),
    );
    expect(payload.some((p) => p.includes('Electron Helper'))).toBe(false);

    const expanded = join(dir, 'expanded');
    sh('pkgutil', '--expand-full', out, expanded);
    expect(readFileSync(join(expanded, 'Scripts/postinstall'), 'utf8')).toBe(POSTINSTALL);
    expect(lstatSync(join(expanded, 'Scripts/postinstall')).mode & 0o111).not.toBe(0);
    const info = readFileSync(join(expanded, 'PackageInfo'), 'utf8');
    expect(info).toContain('identifier="uz.netschool.pkg"');
    expect(info).toContain('version="9.9.9"');
    expect(info).toContain('install-location="/"');
    expect(info).not.toContain('relocatable="true"');

    const app = join(expanded, 'Payload', APP);
    execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
    execFileSync('codesign', [
      '--verify',
      '--strict',
      join(expanded, 'Payload/Library/NetSchool/helper/netschool-helper'),
    ]);
    const sig = spawnSync('codesign', ['-dv', app], { encoding: 'utf8' }).stderr;
    expect(sig).toContain('Signature=adhoc');
    for (const plist of [
      join(app, 'Contents/Info.plist'),
      join(app, 'Contents/Frameworks/NetSchool Companion Helper (GPU).app/Contents/Info.plist'),
    ])
      execFileSync('plutil', ['-lint', plist]);
    const fw = readFileSync(
      join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'),
    );
    const at = fw.indexOf(Buffer.from(FUSE_SENTINEL)) + FUSE_SENTINEL.length;
    expect(fw.subarray(at + 2, at + 11).toString('latin1')).toBe('100000011');
  }, 300_000);
});
