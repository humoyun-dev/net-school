// Hub avtomatik yangilanishi (ADR 0032). Hub kompyuterida launchd (macOS) yoki systemd timer (Linux) har 5 daqiqada
// ishga tushiradi. main'da yangi commit bo'lsa, CI yashil va dars yo'q bo'lsa: baza zaxirasi, hubni qayta yig'ish
// (sog'lomlik tekshiruvi, yiqilsa oldingi commit'ga qaytish); kompyuter paketiga tegishli o'zgarish bo'lsa imzolangan
// reliz, hubga yuklash, hamma kompyuterlarga yangilanish va GitHub Release. Imzo kaliti shu kompyuterdan chiqmaydi.
// Parol va tokenlar log'ga yozilmaydi.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupsToPrune, ciJobs, ciVerdict, decide, needsPcRelease, releaseArtifacts } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const composeDir = join(root, 'infra', 'compose');
const stateDir = process.env.NETSCHOOL_AUTO_UPDATE_DIR ?? join(homedir(), '.netschool', 'auto-update');
const statePath = join(stateDir, 'state.json');
const logPath = join(stateDir, 'auto-update.log');
const lockDir = join(stateDir, 'lock');
const KEEP_BACKUPS = 10;
const HEALTH_TIMEOUT_MS = 180_000;
const LOCK_STALE_MS = 2 * 60 * 60 * 1000;
const MAX_RELEASE_ATTEMPTS = 3;
// `--dry-run`: faqat qarorni chiqaradi (hech narsa o'zgartirilmaydi, holat ham yozilmaydi).
const dryRun = process.argv.includes('--dry-run');

function log(msg) {
  appendFileSync(logPath, `${new Date().toISOString()} ${msg}\n`);
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: opts.cwd ?? root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  }).trim();
}

// COMPOSE_FILE (masalan `compose.yaml:compose.poc.yaml:compose.media.yaml`) launchd/systemd muhitidan olinadi.
const compose = (args) => run('docker', ['compose', ...args], { cwd: composeDir });
const sql = (query) =>
  compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'netschool', '-At', '-c', query]);

function readState() {
  return existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
}
function writeState(s) {
  writeFileSync(statePath, `${JSON.stringify(s, null, 2)}\n`);
}

function envValue(name) {
  const line = readFileSync(join(composeDir, '.env'), 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim() ?? null;
}

// Hub'ga shu kompyuterning o'zidan (127.0.0.1) ulanamiz, sertifikat PUBLIC_ORIGIN nomi bo'yicha tekshiriladi (TLS o'chirilmaydi).
function hubTls() {
  const origin = envValue('PUBLIC_ORIGIN');
  if (!origin) throw new Error("infra/compose/.env: PUBLIC_ORIGIN yo'q");
  const url = new URL(origin);
  const port = url.port || '443';
  const ca = join(composeDir, 'secrets', 'hub-ca.pem');
  return {
    origin: url.origin,
    args: ['--resolve', `${url.hostname}:${port}:127.0.0.1`, ...(existsSync(ca) ? ['--cacert', ca] : [])],
  };
}

function healthy() {
  const { origin, args } = hubTls();
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      if (
        run('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '5', ...args, `${origin}/healthz`]) === '200'
      )
        return true;
    } catch {}
    execFileSync('sleep', ['5']);
  }
  return false;
}

function backup(sha) {
  const dir = join(composeDir, 'secrets');
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const file = join(dir, `backup-netschool-auto-${stamp}-${sha.slice(0, 7)}.sql`);
  writeFileSync(file, compose(['exec', '-T', 'postgres', 'pg_dump', '-U', 'postgres', '-d', 'netschool']), {
    mode: 0o600,
  });
  if (!readFileSync(file, 'utf8').includes('PostgreSQL database dump complete')) throw new Error("zaxira to'liq emas");
  for (const old of backupsToPrune(readdirSync(dir), KEEP_BACKUPS)) rmSync(join(dir, old));
  return file;
}

// Yig'ish xatosi ham "sog'lom emas" hisoblanadi: orqaga qaytish ishlashi kerak.
function safeRebuild() {
  try {
    compose(['up', '-d', '--build']);
  } catch (err) {
    log(`yig'ish xatosi: ${err.message.split('\n')[0]}`);
    return false;
  }
  return healthy();
}

function deploy(prev, sha, state) {
  const file = backup(sha);
  log(`deploy ${prev.slice(0, 7)} -> ${sha.slice(0, 7)} (zaxira ${file.split('/').pop()})`);
  run('git', ['merge', '--ff-only', '-q', 'origin/main']);
  if (safeRebuild()) {
    log(`hub ${sha.slice(0, 7)} sog'lom`);
    return true;
  }
  // Yiqildi: oldingi commit'ga qaytamiz. Migratsiyalar faqat oldinga: qo'shimcha ustunlar eski kodga xalaqit bermaydi.
  log(`hub ${sha.slice(0, 7)} sog'lom emas: ${prev.slice(0, 7)} ga qaytilmoqda`);
  run('git', ['reset', '--hard', '-q', prev]);
  log(
    safeRebuild()
      ? `hub ${prev.slice(0, 7)} ga qaytdi`
      : `DIQQAT: ${prev.slice(0, 7)} ham sog'lom emas, qo'lda tekshiring`,
  );
  state.failedSha = sha;
  return false;
}

// Hub API (admin). Parol vaqtinchalik 0600 faylda, buyruq qatorida ham, log'da ham ko'rinmaydi.
function withHub(fn) {
  const { origin, args } = hubTls();
  const tmp = mkdtempSync(join(tmpdir(), 'ns-auto-'));
  const jar = join(tmp, 'cookies');
  const api = (method, path, extra = []) =>
    run('curl', [
      '-sS',
      '--fail-with-body',
      '-X',
      method,
      '-b',
      jar,
      '-c',
      jar,
      ...args,
      '-H',
      `Origin: ${origin}`,
      ...extra,
      `${origin}${path}`,
    ]);
  const json = (method, path, body) =>
    JSON.parse(
      api(method, path, [
        '-H',
        'Content-Type: application/json',
        '-H',
        `Idempotency-Key: ${randomUUID()}`,
        '--data',
        JSON.stringify(body),
      ]) || 'null',
    );
  try {
    const login = join(tmp, 'login.json');
    const password = readFileSync(join(composeDir, 'secrets', 'admin_password'), 'utf8').trim();
    writeFileSync(login, JSON.stringify({ username: process.env.NETSCHOOL_ADMIN_USER ?? 'admin', password }), {
      mode: 0o600,
    });
    api('POST', '/api/v1/auth/login', [
      '-H',
      'Content-Type: application/json',
      '--data',
      `@${login}`,
      '-o',
      '/dev/null',
    ]);
    rmSync(login);
    return fn({ api, json });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function publishToHub({ nsu, version }) {
  return withHub(({ api, json }) => {
    const name = nsu.split('/').pop();
    const pkg = JSON.parse(
      api('POST', `/api/v1/software/packages?name=NetSchool&version=${encodeURIComponent(version)}&fileName=${name}`, [
        '-H',
        'Content-Type: application/octet-stream',
        '--data-binary',
        `@${nsu}`,
      ]),
    );
    // Yangi versiya eskisini almashtiradi: kutilayotgan eski NetSchool yangilanishlari bekor qilinadi.
    for (const a of JSON.parse(api('GET', '/api/v1/software/actions')).actions)
      if (a.type === 'update' && a.packageName === 'NetSchool' && ['running', 'paused'].includes(a.status))
        json('POST', `/api/v1/software/actions/${a.id}/cancel`, {});
    const req = { type: 'update', packageId: pkg.id, scope: { kind: 'organization' }, batchSize: 50 };
    const { deviceCount } = json('POST', '/api/v1/software/actions/preview', req);
    if (deviceCount === 0) return `paket ${version} yuklandi, kompyuter yo'q`;
    json('POST', '/api/v1/software/actions', { ...req, confirmDeviceCount: deviceCount });
    return `paket ${version} yuklandi, ${deviceCount} ta kompyuterga yangilanish navbatda`;
  });
}

function release(state) {
  const r = state.release;
  r.attempts = (r.attempts ?? 0) + 1;
  writeState(state);
  run('pnpm', ['install', '--frozen-lockfile']);
  const out = run('pnpm', ['release']);
  const art = releaseArtifacts(out);
  if (!art) throw new Error('reliz chiqishidan paket topilmadi');
  log(publishToHub(art));
  try {
    const notes = run('git', ['log', '--oneline', '--no-merges', `${r.base}..${r.sha}`]).slice(0, 20_000);
    run('gh', [
      'release',
      'create',
      `netschool-${art.version}`,
      art.nsu,
      art.zip,
      '--target',
      r.sha,
      '--title',
      `NetSchool ${art.version}`,
      '--notes',
      `Avtomatik reliz (ADR 0032).\n\n${notes}`,
    ]);
    log(`GitHub Release netschool-${art.version}`);
  } catch (err) {
    log(`GitHub Release chiqmadi (hub va kompyuterlar yangilandi): ${err.message.split('\n')[0]}`);
  }
  delete state.release;
}

function lock() {
  try {
    mkdirSync(lockDir);
    return true;
  } catch {
    if (Date.now() - statSync(lockDir).mtimeMs < LOCK_STALE_MS) return false;
    log('eskirgan qulf olib tashlandi');
    rmSync(lockDir, { recursive: true, force: true });
    mkdirSync(lockDir);
    return true;
  }
}

function cycle() {
  const state = readState();
  run('git', ['fetch', '--no-tags', '-q', 'origin', 'main']);
  const head = run('git', ['rev-parse', 'HEAD']);
  const remote = run('git', ['rev-parse', 'origin/main']);
  let verdict = { action: 'idle', reason: 'up_to_date' };
  if (head !== remote) {
    let fastForward = true;
    try {
      run('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
    } catch {
      fastForward = false;
    }
    const runs = JSON.parse(
      run('gh', [
        'api',
        `repos/{owner}/{repo}/commits/${remote}/check-runs?per_page=100`,
        '-q',
        '.check_runs | map({name, status, conclusion})',
      ]),
    );
    verdict = decide({
      head,
      remote,
      branch: run('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
      dirty: run('git', ['status', '--porcelain', '--untracked-files=no']) !== '',
      fastForward,
      failedSha: state.failedSha ?? null,
      ci: ciVerdict(runs, ciJobs(run('git', ['show', 'origin/main:.github/workflows/ci.yml']))),
      activeLessons: Number(sql("select count(*) from lessons where status = 'active'")),
    });
  }
  // Har kutish sababi bir marta yoziladi (har 5 daqiqada bir xil qator log'ni to'ldirmasin).
  const key = `${verdict.reason}@${remote.slice(0, 7)}`;
  if (verdict.action === 'wait' && state.lastWait !== key) log(`kutilmoqda: ${verdict.reason} (${remote.slice(0, 7)})`);
  state.lastWait = verdict.action === 'wait' ? key : undefined;
  if (dryRun) {
    console.log(`${verdict.action}: ${verdict.reason} (HEAD ${head.slice(0, 7)}, origin/main ${remote.slice(0, 7)})`);
    return;
  }

  if (verdict.action === 'deploy') {
    const base = state.release?.base ?? head;
    if (deploy(head, remote, state)) {
      state.deployed = remote;
      const changed = run('git', ['diff', '--name-only', `${base}..${remote}`])
        .split('\n')
        .filter(Boolean);
      if (needsPcRelease(changed)) state.release = { base, sha: remote, attempts: 0 };
    }
    writeState(state);
  }

  const r = state.release;
  if (r && r.sha === run('git', ['rev-parse', 'HEAD']) && (r.attempts ?? 0) < MAX_RELEASE_ATTEMPTS) {
    try {
      release(state);
    } catch (err) {
      log(`reliz yiqildi (${r.attempts}/${MAX_RELEASE_ATTEMPTS}): ${err.message.split('\n')[0]}`);
    }
    writeState(state);
  }
  writeState(state);
}

mkdirSync(stateDir, { recursive: true, mode: 0o700 });
if (lock()) {
  try {
    cycle();
  } catch (err) {
    log(`xato: ${err.message.split('\n')[0]}`);
    process.exitCode = 1;
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}
