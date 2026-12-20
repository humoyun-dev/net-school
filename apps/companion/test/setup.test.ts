import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCert } from '@netschool/test-support';
import { afterEach, describe, expect, test } from 'vitest';
import { realPorts, resolveCaPath, runSetupCli } from '../src/cli/setup.ts';
import { childEnv } from '../src/core/helper.ts';
import { HubError } from '../src/core/hub-client.ts';
import { generateDeviceKey } from '../src/core/identity.ts';
import { saveEnrollment } from '../src/core/machine-store.ts';
import { BIND_ATTEMPTS, BIND_INTERVAL_MS, type BindResult, runSetup, type SetupPorts } from '../src/core/setup.ts';

const args = { hub: 'https://hub.school.lan', token: 'nsk_x', noMeshAgent: false, quiet: false, force: false };

function fake(over: Partial<SetupPorts> = {}, binds: BindResult[] = ['bound']) {
  const calls: string[] = [];
  const lines: string[] = [];
  const errs: string[] = [];
  const sleeps: number[] = [];
  let bindIndex = 0;
  const ports: SetupPorts = {
    arch: 'x64',
    isAdmin: async () => {
      calls.push('isAdmin');
      return true;
    },
    trustCa: async () => void calls.push('trustCa'),
    isEnrolled: () => {
      calls.push('isEnrolled');
      return false;
    },
    enrolledHub: () => null,
    hubAccepts: async () => {
      calls.push('hubAccepts');
      return 'ok';
    },
    enroll: async () => {
      calls.push('enroll');
      return 0;
    },
    helperInstalled: async () => {
      calls.push('helperInstalled');
      return false;
    },
    configureHelper: async () => void calls.push('configureHelper'),
    installHelper: async () => void calls.push('installHelper'),
    meshAgentInstalled: async () => {
      calls.push('meshAgentInstalled');
      return false;
    },
    downloadMeshAgent: async () => {
      calls.push('download');
      return '/tmp/agent.exe';
    },
    installMeshAgent: async () => void calls.push('install'),
    deleteFile: async () => void calls.push('delete'),
    autoBind: async () => {
      calls.push('autoBind');
      return binds[Math.min(bindIndex++, binds.length - 1)] as BindResult;
    },
    sleep: async (ms) => void sleeps.push(ms),
    log: (l) => lines.push(l),
    err: (l) => errs.push(l),
    ...over,
  };
  return { ports, calls, lines, errs, sleeps };
}

describe('runSetup', () => {
  test('(a) full path exits 0 with the steps in order', async () => {
    const f = fake();
    expect(await runSetup({ ...args, ca: 'ca.pem' }, f.ports)).toBe(0);
    expect(f.calls.filter((c) => c !== 'isEnrolled' && c !== 'meshAgentInstalled')).toEqual([
      'isAdmin',
      'trustCa',
      'enroll',
      'installHelper',
      'download',
      'install',
      'delete',
      'autoBind',
    ]);
    expect(f.errs).toEqual([]);
  });

  test('(b) not an administrator: exit 2 and nothing else runs', async () => {
    const f = fake({ isAdmin: async () => false });
    expect(await runSetup(args, f.ports)).toBe(2);
    expect(f.calls).toEqual([]);
  });

  test('(c) no --ca: the CA is not trusted', async () => {
    const f = fake();
    await runSetup(args, f.ports);
    expect(f.calls).not.toContain('trustCa');
  });

  test('(d) already enrolled: no enroll, MeshAgent and binding continue, token not needed', async () => {
    const f = fake({ isEnrolled: () => true });
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(0);
    expect(f.calls).not.toContain('enroll');
    expect(f.calls).toContain('install');
    expect(f.calls).toContain('autoBind');
  });

  test('enrolled but the hub no longer knows the computer (retired): exit 4, nothing else runs', async () => {
    const f = fake({ isEnrolled: () => true, helperInstalled: async () => true, hubAccepts: async () => 'rejected' });
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(4);
    expect(f.errs.join('\n')).toContain('--force');
    expect(f.calls).not.toContain('helperInstalled');
    expect(f.calls).not.toContain('autoBind');
  });

  test('enrolled and the hub cannot be checked: warn and continue', async () => {
    const f = fake({ isEnrolled: () => true, hubAccepts: async () => 'unknown' });
    expect(await runSetup({ ...args, token: undefined, noMeshAgent: true }, f.ports)).toBe(0);
    expect(f.errs.join('\n')).toContain('tekshirib bo');
  });

  test('a fresh enrollment does not check the stored enrollment', async () => {
    const f = fake();
    await runSetup(args, f.ports);
    expect(f.calls).not.toContain('hubAccepts');
  });

  test('enrolled and the helper is installed: no helper install call', async () => {
    const f = fake({
      isEnrolled: () => true,
      helperInstalled: async () => true,
    });
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(0);
    expect(f.calls).not.toContain('installHelper');
    expect(f.calls).not.toContain('configureHelper');
    expect(f.calls).toContain('autoBind');
  });

  test('enrolled and the helper is missing: configure, then install, before MeshAgent', async () => {
    const f = fake({ isEnrolled: () => true });
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(0);
    const order = f.calls.filter((c) => ['configureHelper', 'installHelper', 'download'].includes(c));
    expect(order).toEqual(['configureHelper', 'installHelper', 'download']);
  });

  test('a helper failure exits 6 and MeshAgent and binding are not attempted', async () => {
    for (const over of [
      {
        installHelper: async () => {
          throw new Error('boom');
        },
      },
      {
        isEnrolled: () => true,
        configureHelper: async () => {
          throw new Error('boom');
        },
      },
    ]) {
      const f = fake(over);
      expect(await runSetup(args, f.ports)).toBe(6);
      expect(f.calls).not.toContain('download');
      expect(f.calls).not.toContain('meshAgentInstalled');
      expect(f.calls).not.toContain('autoBind');
      expect(f.errs.join('\n')).toContain("NetSchool xizmati (helper) o'rnatilmadi");
    }
  });

  test('--no-meshagent still installs the helper', async () => {
    const f = fake();
    expect(await runSetup({ ...args, noMeshAgent: true }, f.ports)).toBe(0);
    expect(f.calls).toContain('installHelper');
  });

  test('transient unreachable results are retried; still unreachable at the end exits 3', async () => {
    const retried = fake({}, ['unreachable', 'unreachable', 'bound']);
    expect(await runSetup(args, retried.ports)).toBe(0);
    expect(retried.sleeps).toHaveLength(2);
    const down = fake({}, ['unreachable']);
    expect(await runSetup(args, down.ports)).toBe(3);
    expect(down.calls.filter((c) => c === 'autoBind')).toHaveLength(BIND_ATTEMPTS);
  });

  test('a 5xx on the MeshAgent download is a hub error (3)', async () => {
    const f = fake({
      downloadMeshAgent: async () => {
        throw new HubError('http', 'x', 503);
      },
    });
    expect(await runSetup(args, f.ports)).toBe(3);
  });

  test('not enrolled and no token: exit 2', async () => {
    const f = fake();
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(2);
    expect(f.calls).not.toContain('enroll');
  });

  test('(e) MeshAgent already installed: not downloaded, still bound', async () => {
    const f = fake({ meshAgentInstalled: async () => true });
    expect(await runSetup(args, f.ports)).toBe(0);
    expect(f.calls).not.toContain('download');
    expect(f.calls).toContain('autoBind');
  });

  test('(f) 12 x not_found: exit 1, manual-bind message, 11 sleeps of 10 s', async () => {
    const f = fake({}, ['not_found']);
    expect(await runSetup(args, f.ports)).toBe(1);
    expect(f.calls.filter((c) => c === 'autoBind')).toHaveLength(BIND_ATTEMPTS);
    expect(f.sleeps).toEqual(Array(BIND_ATTEMPTS - 1).fill(BIND_INTERVAL_MS));
    expect(f.errs.join('\n')).toContain("panelda qo'lda bog'lang");
  });

  test('not_found then bound: retries until bound', async () => {
    const f = fake({}, ['not_found', 'not_found', 'bound']);
    expect(await runSetup(args, f.ports)).toBe(0);
    expect(f.sleeps).toHaveLength(2);
  });

  test.each(['ambiguous', 'error'] as const)('(g) %s stops at once with exit 1', async (result) => {
    const f = fake({}, [result]);
    expect(await runSetup(args, f.ports)).toBe(1);
    expect(f.calls.filter((c) => c === 'autoBind')).toHaveLength(1);
    expect(f.sleeps).toEqual([]);
    expect(f.errs.join('\n')).toContain("panelda qo'lda bog'lang");
  });

  test('(h) enroll rejected (4) stops the run with that code', async () => {
    const f = fake({ enroll: async () => 4 });
    expect(await runSetup(args, f.ports)).toBe(4);
    expect(f.calls).not.toContain('download');
  });

  test('(h) MeshAgent install failure: exit 5 and the temp file is still deleted', async () => {
    const f = fake({
      installMeshAgent: async () => {
        throw new Error('boom');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(5);
    expect(f.calls).toContain('delete');
    expect(f.calls).not.toContain('autoBind');
  });

  test('(h) hub 409 on the MeshAgent download: exit 5 with a clear message', async () => {
    const f = fake({
      downloadMeshAgent: async () => {
        throw new HubError('http', 'x', 409, 'conflict', 'mesh_domain_required');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(5);
    expect(f.errs.join('\n')).toMatch(/MeshAgent bera olmaydi/);
  });

  test('mesh_domain_unsupported on the download: exit 5, tells to install by hand', async () => {
    const f = fake({
      downloadMeshAgent: async () => {
        throw new HubError('http', 'x', 409, 'conflict', 'mesh_domain_unsupported');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(5);
    expect(f.errs.join('\n')).toContain("qo'lda o'rnating");
  });

  test('a 429 on the download is a busy hub (3), not a refusal', async () => {
    const f = fake({
      downloadMeshAgent: async () => {
        throw new HubError('http', 'x', 429, 'rate_limited');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(3);
    expect(f.errs.join('\n')).toContain('hub band');
  });

  test('--force on an enrolled computer: enroll (with force) and the helper install run again', async () => {
    const seen: unknown[] = [];
    const f = fake({
      isEnrolled: () => true,
      helperInstalled: async () => true,
      enroll: async (input) => {
        seen.push(input);
        return 0;
      },
    });
    expect(await runSetup({ ...args, force: true }, f.ports)).toBe(0);
    expect(seen).toEqual([{ hub: args.hub, token: 'nsk_x', force: true }]);
    expect(f.calls).toContain('installHelper');
    expect(f.calls).not.toContain('configureHelper');
  });

  test('--force without a token exits 2 even when enrolled', async () => {
    const f = fake({ isEnrolled: () => true });
    expect(await runSetup({ ...args, token: undefined, force: true }, f.ports)).toBe(2);
    expect(f.calls).not.toContain('enroll');
    expect(f.errs.join('\n')).toContain('--force');
  });

  test('enroll exit 4 and a helper failure (6) both point to --force', async () => {
    const rejected = fake({ enroll: async () => 4 });
    expect(await runSetup(args, rejected.ports)).toBe(4);
    expect(rejected.errs.join('\n')).toContain('--force');
    const helper = fake({
      installHelper: async () => {
        throw new Error('boom');
      },
    });
    expect(await runSetup(args, helper.ports)).toBe(6);
    expect(helper.errs.join('\n')).toContain('--force');
  });

  test('a stored hub that differs from --hub is warned about and kept', async () => {
    const f = fake({ isEnrolled: () => true, enrolledHub: () => 'https://old.school.lan' });
    expect(await runSetup({ ...args, token: undefined }, f.ports)).toBe(0);
    expect(f.errs.join('\n')).toContain('https://old.school.lan');
    expect(f.calls).not.toContain('enroll');
    const same = fake({ isEnrolled: () => true, enrolledHub: () => args.hub });
    await runSetup({ ...args, token: undefined, hub: `${args.hub}/` }, same.ports);
    expect(same.errs).toEqual([]);
  });

  test('a TLS failure on the download is a hub error (3)', async () => {
    const f = fake({
      downloadMeshAgent: async () => {
        throw new HubError('tls', 'x');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(3);
  });

  test('(i) --no-meshagent skips the agent and binding, exit 0', async () => {
    const f = fake();
    expect(await runSetup({ ...args, noMeshAgent: true }, f.ports)).toBe(0);
    expect(f.calls).not.toContain('meshAgentInstalled');
    expect(f.calls).not.toContain('download');
    expect(f.calls).not.toContain('autoBind');
  });

  test('a CA that cannot be trusted exits 3 before enroll', async () => {
    const f = fake({
      trustCa: async () => {
        throw new Error('certutil');
      },
    });
    expect(await runSetup({ ...args, ca: 'ca.pem' }, f.ports)).toBe(3);
    expect(f.calls).not.toContain('enroll');
  });
});

describe('runSetupCli', () => {
  const io = () => {
    const lines: string[] = [];
    return { lines, io: { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) } };
  };

  test('usage errors exit 2 without touching any port', async () => {
    const f = fake();
    for (const argv of [[], ['--hub', 'http://hub'], ['--hub', 'https://hub', '--nope'], ['--hub']]) {
      const o = io();
      expect(await runSetupCli(argv, {}, o.io, f.ports)).toBe(2);
    }
    expect(f.calls).toEqual([]);
  });

  test('the token may come from the environment and is never printed', async () => {
    const f = fake();
    const o = io();
    const seen: unknown[] = [];
    f.ports.enroll = async (input) => {
      seen.push(input);
      return 0;
    };
    const code = await runSetupCli(
      ['--hub', 'https://hub.school.lan', '--no-meshagent'],
      { NETSCHOOL_ENROLL_TOKEN: ' nsk_secret ' },
      o.io,
      f.ports,
    );
    expect(code).toBe(0);
    expect(seen).toEqual([{ hub: 'https://hub.school.lan', token: 'nsk_secret' }]);
    expect(o.lines.join('\n')).not.toContain('nsk_secret');
  });
});

// Haqiqiy bundle: enroll CLI setup.mjs ichida yuklanganda ishga tushib ketmasligi kerak (bundle'da import.meta.url
// setup.mjs; enroll'ning "to'g'ridan-to'g'ri ishga tushdi" tekshiruvi to'g'ri chiqardi).
describe('built setup.mjs', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const run = (out: string, argv: string[]) =>
    new Promise<{ code: number; text: string }>((resolve) => {
      execFile(
        process.execPath,
        [join(out, 'setup.mjs'), ...argv],
        { env: { ...process.env, NETSCHOOL_ENROLL_TOKEN: '' } },
        (err, stdout, stderr) =>
          resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, text: `${stdout}\n${stderr}` }),
      );
    });

  test('runs only its own CLI: no enroll usage text', { timeout: 120_000 }, async () => {
    const out = mkdtempSync(join(tmpdir(), 'setup-bundle-'));
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.execPath,
        [join(root, 'scripts/build.mjs')],
        { env: { ...process.env, NETSCHOOL_COMPANION_OUT: out } },
        (err) => (err ? reject(err) : resolve()),
      );
    });
    const bad = await run(out, ['--hub', 'https://hub.invalid', '--no-meshagent', '--quiet', '--bogus']);
    expect(bad.code).toBe(2);
    expect(bad.text).toContain('usage: setup');
    expect(bad.text).not.toContain('usage: enroll');
    const quiet = await run(out, ['--hub', 'https://hub.invalid', '--no-meshagent', '--quiet']);
    expect(quiet.text).not.toMatch(/usage: enroll|unknown argument/);
  });
});

describe('resolveCaPath', () => {
  const pkg = join('C:', 'pkg');
  test('a relative path found in the package folder wins over the current directory', () => {
    const want = join(pkg, 'hub-ca.pem');
    expect(resolveCaPath('hub-ca.pem', pkg, () => true)).toEqual({ path: want });
  });
  test('a relative path missing in the package folder falls back to the current directory', () => {
    expect(resolveCaPath('hub-ca.pem', pkg, (p) => p === 'hub-ca.pem')).toEqual({ path: 'hub-ca.pem' });
  });
  test('an absolute path is never rewritten', () => {
    const abs = resolve('/etc/hub-ca.pem');
    expect(resolveCaPath(abs, pkg, () => false)).toEqual({ path: abs });
  });
  test('both missing: reports the paths tried, package folder first', () => {
    expect(resolveCaPath('hub-ca.pem', pkg, () => false)).toEqual({
      tried: [join(pkg, 'hub-ca.pem'), resolve('hub-ca.pem')],
    });
  });
});

// Haqiqiy port, soxta emas: local HTTPS stub hubning haqiqiy xato konvertini (`code: conflict` + `reason`) qaytaradi.
describe('real ports against an HTTPS stub hub', () => {
  const servers: { close(): void }[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });

  async function setupPorts(handler: RequestListener) {
    const cert = await makeCert('localhost');
    const server = createServer({ key: cert.key, cert: cert.cert }, handler);
    await new Promise<void>((r) => server.listen(0, 'localhost', r));
    servers.push({
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    });
    const dir = mkdtempSync(join(tmpdir(), 'setup-machine-'));
    const pkg = mkdtempSync(join(tmpdir(), 'setup-pkg-'));
    const key = generateDeviceKey();
    saveEnrollment(dir, {
      config: {
        hubOrigin: `https://localhost:${(server.address() as AddressInfo).port}`,
        deviceId: randomUUID(),
        siteId: randomUUID(),
        publicKey: key.publicKey,
        enrolledAt: new Date().toISOString(),
      },
      privateKeyPem: key.privateKeyPem,
      ca: cert.cert,
    });
    const errs: string[] = [];
    const ports = realPorts(
      { ...args, force: false },
      { NETSCHOOL_COMPANION_DIR: dir },
      () => {},
      (l) => errs.push(l),
      pkg,
    );
    return { ports, errs, pkg };
  }
  const envelope = (res: Parameters<RequestListener>[1], status: number, code: string, reason?: string) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code, message: 'm', reason, correlationId: 'c' } }));
  };

  test.each([
    ['mesh_node_not_found', 'not_found'],
    ['mesh_node_ambiguous', 'ambiguous'],
    ['device_bound_elsewhere', 'error'],
  ] as const)('autoBind maps the 409 reason %s to %s', async (reason, expected) => {
    const { ports } = await setupPorts((_req, res) => envelope(res, 409, 'conflict', reason));
    expect(await ports.autoBind()).toBe(expected);
  });

  test('autoBind: 200 binds, 5xx and 429 are unreachable, an unknown 409 is an error', async () => {
    const bound = await setupPorts((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ meshNodeId: 'n1' }));
    });
    expect(await bound.ports.autoBind()).toBe('bound');
    const down = await setupPorts((_req, res) => envelope(res, 503, 'upstream_unavailable'));
    expect(await down.ports.autoBind()).toBe('unreachable');
    const busy = await setupPorts((_req, res) => envelope(res, 429, 'rate_limited'));
    expect(await busy.ports.autoBind()).toBe('unreachable');
    const other = await setupPorts((_req, res) => envelope(res, 409, 'conflict', 'something_else'));
    expect(await other.ports.autoBind()).toBe('error');
  });

  test('hubAccepts: 401 means the hub no longer knows the computer; 200 is ok; 5xx is unknown', async () => {
    const paths: string[] = [];
    const ok = await setupPorts((req, res) => {
      paths.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    expect(await ok.ports.hubAccepts()).toBe('ok');
    expect(paths).toEqual(['POST /api/v1/device/heartbeat']);
    const retired = await setupPorts((_req, res) => envelope(res, 401, 'unauthorized'));
    expect(await retired.ports.hubAccepts()).toBe('rejected');
    const down = await setupPorts((_req, res) => envelope(res, 503, 'upstream_unavailable'));
    expect(await down.ports.hubAccepts()).toBe('unknown');
  });

  test('enrolledHub does not throw on a broken enrollment (device.json without device.key)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'setup-broken-'));
    const key = generateDeviceKey();
    saveEnrollment(dir, {
      config: {
        hubOrigin: 'https://hub.school.lan',
        deviceId: randomUUID(),
        siteId: randomUUID(),
        publicKey: key.publicKey,
        enrolledAt: new Date().toISOString(),
      },
      privateKeyPem: key.privateKeyPem,
      ca: null,
    });
    rmSync(join(dir, 'device.key'));
    const broken = realPorts(
      { ...args, force: false },
      { NETSCHOOL_COMPANION_DIR: dir },
      () => {},
      () => {},
    );
    expect(broken.isEnrolled()).toBe(true);
    expect(broken.enrolledHub()).toBeNull();
  });

  test('a failing child prints its stderr even with --quiet, and the token never reaches children', async () => {
    const { ports, errs } = await setupPorts(() => {});
    // `node -fullinstall` — noma'lum bayroq: node stderr'ga yozib nolmas kod bilan chiqadi.
    await expect(ports.installMeshAgent(process.execPath)).rejects.toThrow();
    expect(errs.join('\n')).toMatch(/bad option/);
    expect(childEnv({ A: '1', NETSCHOOL_ENROLL_TOKEN: 'nsk_x', ELECTRON_RUN_AS_NODE: '1' })).toEqual({ A: '1' });
  });

  test('the download error keeps the reason; the staged folder inside the package is removed', async () => {
    const { ports, pkg } = await setupPorts((_req, res) => envelope(res, 409, 'conflict', 'mesh_domain_unsupported'));
    const err = await ports.downloadMeshAgent('x64').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HubError);
    expect(err).toMatchObject({ status: 409, code: 'conflict', reason: 'mesh_domain_unsupported' });
    expect(readdirSync(pkg)).toEqual([]);
  });

  test('a successful download is staged in a fresh folder inside the package and deleteFile removes it', async () => {
    const { ports, pkg } = await setupPorts((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.from('MZ-agent'));
    });
    const file = await ports.downloadMeshAgent('x64');
    expect(dirname(dirname(file))).toBe(pkg);
    expect(existsSync(file)).toBe(true);
    await ports.deleteFile(file);
    expect(readdirSync(pkg)).toEqual([]);
  });
});
