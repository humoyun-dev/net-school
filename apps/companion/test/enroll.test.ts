import { createPrivateKey, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { heartbeatResponseSchema } from '@netschool/contracts';
import { makeCert } from '@netschool/test-support';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { devices } from '../../api/src/db/schema.ts';
import { startTestApp, type TestApp } from '../../api/test/support/app.ts';
import { helperRequest } from '../../api/test/support/device.ts';
import { loginAs } from '../../api/test/support/login.ts';
import { seedOrg, seedUser } from '../../api/test/support/seed.ts';
import { runEnrollCli } from '../src/cli/enroll.ts';
import type { PlatformFacts } from '../src/core/capabilities.ts';
import { EnrollError, enroll, sanitizeHostname } from '../src/core/enroll.ts';
import { checkCaPem, HelperError, type HelperPort, helperCli, MAX_CA_BYTES, type RunFile } from '../src/core/helper.ts';
import { HubClient } from '../src/core/hub-client.ts';
import { claimProof, generateDeviceKey, RequestSigner } from '../src/core/identity.ts';
import { loadEnrollment } from '../src/core/machine-store.ts';

let app: TestApp;
let admin: string;
let siteId: string;
let caFile: string;

const facts: PlatformFacts = { platform: 'win32', arch: 'x64', sessionType: null, screenAccess: 'unknown' };
const tempDir = () => mkdtempSync(join(tmpdir(), 'ns-enroll-'));

beforeAll(async () => {
  app = await startTestApp();
  const org = await seedOrg(app.db.db);
  siteId = org.siteId;
  await seedUser(app.db.db, org.orgId, 'admin1', [{ role: 'school_admin', siteId }]);
  admin = await loginAs(app, 'admin1');
  caFile = join(tempDir(), 'hub-ca.pem');
  writeFileSync(caFile, app.ca);
});
afterAll(async () => {
  await app?.close();
});

// Helper'ning xotiradagi o'rinbosari: kalitni o'zi yaratadi va proof beradi (haqiqiysi Go'da, claim-proof fixture).
function fakeHelper() {
  const pair = generateDeviceKey();
  const key = { publicKey: pair.publicKey, privateKey: createPrivateKey(pair.privateKeyPem) };
  const calls: string[][] = [];
  const port: HelperPort = {
    async helperKey(token) {
      calls.push(['helper-key', token]);
      return { helperPublicKey: key.publicKey, helperProof: claimProof(key.privateKey, token, key.publicKey) };
    },
    async setHub(origin, deviceId) {
      calls.push(['set-hub', origin, deviceId]);
    },
  };
  return { port, calls, key };
}

async function newToken(): Promise<string> {
  const res = await app.request('POST', '/api/v1/enrollments', { body: { siteId }, cookie: admin });
  expect(res.status).toBe(201);
  return res.json.token as string;
}

const input = (token: string, dir: string, over: Partial<Parameters<typeof enroll>[0]> = {}) => ({
  hubOrigin: app.origin,
  token,
  ca: app.ca,
  hostname: 'pc-01.school.lan',
  facts,
  dir,
  ...over,
});

describe('enroll', () => {
  test('enrolls and the saved identity can heartbeat', async () => {
    const dir = tempDir();
    const config = await enroll(input(await newToken(), dir));
    expect(config).toMatchObject({ hubOrigin: app.origin, siteId });

    const saved = loadEnrollment(dir);
    if (!saved) throw new Error('not saved');
    expect(saved.config).toEqual(config);
    expect(saved.ca).toBe(app.ca);
    const client = new HubClient({
      origin: saved.config.hubOrigin,
      ca: saved.ca,
      signer: new RequestSigner(saved.identity),
    });
    try {
      const res = await client.json('POST', '/api/v1/device/heartbeat', {}, heartbeatResponseSchema);
      expect(res.heartbeatIntervalSeconds).toBe(10);
    } finally {
      client.close();
    }
    // Hub qurilmani hisobotdagi capability bilan saqlagan.
    const devices = await app.request('GET', `/api/v1/sites/${siteId}/devices`, { cookie: admin });
    expect(JSON.stringify(devices.json)).toContain(config.deviceId);
  });

  // OS helper (P2d1) o'z kaliti bilan imzolaydi. Kalitni helper o'z katalogida yaratadi (`helper-key`), enroll faqat
  // ochiq kalit va proof'ni claim'ga qo'shadi va claim'dan keyin hub sozlamalarini beradi (`set-hub`).
  test('enroll writes a helper key and sends its proof', async () => {
    const dir = tempDir();
    const { port, calls, key } = fakeHelper();
    const token = await newToken();
    const config = await enroll(input(token, dir, { helper: port }));
    expect(calls).toEqual([
      ['helper-key', token],
      ['set-hub', app.origin, config.deviceId],
    ]);
    // enroll helper kalitini hech qachon o'zi yozmaydi.
    expect(readdirSync(dir).sort()).toEqual(['device.json', 'device.key', 'hub-ca.pem']);

    // Hub helper kalitini qabul qilgan: helper imzosi bilan helper yo'li ishlaydi.
    const signer = {
      publicKey: key.publicKey,
      sign: (m: Buffer | string) => sign(null, Buffer.from(m), key.privateKey).toString('base64url'),
    };
    const res = await helperRequest(app, signer, config.deviceId, 'GET', '/api/v1/device/helper/lock-state');
    expect(res.status).toBe(200);
  });

  // Companion katalogi `%ProgramData%\NetSchool` ichida: enroll uni helper'dan oldin yaratsa, helper o'zi
  // himoyalamagan (meros DACL'li) katalogni ko'rib, "ishonchsiz edi" deb o'chiradi.
  test('the helper prepares the data root before enroll creates anything in it', async () => {
    const dir = join(tempDir(), 'companion');
    const { port } = fakeHelper();
    let existedAtHelperKey: boolean | undefined;
    const watching: HelperPort = {
      helperKey: async (token) => {
        existedAtHelperKey = existsSync(dir);
        return port.helperKey(token);
      },
      setHub: port.setHub,
    };
    await enroll(input(await newToken(), dir, { helper: watching }));
    expect(existedAtHelperKey).toBe(false);
  });

  // P0c'dan yangilash: helper ishonchsiz `%ProgramData%\NetSchool`ni (eski enrollment bilan) o'chirib qayta yaratadi.
  // enroll buni ogohlantiradi va dataRootReplaced claim'ga ketmaydi.
  test('a replaced data root is reported as a warning and not sent to the hub', async () => {
    const { port } = fakeHelper();
    const replacing: HelperPort = {
      helperKey: async (token) => ({ ...(await port.helperKey(token)), dataRootReplaced: true }),
      setHub: port.setHub,
    };
    const warnings: string[] = [];
    const token = await newToken();
    const config = await enroll({ ...input(token, tempDir(), { helper: replacing }), warn: (w) => warnings.push(w) });
    expect(config.deviceId).toBeTruthy();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/ogohlantirish/);
    expect(warnings[0]).toMatch(/--force/);

    const runs: string[] = [];
    const cli = helperCli({
      exe: 'C:\\pkg\\netschool-helper.exe',
      ca: null,
      rotate: false,
      run: async (_f, args) => {
        runs.push(args[0] ?? '');
        return {
          code: 0,
          stdout: '{"helperPublicKey":"AAA","helperProof":"BBB","dataRootReplaced":true}\n',
          stderr: '',
        };
      },
    });
    expect(await cli.helperKey('t')).toEqual({ helperPublicKey: 'AAA', helperProof: 'BBB', dataRootReplaced: true });
  });

  test('a helper-key failure spends no token and writes nothing', async () => {
    const dir = tempDir();
    const token = await newToken();
    const failing: HelperPort = {
      helperKey: async () => {
        throw new HelperError('helper-key', 5, 'netschool-helper helper-key failed (exit 5)');
      },
      setHub: async () => {},
    };
    await expect(enroll(input(token, dir, { helper: failing }))).rejects.toBeInstanceOf(HelperError);
    expect(readdirSync(dir)).toEqual([]);
    // Token sarflanmagan.
    await enroll(input(token, tempDir()));
  });

  // Maxfiy qiymatlar (token, CA) faqat stdin orqali: argv jarayonlar ro'yxatida ko'rinadi.
  test('the helper is called with an absolute path, fixed arguments, secrets on stdin and no shell', async () => {
    const runs: [string, string[], string][] = [];
    const run: RunFile = async (file, args, stdin) => {
      runs.push([file, args, stdin]);
      return args[0] === 'helper-key'
        ? { code: 0, stdout: '{"helperPublicKey":"AAA","helperProof":"BBB"}\n', stderr: '' }
        : { code: 0, stdout: 'ok\n', stderr: '' };
    };
    const exe = 'C:\\pkg\\netschool-helper.exe';
    const port = helperCli({ exe, ca: app.ca, rotate: true, run });
    expect(await port.helperKey('nse_tok')).toEqual({ helperPublicKey: 'AAA', helperProof: 'BBB' });
    await port.setHub('https://hub.school.lan', '0b6f3c1e-8d2a-4c7e-9f10-2a3b4c5d6e7f');
    expect(runs).toEqual([
      [exe, ['helper-key', '--token-stdin', '--rotate'], 'nse_tok\n'],
      [
        exe,
        [
          'set-hub',
          '--origin',
          'https://hub.school.lan',
          '--device-id',
          '0b6f3c1e-8d2a-4c7e-9f10-2a3b4c5d6e7f',
          '--ca-stdin',
        ],
        app.ca,
      ],
    ]);
    for (const [, args] of runs) expect(args.join(' ')).not.toContain('nse_tok');
    // CA'siz va --force'siz.
    runs.length = 0;
    const plain = helperCli({ exe, ca: null, rotate: false, run });
    await plain.helperKey('nse_tok');
    await plain.setHub('https://hub', 'id');
    expect(runs.map(([, a, i]) => [a, i])).toEqual([
      [['helper-key', '--token-stdin'], 'nse_tok\n'],
      [['set-hub', '--origin', 'https://hub', '--device-id', 'id'], ''],
    ]);
    expect(() => helperCli({ exe: 'netschool-helper.exe', ca: null, rotate: false, run })).toThrow(/absolute/);
    expect(() => helperCli({ exe, ca: 'not a pem', rotate: false, run })).toThrow(/CERTIFICATE/);

    // Xato: chiqish kodi va stderr, token xabarda yo'q; kutilmagan stdout rad etiladi.
    const failing = helperCli({
      exe,
      ca: null,
      rotate: false,
      run: async () => ({
        code: 5,
        stdout: '',
        stderr: 'helper-key administrator sifatida ishga tushirilishi kerak\n',
      }),
    });
    const err = await failing.helperKey('nse_secret').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HelperError);
    expect(err).toMatchObject({ step: 'helper-key', exitCode: 5 });
    expect(String((err as Error).message)).not.toContain('nse_secret');
    const garbage = helperCli({
      exe,
      ca: null,
      rotate: false,
      run: async () => ({ code: 0, stdout: 'nope', stderr: '' }),
    });
    await expect(garbage.helperKey('t')).rejects.toBeInstanceOf(HelperError);
  });

  // Go helper `set-hub` bilan bir xil qoida, claim'dan OLDIN: keyin rad etilib, token behuda sarflanmasin.
  test('the CA is checked with the helper rules before the claim', async () => {
    expect(() => checkCaPem(app.ca)).not.toThrow();
    expect(() => checkCaPem(`${app.ca}\n${app.ca}`)).not.toThrow();
    expect(() => checkCaPem(app.ca.replace(/\n/g, '\r\n'))).not.toThrow();
    const bad = {
      empty: '',
      junkBefore: `junk\n${app.ca}`,
      junkAfter: `${app.ca}junk`,
      header: app.ca.replace('-----\n', '-----\nProc-Type: 4,ENCRYPTED\n\n'),
      key: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n',
      notX509: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n',
      tooLarge: 'x'.repeat(MAX_CA_BYTES + 1),
      bom: `\uFEFF${app.ca}`,
      // END o'z qatorida bo'lishi kerak (Go pem.Decode buni rad etadi).
      noNewlineBeforeEnd: app.ca.replace(/\r?\n-----END CERTIFICATE-----/, '-----END CERTIFICATE-----'),
      // Ikki blok yangi qatorsiz yopishtirilgan.
      glued: `${app.ca.trimEnd()}${app.ca}`,
      nbsp: `${app.ca}\u00a0`,
    };
    for (const pem of Object.values(bad)) expect(() => checkCaPem(pem)).toThrow();

    const token = await newToken();
    const dir = tempDir();
    await expect(enroll(input(token, dir, { ca: bad.junkBefore }))).rejects.toMatchObject({ code: 'invalid_ca' });
    expect(readdirSync(dir)).toEqual([]);
    const badFile = join(tempDir(), 'bad.pem');
    writeFileSync(badFile, bad.junkAfter);
    const cli = await runEnrollCli(
      ['--hub', app.origin, '--ca', badFile, '--token', token],
      {
        NETSCHOOL_COMPANION_DIR: tempDir(),
      },
      { out: () => {}, err: () => {} },
      { helper: () => null },
    );
    expect(cli).toBe(2);
    // Token sarflanmagan.
    await enroll(input(token, tempDir()));
  });

  test('a used or unknown token is rejected and nothing is written', async () => {
    const unknown = tempDir();
    await expect(enroll(input(`nse_${'A'.repeat(43)}`, unknown))).rejects.toMatchObject({ kind: 'http' });
    expect(readdirSync(unknown)).toEqual([]);

    const token = await newToken();
    await enroll(input(token, tempDir()));
    const reused = tempDir();
    await expect(enroll(input(token, reused))).rejects.toMatchObject({ kind: 'http' });
    expect(readdirSync(reused)).toEqual([]);
  });

  test('an untrusted hub certificate fails before anything is written', async () => {
    const token = await newToken();
    const dir = join(tempDir(), 'companion');
    const other = await makeCert('localhost');
    await expect(enroll(input(token, dir, { ca: other.cert }))).rejects.toMatchObject({ kind: 'tls' });
    // Tizim root'lari: o'z-o'zidan imzolangan hub'ga ishonilmaydi.
    await expect(enroll(input(token, dir, { ca: null }))).rejects.toMatchObject({ kind: 'tls' });
    // Yozish huquqi oldindan tekshiriladi (katalog yaratiladi), lekin enrollment fayllari yo'q.
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
    // Token sarflanmagan: to'g'ri CA bilan o'sha token ishlaydi.
    await enroll(input(token, tempDir()));
  });

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'an unwritable machine directory fails before the token is spent',
    async () => {
      const token = await newToken();
      const parent = tempDir();
      chmodSync(parent, 0o555); // admin huquqisiz ishga tushirilgan enroll
      try {
        await expect(enroll(input(token, join(parent, 'companion')))).rejects.toMatchObject({ code: 'EACCES' });
      } finally {
        chmodSync(parent, 0o755);
      }
      // Token sarflanmagan: huquq bilan qayta urinish o'tadi.
      await enroll(input(token, tempDir()));
    },
  );

  test('refuses to overwrite an existing enrollment without force', async () => {
    const dir = tempDir();
    const first = await enroll(input(await newToken(), dir));
    const before = readFileSync(join(dir, 'device.json'), 'utf8');

    const second = await newToken();
    await expect(enroll(input(second, dir))).rejects.toBeInstanceOf(EnrollError);
    await expect(enroll(input(second, dir))).rejects.toMatchObject({ code: 'already_enrolled' });
    expect(readFileSync(join(dir, 'device.json'), 'utf8')).toBe(before);

    const replaced = await enroll(input(second, dir, { force: true }));
    expect(replaced.deviceId).not.toBe(first.deviceId);
    expect(loadEnrollment(dir)?.config.deviceId).toBe(replaced.deviceId);
  });

  test('hostnames are sanitised to what the hub accepts', () => {
    expect(sanitizeHostname("Humoyun's MacBook")).toBe("Humoyun's-MacBook");
    expect(sanitizeHostname('')).toBe('unknown');
    expect(sanitizeHostname('x'.repeat(400))).toHaveLength(253);
    expect(sanitizeHostname('pc-01.school.lan')).toBe('pc-01.school.lan');
  });
});

describe('room token enroll (nsk_)', () => {
  const winFacts: PlatformFacts = { ...facts, platform: 'win32' };
  async function roomToken(): Promise<string> {
    const res = await app.request('POST', '/api/v1/enrollments/chromeos', {
      body: { siteId, expiresInDays: 30, platform: 'windows' },
      cookie: admin,
    });
    expect(res.status).toBe(201);
    return res.json.token as string;
  }

  test('an nsk_ token sends platform windows and the MachineGuid, and is not consumed', async () => {
    const token = await roomToken();
    const guid = '4c4c4544-0042-4210-8038-b4c04f4d3332';
    const first = await enroll(
      input(token, tempDir(), { facts: winFacts, machineId: guid, helper: fakeHelper().port }),
    );
    const second = await enroll(
      input(token, tempDir(), {
        facts: winFacts,
        machineId: '4c4c4544-0042-4210-8038-b4c04f4d3333',
        hostname: 'pc-02.school.lan',
        helper: fakeHelper().port,
      }),
    );
    expect(second.deviceId).not.toBe(first.deviceId);
    const row = (await app.db.db.select().from(devices)).find((d) => d.id === first.deviceId);
    expect(row?.machineId).toBe(guid);
  });

  test('an nse_ token sends neither platform nor machineId', async () => {
    const config = await enroll(input(await newToken(), tempDir(), { machineId: 'ignored-guid' }));
    const row = (await app.db.db.select().from(devices)).find((d) => d.id === config.deviceId);
    expect(row?.machineId).toBeNull();
  });

  test('an nsk_ token without a MachineGuid is refused before the hub is called', async () => {
    const dir = tempDir();
    await expect(enroll(input(await roomToken(), dir, { facts: winFacts }))).rejects.toMatchObject({
      code: 'machine_id_required',
    });
    expect(loadEnrollment(dir)).toBeNull();
  });

  // Hubning haqiqiy xato konverti (`code` + `reason`) bilan local HTTPS stub.
  test.each([
    [429, 'rate_limited', undefined, 3, 'busy'],
    [409, 'conflict', 'already_enrolled', 4, '409 conflict already_enrolled'],
    [409, 'conflict', 'token_device_limit', 4, '409 conflict token_device_limit'],
  ] as const)(
    'claim answered %s %s %s exits %s with the reason in the message',
    async (status, code, reason, exit, text) => {
      const cert = await makeCert('localhost');
      const server = createServer({ key: cert.key, cert: cert.cert }, (_req, res) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code, message: 'm', reason } }));
      });
      await new Promise<void>((r) => server.listen(0, 'localhost', r));
      const stubCa = join(tempDir(), 'stub-ca.pem');
      writeFileSync(stubCa, cert.cert);
      const err: string[] = [];
      try {
        const got = await runEnrollCli(
          ['--hub', `https://localhost:${(server.address() as AddressInfo).port}`, '--ca', stubCa, '--token', 'nse_x'],
          { NETSCHOOL_COMPANION_DIR: tempDir() },
          { out: () => {}, err: (s) => err.push(s) },
          { helper: () => null },
        );
        expect(got).toBe(exit);
        expect(err.join('\n')).toContain(text);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    },
  );

  test('the CLI refuses an nsk_ token when the MachineGuid cannot be read (exit 2)', async () => {
    const err: string[] = [];
    const token = await roomToken();
    const code = await runEnrollCli(
      ['--hub', app.origin, '--ca', caFile, '--token', token],
      { NETSCHOOL_COMPANION_DIR: tempDir() },
      { out: () => {}, err: (s) => err.push(s) },
      { helper: () => null, machineGuid: async () => null },
    );
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/MachineGuid/);
    expect(err.join('\n')).not.toContain(token);
  });
});

describe('enroll CLI', () => {
  const run = async (argv: string[], env: NodeJS.ProcessEnv) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runEnrollCli(
      argv,
      env,
      { out: (s) => out.push(s), err: (s) => err.push(s) },
      { helper: () => null },
    );
    return { code, text: [...out, ...err].join('\n') };
  };

  test('the CLI enrolls with the token from the environment and never prints the token', async () => {
    const dir = tempDir();
    const token = await newToken();
    const { code, text } = await run(['--hub', app.origin, '--ca', caFile], {
      NETSCHOOL_COMPANION_DIR: dir,
      NETSCHOOL_ENROLL_TOKEN: token,
    });
    expect(code).toBe(0);
    const saved = loadEnrollment(dir);
    expect(text).toContain(saved?.config.deviceId ?? 'missing');
    expect(text).not.toContain(token);

    // Qaytadan: allaqachon ro'yxatdan o'tgan → 4, token yana ko'rinmaydi.
    const again = await run(['--hub', app.origin, '--ca', caFile, '--token', token], { NETSCHOOL_COMPANION_DIR: dir });
    expect(again.code).toBe(4);
    expect(again.text).not.toContain(token);
  });

  // cmd.exe'da `set X=nse_... && enroll.cmd` qiymat oxiriga bo'sh joy qo'shadi.
  test('spaces around a token from the environment are ignored', async () => {
    const dir = tempDir();
    const token = await newToken();
    const { code } = await run(['--hub', app.origin, '--ca', caFile], {
      NETSCHOOL_COMPANION_DIR: dir,
      NETSCHOOL_ENROLL_TOKEN: `${token} `,
    });
    expect(code).toBe(0);
  });

  test('the CLI hands the helper the checked CA text and maps helper failures to exit codes', async () => {
    const seen: { ca: string | null; rotate: boolean }[] = [];
    const runWith = async (argv: string[], port: HelperPort) => {
      const out: string[] = [];
      const code = await runEnrollCli(
        argv,
        { NETSCHOOL_COMPANION_DIR: tempDir() },
        { out: (s) => out.push(s), err: (s) => out.push(s) },
        {
          helper: (opts) => {
            seen.push(opts);
            return port;
          },
        },
      );
      return { code, text: out.join('\n') };
    };
    const ok = fakeHelper();
    const token = await newToken();
    const done = await runWith(['--hub', app.origin, '--ca', caFile, '--token', token, '--force'], ok.port);
    expect(done.code).toBe(0);
    expect(seen.at(-1)).toEqual({ ca: app.ca, rotate: true });
    expect(ok.calls.map((c) => c[0])).toEqual(['helper-key', 'set-hub']);

    const keyFails: HelperPort = {
      helperKey: async () => {
        throw new HelperError('helper-key', 5, 'netschool-helper helper-key failed (exit 5)');
      },
      setHub: async () => {},
    };
    const second = await newToken();
    const denied = await runWith(['--hub', app.origin, '--ca', caFile, '--token', second], keyFails);
    expect(denied.code).toBe(2);
    expect(denied.text).toMatch(/administrator/);
    expect(seen.at(-1)).toEqual({ ca: app.ca, rotate: false });

    // Bir helper kaliti hub'da faqat bitta qurilmada (unique): yangi kalit bilan.
    const hubFails: HelperPort = {
      helperKey: fakeHelper().port.helperKey,
      setHub: async () => {
        throw new HelperError('set-hub', 1, 'netschool-helper set-hub failed (exit 1)');
      },
    };
    const late = await runWith(['--hub', app.origin, '--ca', caFile, '--token', second], hubFails);
    expect(late.code).toBe(3);
    expect(late.text).toMatch(/enrolled, but the helper/);
    expect(late.text).not.toContain(second);
  });

  // macOS/Linux: o'rnatilmagan helper bilan enroll claim'dan oldin to'xtaydi, token sarflanmaydi.
  test.skipIf(
    !['linux', 'darwin'].includes(process.platform) ||
      existsSync('/opt/netschool/helper/netschool-helper') ||
      existsSync('/Library/NetSchool/helper/netschool-helper'),
  )('an uninstalled Unix helper fails with exit 2 before the token is spent', async () => {
    const token = await newToken();
    const err: string[] = [];
    const code = await runEnrollCli(
      ['--hub', app.origin, '--ca', caFile, '--token', token],
      { NETSCHOOL_COMPANION_DIR: tempDir() },
      { out: () => {}, err: (s) => err.push(s) },
    );
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/not installed/);
    // Token sarflanmagan.
    await enroll(input(token, tempDir()));
  });

  test('exit codes: usage 2, hub or TLS failure 3, rejection 4', async () => {
    const dir = tempDir();
    const env = { NETSCHOOL_COMPANION_DIR: dir };
    expect((await run([], env)).code).toBe(2);
    expect((await run(['--hub', app.origin], env)).code).toBe(2); // token yo'q
    expect((await run(['--hub', 'http://hub.school.lan', '--token', 'x'], env)).code).toBe(2);
    expect((await run(['--hub', app.origin, '--ca', '/no/such/file.pem', '--token', 'x'], env)).code).toBe(2);
    expect((await run(['--bogus'], env)).code).toBe(2);

    const token = await newToken();
    const tls = await run(['--hub', app.origin, '--token', token], env); // CA yo'q: tizim root'lari
    expect(tls.code).toBe(3);
    expect(tls.text).not.toContain(token);

    const unknown = `nse_${'B'.repeat(43)}`;
    const rejected = await run(['--hub', app.origin, '--ca', caFile, '--token', unknown], env);
    expect(rejected.code).toBe(4);
    expect(rejected.text).not.toContain(unknown);
    expect(readdirSync(dir)).toEqual([]);
  });
});
