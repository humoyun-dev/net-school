import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { childEnv, HelperError, helperCli } from '../core/helper.ts';
import { HubClient, HubError } from '../core/hub-client.ts';
import { RequestSigner } from '../core/identity.ts';
import { enrollmentExists, loadEnrollment, machineDir } from '../core/machine-store.ts';
import { type BindResult, runSetup, type SetupArgs, type SetupPorts } from '../core/setup.ts';
import { packagedHelperExe, runEnrollCli } from './enroll.ts';

const USAGE = [
  'usage: setup --hub <https-origin> [--token <token>] [--ca <pem-file>] [--no-meshagent] [--force] [--quiet]',
  '  token may also come from NETSCHOOL_ENROLL_TOKEN',
  "  --force: mahalliy holat eskirgan bo'lsa ro'yxatdan o'tish va helper o'rnatishni qayta bajaradi (token kerak)",
  'chiqish kodlari:',
  '  0  hammasi tayyor',
  "  1  bog'lash qo'lda kerak (qolgani tayyor): panelda Bog'lash",
  "  2  noto'g'ri foydalanish yoki administrator emas",
  "  3  hub, TLS yoki tarmoq xatosi (hub band, --ca qo'shilmadi ham)",
  "  4  token rad etildi yoki kompyuter hubda allaqachon ro'yxatdan o'tgan",
  "  5  MeshAgent olinmadi yoki o'rnatilmadi",
  "  6  NetSchool xizmati (helper) o'rnatilmadi",
].join('\n');
const MAX_AGENT_BYTES = 64 * 1024 * 1024;
const MESH_AGENT_SERVICE = 'Mesh Agent';
// native/helper/internal/service: Windows xizmat nomi.
const HELPER_SERVICE = 'NetSchoolHelper';
// O'rnatuvchilar (MeshAgent, helper) osilib qolsa setup abadiy kutmasin.
const INSTALL_TIMEOUT_MS = 5 * 60_000;

function parseArgs(argv: string[], env: NodeJS.ProcessEnv): SetupArgs | string {
  const args: SetupArgs = { hub: '', noMeshAgent: false, quiet: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--no-meshagent') args.noMeshAgent = true;
    else if (flag === '--quiet') args.quiet = true;
    else if (flag === '--force') args.force = true;
    else if (flag === '--hub' || flag === '--ca' || flag === '--token') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) return `${flag} needs a value`;
      if (flag === '--hub') args.hub = value;
      else args[flag.slice(2) as 'ca' | 'token'] = value;
    } else return `unknown argument: ${flag}`;
  }
  // trim: cmd.exe `set X=... &&` qiymat oxiriga bo'sh joy qo'shadi.
  const token = (args.token ?? env.NETSCHOOL_ENROLL_TOKEN)?.trim();
  if (token) args.token = token;
  if (!args.hub) return '--hub is required';
  if (!args.hub.startsWith('https://')) return 'the hub address must be an https origin';
  return args;
}

// Paketdagi joylashuv: <paket>/resources/app/dist/setup.mjs → <paket> (setup.cmd shu yerda).
const packageDir = (moduleUrl: string) => join(dirname(fileURLToPath(moduleUrl)), '..', '..', '..');

// Administrator terminali yoki GPO `C:\Windows\System32` da ishga tushadi. Nisbiy `--ca` avval setup.cmd turgan
// paket papkasidan olinadi (administrator yozadigan papka); joriy papka faqat zaxira: o'quvchi yoza oladigan joriy
// papkadagi qo'yilgan `hub-ca.pem` ishonchli ildizga aylanmasin. Mutlaq yo'l o'zgarmaydi.
export function resolveCaPath(
  ca: string,
  pkgDir: string,
  exists: (path: string) => boolean = existsSync,
): { path: string } | { tried: string[] } {
  if (isAbsolute(ca)) return { path: ca };
  const inPackage = join(pkgDir, ca);
  if (exists(inPackage)) return { path: inPackage };
  return exists(ca) ? { path: ca } : { tried: [inPackage, resolve(ca)] };
}

const TAIL_LINES = 20;
// Bola jarayon: shell yo'q, muhit tozalangan; xatoda stderr (certutil kabilar stdout'ga yozadi) oxirgi qatorlari qaytadi.
function runChild(file: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ ok: boolean; output: string }>((done) =>
    execFile(
      file,
      args,
      { windowsHide: true, timeout: INSTALL_TIMEOUT_MS, env: childEnv(env), encoding: 'utf8' },
      (error, stdout, stderr) =>
        done({
          ok: !error,
          output: (stderr.trim() || stdout.trim()).split(/\r?\n/).slice(-TAIL_LINES).join('\n'),
        }),
    ),
  );
}

// Hub xato konvertidagi `error.reason` bo'yicha (`code` doim `conflict`).
const bindOutcome: Record<string, BindResult> = {
  mesh_node_not_found: 'not_found',
  mesh_node_ambiguous: 'ambiguous',
  device_bound_elsewhere: 'error',
};

// pkgDir: paket papkasi (testlar vaqtinchalik papka beradi).
export function realPorts(
  args: SetupArgs,
  env: NodeJS.ProcessEnv,
  out: (l: string) => void,
  err: (l: string) => void,
  pkgDir = packageDir(import.meta.url),
) {
  // --quiet: faqat xatolar chiqadi.
  const log = (line: string) => {
    if (!args.quiet) out(line);
  };
  // Argumentlar massivi bilan (shell yo'q): foydalanuvchi qiymati buyruq qatoriga qo'shilmaydi.
  const exitsZero = async (file: string, a: string[]) => (await runChild(file, a, env)).ok;
  // Xato chiqishi --quiet'da ham chiqadi: GPO jurnalida sabab ko'rinsin.
  const mustSucceed = async (file: string, a: string[]) => {
    const r = await runChild(file, a, env);
    if (r.ok) return;
    err(`${basename(file)} xato bilan tugadi${r.output ? `:\n${r.output}` : ''}`);
    throw new Error(`${file} failed`);
  };
  // enroll CLI bilan bir xil katalog (administrator muhiti).
  const dir = machineDir(process.platform, env, { allowOverride: true });
  // Qurilma imzosi bilan hub klienti (main.ts kabi): saqlangan CA bilan, TLS tekshiruvi o'chirilmaydi.
  const signedHub = () => {
    const enrollment = loadEnrollment(dir);
    if (!enrollment) throw new Error('this computer is not enrolled');
    return new HubClient({
      origin: enrollment.config.hubOrigin,
      ca: enrollment.ca,
      signer: new RequestSigner(enrollment.identity),
    });
  };
  const helperExe = packagedHelperExe(import.meta.url);
  const caFile = (ca: string) => resolveCaPath(ca, pkgDir);
  const ports: SetupPorts = {
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    // `net session` faqat administratorda 0 qaytaradi.
    isAdmin: () => exitsZero('net', ['session']),
    trustCa: async (ca) => {
      const found = caFile(ca);
      if ('tried' in found) {
        err(
          `CA fayli topilmadi (setup.cmd yonidagi hub-ca.pem kutiladi), tekshirilgan yo'llar: ${found.tried.join(' ; ')}`,
        );
        throw new Error('CA file not found');
      }
      await mustSucceed('certutil', ['-addstore', '-f', 'Root', found.path]);
    },
    isEnrolled: () => enrollmentExists(dir),
    // Buzilgan holat (kalit yo'q, device.json mos emas) bu yerda yiqilmaydi: helper qadami uni kod 6 bilan xabar qiladi.
    enrolledHub: () => {
      try {
        return loadEnrollment(dir)?.config.hubOrigin ?? null;
      } catch {
        return null;
      }
    },
    hubAccepts: async () => {
      let hub: HubClient;
      try {
        hub = signedHub();
      } catch {
        return 'unknown';
      }
      try {
        await hub.json('POST', '/api/v1/device/heartbeat', {}, null);
        return 'ok';
      } catch (e) {
        return e instanceof HubError && e.kind === 'http' && e.status === 401 ? 'rejected' : 'unknown';
      } finally {
        hub.close();
      }
    },
    enroll: ({ hub, token, ca, force }) => {
      const found = ca ? caFile(ca) : null;
      const caPath = found && 'path' in found ? found.path : ca;
      const flags = [...(caPath ? ['--ca', caPath] : []), ...(force ? ['--force'] : [])];
      return runEnrollCli(['--hub', hub, '--token', token, ...flags], env, {
        out: log,
        err,
      });
    },
    helperInstalled: () => exitsZero('sc', ['query', HELPER_SERVICE]),
    configureHelper: async () => {
      const enrollment = loadEnrollment(dir);
      if (!enrollment) throw new Error('this computer is not enrolled');
      try {
        await helperCli({ exe: helperExe, ca: enrollment.ca, rotate: false }).setHub(
          enrollment.config.hubOrigin,
          enrollment.config.deviceId,
        );
      } catch (e) {
        if (e instanceof HelperError) err(e.message);
        throw e;
      }
    },
    // enroll.cmd bilan bir xil: `netschool-helper install --companion-dir <paket katalogi>`.
    installHelper: () => mustSucceed(helperExe, ['install', '--companion-dir', dirname(helperExe)]),
    // TODO(real PC): xizmat nomi ("Mesh Agent") haqiqiy Windows kompyuterda tasdiqlanishi kerak (runbook).
    meshAgentInstalled: () => exitsZero('sc', ['query', MESH_AGENT_SERVICE]),
    downloadMeshAgent: async (arch) => {
      const hub = signedHub();
      // Faqat administrator yoza oladigan paket papkasi ichida, har ishga tushirishda yangi papka: AppLocker
      // (`%ProgramFiles%` ruxsat) bloklamaydi va oddiy foydalanuvchi jarayoni faylni almashtira olmaydi.
      let folder: string;
      try {
        folder = mkdtempSync(join(pkgDir, 'meshagent-'));
      } catch {
        hub.close();
        err(`MeshAgent uchun paket papkasida vaqtinchalik papka yaratib bo'lmadi: ${pkgDir}`);
        throw new Error('cannot stage the installer');
      }
      const to = join(folder, 'meshagent.exe');
      try {
        await hub.download(`/api/v1/device/mesh-agent?arch=${arch}`, to, MAX_AGENT_BYTES);
        return to;
      } catch (e) {
        await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        throw e;
      } finally {
        hub.close();
      }
    },
    // TODO(real PC): `-fullinstall` bayrog'i haqiqiy Windows'da tasdiqlanishi kerak (runbook).
    installMeshAgent: (path) => mustSucceed(path, ['-fullinstall']),
    deleteFile: (path) => rm(dirname(path), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    autoBind: async () => {
      const hub = signedHub();
      try {
        await hub.json('POST', '/api/v1/device/mesh-binding/auto', undefined, z.object({ meshNodeId: z.string() }));
        return 'bound';
      } catch (e) {
        if (e instanceof HubError && e.status === 409 && e.reason && Object.hasOwn(bindOutcome, e.reason)) {
          if (e.reason === 'device_bound_elsewhere') err("bu MeshAgent tuguni boshqa qurilmaga bog'langan");
          return bindOutcome[e.reason] as BindResult;
        }
        // Tarmoq, TLS, timeout, 5xx va 429 (hub band) — vaqtinchalik: core qayta uradi (xabar oxirida).
        if (e instanceof HubError && (e.kind !== 'http' || (e.status ?? 0) >= 500 || e.status === 429))
          return 'unreachable';
        err(
          `avtomatik bog'lash so'rovi xato berdi (${e instanceof HubError ? [e.code ?? e.kind, e.reason].filter(Boolean).join(' ') : "noma'lum"})`,
        );
        return 'error';
      } finally {
        hub.close();
      }
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log,
    err,
  };
  return ports;
}

// Token hech qachon chiqarilmaydi.
export async function runSetupCli(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: { out(line: string): void; err(line: string): void },
  ports?: SetupPorts,
): Promise<number> {
  const parsed = parseArgs(argv, env);
  if (typeof parsed === 'string') {
    io.err(`${parsed}\n${USAGE}`);
    return 2;
  }
  return runSetup(parsed, ports ?? realPorts(parsed, env, io.out, io.err));
}
