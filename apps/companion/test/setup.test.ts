import { describe, expect, test } from 'vitest';
import { runSetupCli } from '../src/cli/setup.ts';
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
