import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { packLinux } from '../scripts/pack-linux.mjs';
import { FUSE_SENTINEL } from '../scripts/pack-win.mjs';
import { readZip, writeZip } from '../scripts/zip.mjs';

let dir: string;
let appDist: string;
let helperDist: string;
const requested: { version: string; arch: string }[] = [];

const fuseWire = (fuses = '101100011') =>
  Buffer.concat([Buffer.from(FUSE_SENTINEL), Buffer.from([1, fuses.length]), Buffer.from(fuses, 'latin1')]);
const fakeElf = (arch: string) =>
  Buffer.concat([Buffer.from('\x7fELF electron '), Buffer.from(`${arch} `), fuseWire(), Buffer.from(' tail')]);

// Haqiqiy Electron linux zip'i kabi: rejimlar central directory'da (chrome-sandbox 0755: setuid zip'da yo'q).
function fakeElectronZip(arch: string): Buffer {
  return writeZip([
    { name: 'electron', data: fakeElf(arch), mode: 0o755 },
    { name: 'chrome-sandbox', data: Buffer.from('sandbox'), mode: 0o755 },
    { name: 'chrome_crashpad_handler', data: Buffer.from('crashpad'), mode: 0o755 },
    { name: 'libffmpeg.so', data: Buffer.from('ffmpeg'), mode: 0o775 },
    { name: 'locales/en-US.pak', data: Buffer.from('pak'), mode: 0o664 },
    { name: 'resources/default_app.asar', data: Buffer.from('default app'), mode: 0o644 },
    { name: 'version', data: Buffer.from('45.2.1'), mode: 0o644 },
  ]);
}

// Soxta docker: build'ga berilgan stage'ni chaqiruv paytida o'qib oladi (paket yig'ilgach stage o'chiriladi).
interface Captured {
  kind: string;
  out: string;
  files: Map<string, Buffer>;
  modes: Map<string, string>;
}
const builds: Captured[] = [];
const build = async ({ kind, stage, out }: { kind: string; stage: string; out: string }) => {
  const files = new Map<string, Buffer>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else files.set(relative(stage, p), readFileSync(p));
    }
  };
  walk(stage);
  const modes = new Map<string, string>();
  for (const line of (files.get('modes') ?? Buffer.alloc(0)).toString().split('\n').filter(Boolean)) {
    const [mode, path] = line.split(' ');
    modes.set(path as string, mode as string);
  }
  builds.push({ kind, out, files, modes });
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pack-linux-'));
  appDist = join(dir, 'dist');
  mkdirSync(join(appDist, 'renderer'), { recursive: true });
  writeFileSync(join(appDist, 'main.cjs'), 'require("electron")');
  writeFileSync(join(appDist, 'main.cjs.map'), '{}');
  writeFileSync(join(appDist, 'enroll.mjs'), 'export {}');
  writeFileSync(join(appDist, 'renderer', 'status.html'), '<html></html>');
  helperDist = join(dir, 'helper-dist');
  mkdirSync(helperDist);
  for (const goArch of ['amd64', 'arm64'])
    writeFileSync(join(helperDist, `netschool-helper-linux-${goArch}`), `\x7fELF helper ${goArch}`);
  requested.length = 0;
  builds.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const pack = (arch: 'x64' | 'arm64' = 'x64', pkgVersion = '1.2.3') =>
  packLinux({
    arch,
    appDistDir: appDist,
    helperDistDir: helperDist,
    outDir: join(dir, 'out'),
    pkgVersion,
    getElectronZip: async (opts: { version: string; arch: string }) => {
      requested.push(opts);
      return fakeElectronZip(opts.arch);
    },
    build,
  });
const text = (c: Captured, name: string) => c.files.get(name)?.toString() ?? '';
const byKind = (kind: string) => builds.find((b) => b.kind === kind) as Captured;

describe('Linux packages', () => {
  test('builds one deb and one rpm named after the arch and version', async () => {
    const out = await pack('arm64', '1.2.3');
    expect(out.deb).toBe(join(dir, 'out', 'netschool_1.2.3_arm64.deb'));
    expect(out.rpm).toBe(join(dir, 'out', 'netschool-1.2.3-1.aarch64.rpm'));
    expect(builds.map((b) => b.kind).sort()).toEqual(['deb', 'rpm']);
    expect(requested).toEqual([{ version: '45.2.1', arch: 'arm64' }]);
    expect(byKind('deb').files.get('payload/opt/netschool/helper/netschool-helper')?.toString()).toBe(
      '\x7fELF helper arm64',
    );
    await expect(pack('ia32' as 'x64')).rejects.toThrow(/arch/);
  });

  test('payload layout and permissions match the helper layout', async () => {
    await pack();
    const deb = byKind('deb');
    const names = [...deb.files.keys()].filter((n) => n.startsWith('payload/')).map((n) => n.slice('payload'.length));
    const c = '/opt/netschool/companion';
    expect(names).toEqual(
      expect.arrayContaining([
        '/opt/netschool/helper/netschool-helper',
        '/opt/netschool/enroll',
        `${c}/netschool-companion`,
        `${c}/chrome-sandbox`,
        `${c}/libffmpeg.so`,
        `${c}/locales/en-US.pak`,
        `${c}/resources/app/package.json`,
        `${c}/resources/app/dist/main.cjs`,
        `${c}/resources/app/dist/enroll.mjs`,
        `${c}/resources/app/dist/renderer/status.html`,
      ]),
    );
    // Electron'ning o'zi emas, bizning nom; default app va sourcemap'lar paketga kirmaydi; koffi Windows'ga xos.
    expect(names).not.toContain(`${c}/electron`);
    expect(names).not.toContain(`${c}/resources/default_app.asar`);
    expect(names.some((n) => n.endsWith('.map'))).toBe(false);
    expect(names.some((n) => n.includes('node_modules'))).toBe(false);
    const m = (p: string) => deb.modes.get(p);
    expect(m('/opt/netschool/helper/netschool-helper')).toBe('0755');
    expect(m('/opt/netschool/enroll')).toBe('0755');
    expect(m(`${c}/netschool-companion`)).toBe('0755');
    expect(m(`${c}/chrome_crashpad_handler`)).toBe('0755');
    // group-writable bit olib tashlanadi; chrome-sandbox zip'da 0755 bo'lsa ham paketda aniq 4755.
    expect(m(`${c}/libffmpeg.so`)).toBe('0755');
    expect(m(`${c}/locales/en-US.pak`)).toBe('0644');
    expect(m(`${c}/chrome-sandbox`)).toBe('4755');
    expect(m(`${c}/resources/app/dist/main.cjs`)).toBe('0644');
    // Hech narsa world-writable emas.
    for (const mode of deb.modes.values()) expect(Number.parseInt(mode, 8) & 0o022).toBe(0);
  });

  test('the deb and rpm carry identical payloads', async () => {
    await pack();
    const payload = (c: Captured) =>
      [...c.files].filter(([n]) => n.startsWith('payload/')).map(([n, d]) => [n, d.toString('hex')]);
    expect(payload(byKind('rpm'))).toEqual(payload(byKind('deb')));
    expect(byKind('rpm').modes).toEqual(byKind('deb').modes);
  });

  test('the app bundle is a production build', async () => {
    await pack();
    const app = JSON.parse(text(byKind('deb'), 'payload/opt/netschool/companion/resources/app/package.json'));
    expect(app).toMatchObject({ main: 'dist/main.cjs' });
    writeFileSync(join(appDist, 'main.cjs'), 'const x = "NETSCHOOL_COMPANION_TEST_HIDDEN";');
    await expect(pack()).rejects.toThrow(/test build/);
  });

  test('the package refuses to build without a Linux helper', async () => {
    rmSync(join(helperDist, 'netschool-helper-linux-amd64'));
    await expect(pack('x64')).rejects.toThrow(/netschool-helper-linux-amd64/);
    writeFileSync(join(helperDist, 'netschool-helper-linux-amd64'), 'MZ windows');
    await expect(pack('x64')).rejects.toThrow(/helper/);
    // Boshqa OS'ning helper'i o'rniga qo'yilmaydi.
    writeFileSync(join(helperDist, 'netschool-helper-linux-amd64'), '\x7fELF ok');
    await expect(pack('x64')).resolves.toBeDefined();
  });

  // Windows bilan bir xil fuse holati: NODE_OPTIONS va --inspect o'chiq, RunAsNode yoqiq (enroll uchun).
  test('the Companion binary has the same fuses as Windows and keeps RunAsNode', async () => {
    await pack();
    const exe = byKind('deb').files.get('payload/opt/netschool/companion/netschool-companion') ?? Buffer.alloc(0);
    const at = exe.indexOf(Buffer.from(FUSE_SENTINEL)) + FUSE_SENTINEL.length;
    expect(exe.subarray(at + 2, at + 11).toString('latin1')).toBe('100000011');
    expect(exe.subarray(0, 4).toString('latin1')).toBe('\x7fELF');
    expect(exe.subarray(-5).toString('latin1')).toBe(' tail');
  });

  test('the enroll wrapper runs enroll.mjs through Electron as Node, as root', async () => {
    await pack();
    const sh = text(byKind('deb'), 'payload/opt/netschool/enroll');
    expect(sh.startsWith('#!/bin/sh\n')).toBe(true);
    expect(sh).toMatch(/id -u/);
    expect(sh).toContain(
      'ELECTRON_RUN_AS_NODE=1 exec /opt/netschool/companion/netschool-companion /opt/netschool/companion/resources/app/dist/enroll.mjs "$@"',
    );
  });

  test('deb control file', async () => {
    await pack('x64', '1.2.3');
    const control = text(byKind('deb'), 'DEBIAN/control');
    expect(control).toMatch(/^Package: netschool$/m);
    expect(control).toMatch(/^Version: 1\.2\.3$/m);
    expect(control).toMatch(/^Architecture: amd64$/m);
    expect(control).toMatch(/^Depends: .*libnss3/m);
    expect(control).toMatch(/^Installed-Size: \d+$/m);
    expect(control.endsWith('\n')).toBe(true);
    builds.length = 0;
    await pack('arm64');
    expect(text(byKind('deb'), 'DEBIAN/control')).toMatch(/^Architecture: arm64$/m);
  });

  test('rpm spec file', async () => {
    await pack('arm64', '1.2.3');
    const spec = text(byKind('rpm'), 'netschool.spec');
    expect(spec).toMatch(/^Name:\s+netschool$/m);
    expect(spec).toMatch(/^Version:\s+1\.2\.3$/m);
    expect(spec).toMatch(/^Release:\s+1$/m);
    expect(spec).toMatch(/^Requires:\s+.*nss/m);
    // Electron binarisini strip/brp tegmasin (fuse'lar buzilmasin) va avto-bog'liqliklar qo'shilmasin.
    expect(spec).toContain('AutoReqProv: no');
    expect(spec).toMatch(/__os_install_post\s+%\{nil\}/);
    expect(spec).toContain('%dir /opt/netschool');
    expect(spec).toContain('%attr(4755,root,root) /opt/netschool/companion/chrome-sandbox');
    expect(spec).toContain('%attr(0755,root,root) /opt/netschool/helper/netschool-helper');
  });

  test('postinst installs the helper from the layout path and keeps the sandbox setuid', async () => {
    await pack();
    for (const post of [text(byKind('deb'), 'DEBIAN/postinst'), text(byKind('rpm'), 'netschool.spec')]) {
      expect(post).toContain('/opt/netschool/helper/netschool-helper install --companion-dir /opt/netschool/companion');
      // systemd yo'q (konteyner) bo'lsa xizmatni yoqish o'tkazib yuboriladi, paket yarim holatda qolmaydi.
      expect(post).toContain('/run/systemd/system');
      expect(post).toMatch(/chmod 4755 \/opt\/netschool\/companion\/chrome-sandbox/);
      expect(post.indexOf('chmod 4755')).toBeGreaterThan(post.indexOf('install --companion-dir'));
      // helper xatosi yutilmaydi: rpm skripti `-e`siz ishlaydi, chiqish kodi oxirgi buyruqniki bo'lardi.
      expect(post).toMatch(/install --companion-dir \/opt\/netschool\/companion \|\| rc=\$\?/);
      expect(post.indexOf('exit $rc')).toBeGreaterThan(post.indexOf('chmod 4755'));
    }
    const postinst = text(byKind('deb'), 'DEBIAN/postinst');
    expect(postinst.startsWith('#!/bin/sh\nset -e\n')).toBe(true);
    expect(postinst).toMatch(/configure\)/);
  });

  // Yangilashda uninstall chaqirilsa helper.key va device.json o'chib, kompyuter hub'dan uzilardi.
  test('uninstall runs only on full removal, never on upgrade', async () => {
    await pack();
    const prerm = text(byKind('deb'), 'DEBIAN/prerm');
    expect(prerm.startsWith('#!/bin/sh\nset -e\n')).toBe(true);
    expect(prerm).toMatch(/case "\$1" in\n\s+remove\)/);
    expect(prerm).not.toMatch(/upgrade|deconfigure|failed-upgrade/);
    expect(prerm).toContain('/opt/netschool/helper/netschool-helper uninstall');
    const spec = text(byKind('rpm'), 'netschool.spec');
    const preun = spec.slice(spec.indexOf('%preun'));
    expect(preun).toMatch(/\[ "\$1" -eq 0 \]/);
    expect(preun.indexOf('uninstall')).toBeGreaterThan(preun.indexOf('"$1" -eq 0'));
    expect(spec.match(/netschool-helper uninstall/g)).toHaveLength(1);
    // postinst/prerm yo'qligida ham: deb'da boshqa maintainer skriptlari yo'q.
    expect([...byKind('deb').files.keys()].filter((n) => n.startsWith('DEBIAN/')).sort()).toEqual([
      'DEBIAN/control',
      'DEBIAN/postinst',
      'DEBIAN/prerm',
    ]);
  });

  test('maintainer scripts are executable in the deb', async () => {
    await pack();
    const deb = byKind('deb');
    expect(deb.modes.get('DEBIAN/postinst')).toBe('0755');
    expect(deb.modes.get('DEBIAN/prerm')).toBe('0755');
  });

  test('zip modes survive a write and read round trip', () => {
    const z = readZip(writeZip([{ name: 'a', data: Buffer.from('x'), mode: 0o4755 }]), { withModes: true });
    expect((z[0]?.mode ?? 0) & 0o7777).toBe(0o4755);
    // Rejimsiz yozuvlar (Windows paketi) oldingi baytlarni beradi: sha256 shu o'zgarishdan oldin olingan.
    const plain = writeZip([
      { name: 'a.txt', data: Buffer.from('hello'.repeat(100)) },
      { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 255]) },
    ]);
    expect(createHash('sha256').update(plain).digest('hex')).toBe(
      '4b7ce6751045acb9b6a8e29ddda8fe23b7e05315237d0078a1286056477b1333',
    );
    // Windows yo'li (rejim so'ralmaydi) o'zgarmaydi.
    expect(readZip(writeZip([{ name: 'a', data: Buffer.from('x'), mode: 0o755 }]))[0]).toEqual({
      name: 'a',
      data: Buffer.from('x'),
    });
  });

  // Havola yozuvi: rejimda tur bitlari bor (0o120777), ma'lumot — maqsad; oddiy fayl baytlari o'zgarmaydi.
  test('a symlink entry round-trips with its type bits and target', () => {
    const z = readZip(
      writeZip([
        { name: 'Versions/Current', data: Buffer.from('A'), mode: 0o120777 },
        { name: 'f', data: Buffer.from('x'), mode: 0o644 },
      ]),
      { withModes: true },
    );
    expect(z[0]).toEqual({ name: 'Versions/Current', data: Buffer.from('A'), mode: 0o120777 });
    expect(z[1]?.mode).toBe(0o100644);
  });

  test('updateZipOut writes the Companion-relative payload with the helper at the root', async () => {
    const out = join(dir, 'upd', 'linux.zip');
    const res = await packLinux({
      arch: 'x64',
      appDistDir: appDist,
      helperDistDir: helperDist,
      outDir: join(dir, 'out'),
      pkgVersion: '1.2.3',
      getElectronZip: async (o: { version: string; arch: string }) => fakeElectronZip(o.arch),
      build,
      updateZipOut: out,
    });
    expect(res).toMatchObject({ deb: expect.any(String), rpm: expect.any(String), updateZip: out });
    const z = new Map(readZip(readFileSync(out), { withModes: true }).map((e) => [e.name, e]));
    const mode = (n: string) => (z.get(n)?.mode ?? 0) & 0o7777;
    expect(z.get('netschool-helper')?.data.subarray(0, 4).toString('latin1')).toBe('\x7fELF');
    expect(mode('netschool-helper')).toBe(0o755);
    expect(mode('netschool-companion')).toBe(0o755);
    expect(mode('chrome-sandbox')).toBe(0o4755);
    expect(mode('resources/app/dist/main.cjs')).toBe(0o644);
    expect(mode('locales/en-US.pak')).toBe(0o644);
    expect([...z.keys()].some((n) => n.startsWith('/') || n.startsWith('opt/') || n === 'enroll')).toBe(false);
    expect(z.has('electron')).toBe(false);
    // `updateZipOut` berilmasa zip yozilmaydi va `updateZip` yo'q.
    expect((await pack()).updateZip).toBeUndefined();
  });
});
