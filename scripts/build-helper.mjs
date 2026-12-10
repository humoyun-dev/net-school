// OS helper'ni windows/linux/darwin × amd64/arm64 uchun yig'adi: native/helper/dist/netschool-helper-<os>-<arch>[.exe].
// NETSCHOOL_HELPER_OSES va NETSCHOOL_HELPER_ARCHES (vergul bilan) to'plamni toraytiradi.
// Versiya `git describe --tags --always --dirty` dan olinadi va ldflags orqali binary'ga yoziladi.
// macOS, Linux va Windows'da ishlaydi (Go cross-compile; CGO yo'q).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { targets } from './helper/targets.mjs';

const TARGETS = targets(process.env.NETSCHOOL_HELPER_OSES?.split(','), process.env.NETSCHOOL_HELPER_ARCHES?.split(','));
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const helperDir = join(root, 'native', 'helper');
const distDir = join(helperDir, 'dist');

function gitVersion() {
  const r = spawnSync('git', ['describe', '--tags', '--always', '--dirty'], { cwd: root, encoding: 'utf8' });
  const v = r.status === 0 ? r.stdout.trim() : '';
  return v || 'dev';
}

function modulePath() {
  const m = /^module\s+(\S+)/m.exec(readFileSync(join(helperDir, 'go.mod'), 'utf8'));
  if (!m) throw new Error('native/helper/go.mod: module yo`li topilmadi');
  return m[1];
}

const version = process.env.NETSCHOOL_HELPER_VERSION || gitVersion();
// Reliz skripti (scripts/release.mjs) beradi; berilmasa helper o'zini yangilay olmaydi.
const stamps = [
  ['internal/version.Version', version],
  ['internal/update.PublicKey', process.env.NETSCHOOL_UPDATE_PUBLIC_KEY],
  ['internal/update.Sequence', process.env.NETSCHOOL_UPDATE_SEQUENCE],
];
const ldflags = `-s -w ${stamps
  .filter(([, value]) => value)
  .map(([name, value]) => `-X ${modulePath()}/${name}=${value}`)
  .join(' ')}`;
const hasGo = spawnSync('go', ['version']).status === 0;
mkdirSync(distDir, { recursive: true });

for (const { goos, goarch, name } of TARGETS) {
  const out = join('dist', name);
  console.log(`build ${out} (${version})`);
  const args = ['build', '-buildvcs=false', '-trimpath', '-ldflags', ldflags, '-o', out, './cmd/netschool-helper'];
  const target = { GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' };
  // Go o'rnatilmagan bo'lsa rasmiy konteyner bilan.
  const r = hasGo
    ? spawnSync('go', args, { cwd: helperDir, stdio: 'inherit', env: { ...process.env, ...target } })
    : spawnSync(
        'docker',
        [
          'run',
          '--rm',
          ...['-v', `${root}:/repo`, '-v', 'netschool-gomod:/go/pkg/mod', '-w', '/repo/native/helper'],
          ...Object.entries(target).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
          'golang:1.26',
          'go',
          ...args.map((a) => a.replaceAll('\\', '/')),
        ],
        { stdio: 'inherit' },
      );
  if (r.error) {
    console.error(`go yoki docker ishga tushmadi: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) process.exit(r.status ?? 1);
}
