import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { HubClient, HubError } from '../core/hub-client.ts';
import { RequestSigner } from '../core/identity.ts';
import { enrollmentExists, loadEnrollment, machineDir } from '../core/machine-store.ts';
import { runSetup, type SetupArgs, type SetupPorts } from '../core/setup.ts';
import { runEnrollCli } from './enroll.ts';

const USAGE =
  'usage: setup --hub <https-origin> [--token <token>] [--ca <pem-file>] [--no-meshagent] [--quiet]\n  token may also come from NETSCHOOL_ENROLL_TOKEN';
const MAX_AGENT_BYTES = 64 * 1024 * 1024;
const MESH_AGENT_SERVICE = 'Mesh Agent';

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

// Argumentlar massivi bilan (shell yo'q): foydalanuvchi qiymati buyruq qatoriga qo'shilmaydi.
const exitsZero = (file: string, args: string[]) =>
  new Promise<boolean>((resolve) => execFile(file, args, { windowsHide: true }, (err) => resolve(!err)));
const mustSucceed = async (file: string, args: string[]) => {
  if (!(await exitsZero(file, args))) throw new Error(`${file} failed`);
};

const bindOutcome: Record<string, 'not_found' | 'ambiguous' | 'error'> = {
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
  const ports: SetupPorts = {
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    // `net session` faqat administratorda 0 qaytaradi.
    isAdmin: () => exitsZero('net', ['session']),
    trustCa: (ca) => mustSucceed('certutil', ['-addstore', '-f', 'Root', ca]),
    isEnrolled: () => enrollmentExists(dir),
    enroll: ({ hub, token, ca }) =>
      runEnrollCli(['--hub', hub, '--token', token, ...(ca ? ['--ca', ca] : [])], env, { out: log, err }),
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
        await rm(folder, { recursive: true, force: true });
        throw e;
      } finally {
        hub.close();
      }
    },
    // TODO(real PC): `-fullinstall` bayrog'i haqiqiy Windows'da tasdiqlanishi kerak (runbook).
    installMeshAgent: (path) => mustSucceed(path, ['-fullinstall']),
    deleteFile: (path) => rm(dirname(path), { recursive: true, force: true }),
    autoBind: async () => {
      const hub = signedHub();
      try {
        await hub.json('POST', '/api/v1/device/mesh-binding/auto', undefined, z.object({ meshNodeId: z.string() }));
        return 'bound';
      } catch (e) {
        if (e instanceof HubError && e.status === 409 && e.code && e.code in bindOutcome) {
          const result = bindOutcome[e.code] as 'not_found' | 'ambiguous' | 'error';
          if (e.code === 'device_bound_elsewhere') err("bu MeshAgent tuguni boshqa qurilmaga bog'langan");
          return result;
        }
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

// `node dist/setup.mjs ...` sifatida to'g'ridan-to'g'ri ishga tushganda.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSetupCli(process.argv.slice(2), process.env, {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
}
