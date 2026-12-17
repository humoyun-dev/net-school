import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { resolveCaPath, runSetupCli } from '../src/cli/setup.ts';
import { HubError } from '../src/core/hub-client.ts';
import { BIND_ATTEMPTS, BIND_INTERVAL_MS, type BindResult, runSetup, type SetupPorts } from '../src/core/setup.ts';

const args = { hub: 'https://hub.school.lan', token: 'nsk_x', noMeshAgent: false, quiet: false };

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
        throw new HubError('http', 'x', 409, 'mesh_domain_required');
      },
    });
    expect(await runSetup(args, f.ports)).toBe(5);
    expect(f.errs.join('\n')).toMatch(/MeshAgent bera olmaydi/);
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
  test('an existing relative path (cwd hit) is unchanged', () => {
    expect(resolveCaPath('hub-ca.pem', pkg, () => true)).toEqual({ path: 'hub-ca.pem' });
  });
  test('a relative path missing in cwd falls back to the package folder', () => {
    const want = join(pkg, 'hub-ca.pem');
    expect(resolveCaPath('hub-ca.pem', pkg, (p) => p === want)).toEqual({ path: want });
  });
  test('an absolute path is never rewritten', () => {
    const abs = resolve('/etc/hub-ca.pem');
    expect(resolveCaPath(abs, pkg, () => false)).toEqual({ path: abs });
  });
  test('both missing: reports the paths tried', () => {
    expect(resolveCaPath('hub-ca.pem', pkg, () => false)).toEqual({
      tried: [resolve('hub-ca.pem'), join(pkg, 'hub-ca.pem')],
    });
  });
});
