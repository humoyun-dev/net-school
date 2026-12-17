import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { helperCli } from '../core/helper.ts';
import { HubClient, HubError } from '../core/hub-client.ts';
import { RequestSigner } from '../core/identity.ts';
import { enrollmentExists, loadEnrollment, machineDir } from '../core/machine-store.ts';
import { type BindResult, runSetup, type SetupArgs, type SetupPorts } from '../core/setup.ts';
import { packagedHelperExe, runEnrollCli } from './enroll.ts';

const USAGE =
  'usage: setup --hub <https-origin> [--token <token>] [--ca <pem-file>] [--no-meshagent] [--quiet]\n  token may also come from NETSCHOOL_ENROLL_TOKEN';
const MAX_AGENT_BYTES = 64 * 1024 * 1024;
const MESH_AGENT_SERVICE = 'Mesh Agent';
// native/helper/internal/service: Windows xizmat nomi.
const HELPER_SERVICE = 'NetSchoolHelper';
// O'rnatuvchilar (MeshAgent, helper) osilib qolsa setup abadiy kutmasin.
const INSTALL_TIMEOUT_MS = 5 * 60_000;

function parseArgs(argv: string[], env: NodeJS.ProcessEnv): SetupArgs | string {
  const args: SetupArgs = { hub: '', noMeshAgent: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--no-meshagent') args.noMeshAgent = true;
    else if (flag === '--quiet') args.quiet = true;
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

// Administrator terminali yoki GPO `C:\Windows\System32` da ishga tushadi: nisbiy `--ca` joriy katalogda
// topilmasa, setup.cmd yonidagi paket katalogidan olinadi. Mutlaq yo'l va mavjud nisbiy yo'l o'zgarmaydi.
export function resolveCaPath(
  ca: string,
  pkgDir: string,
  exists: (path: string) => boolean = existsSync,
): { path: string } | { tried: string[] } {
  if (isAbsolute(ca) || exists(ca)) return { path: ca };
  const fallback = join(pkgDir, ca);
  return exists(fallback) ? { path: fallback } : { tried: [resolve(ca), fallback] };
}

// Argumentlar massivi bilan (shell yo'q): foydalanuvchi qiymati buyruq qatoriga qo'shilmaydi.
const exitsZero = (file: string, args: string[]) =>
  new Promise<boolean>((resolve) =>
    execFile(file, args, { windowsHide: true, timeout: INSTALL_TIMEOUT_MS }, (err) => resolve(!err)),
  );
const mustSucceed = async (file: string, args: string[]) => {
  if (!(await exitsZero(file, args))) throw new Error(`${file} failed`);
};

const bindOutcome: Record<string, BindResult> = {
  mesh_node_not_found: 'not_found',
  mesh_node_ambiguous: 'ambiguous',
  device_bound_elsewhere: 'error',
};

function realPorts(args: SetupArgs, env: NodeJS.ProcessEnv, out: (l: string) => void, err: (l: string) => void) {
  // --quiet: faqat xatolar chiqadi.
  const log = (line: string) => {
    if (!args.quiet) out(line);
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
  const caFile = (ca: string) => resolveCaPath(ca, packageDir(import.meta.url));
  const ports: SetupPorts = {
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    // `net session` faqat administratorda 0 qaytaradi.
    isAdmin: () => exitsZero('net', ['session']),
    trustCa: async (ca) => {
      const found = caFile(ca);
      if ('tried' in found) {
        err(`CA fayli topilmadi, tekshirilgan yo'llar: ${found.tried.join(' ; ')}`);
        throw new Error('CA file not found');
      }
      await mustSucceed('certutil', ['-addstore', '-f', 'Root', found.path]);
    },
    isEnrolled: () => enrollmentExists(dir),
    enroll: ({ hub, token, ca }) => {
      const found = ca ? caFile(ca) : null;
      const caPath = found && 'path' in found ? found.path : ca;
      return runEnrollCli(['--hub', hub, '--token', token, ...(caPath ? ['--ca', caPath] : [])], env, {
        out: log,
        err,
      });
    },
    helperInstalled: () => exitsZero('sc', ['query', HELPER_SERVICE]),
    configureHelper: async () => {
      const enrollment = loadEnrollment(dir);
      if (!enrollment) throw new Error('this computer is not enrolled');
      await helperCli({ exe: helperExe, ca: enrollment.ca, rotate: false }).setHub(
        enrollment.config.hubOrigin,
        enrollment.config.deviceId,
      );
    },
    // enroll.cmd bilan bir xil: `netschool-helper install --companion-dir <paket katalogi>`.
    installHelper: () => mustSucceed(helperExe, ['install', '--companion-dir', dirname(helperExe)]),
    // TODO(real PC): xizmat nomi ("Mesh Agent") haqiqiy Windows kompyuterda tasdiqlanishi kerak (runbook).
    meshAgentInstalled: () => exitsZero('sc', ['query', MESH_AGENT_SERVICE]),
    downloadMeshAgent: async (arch) => {
      const hub = signedHub();
      // Fayl uchun alohida vaqtinchalik katalog: tugagach butunlay o'chiriladi.
      const folder = mkdtempSync(join(tmpdir(), 'netschool-meshagent-'));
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
        if (e instanceof HubError && e.status === 409 && e.code && Object.hasOwn(bindOutcome, e.code)) {
          if (e.code === 'device_bound_elsewhere') err("bu MeshAgent tuguni boshqa qurilmaga bog'langan");
          return bindOutcome[e.code] as BindResult;
        }
        // Tarmoq, TLS, timeout va 5xx — vaqtinchalik: core qayta uradi (xabar oxirida).
        if (e instanceof HubError && (e.kind !== 'http' || (e.status ?? 0) >= 500)) return 'unreachable';
        err(`avtomatik bog'lash so'rovi xato berdi (${e instanceof HubError ? (e.code ?? e.kind) : "noma'lum"})`);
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
