import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';

const script = fileURLToPath(new URL('../../../scripts/release.mjs', import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'ns-release-'));
const run = (command: string) =>
  execFileSync(process.execPath, [script, command], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('release key', () => {
  test('is created once, readable only by the owner, and never printed', () => {
    const output = run('keygen');
    const path = join(home, '.netschool', 'update-signing.key');
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const secret = readFileSync(path, 'utf8').split('\n')[1] as string;
    expect(output).not.toContain(secret);
    expect(output).toContain(run('pubkey').trim());
    expect(() => run('keygen')).toThrow();
    expect(readFileSync(path, 'utf8')).toContain(secret);
  });
});

// Argumentlar kalitdan oldin tekshiriladi: HOME'da kalit yo'q, shuning uchun kalitni o'qisa boshqa xato chiqardi.
describe('release build arguments', () => {
  const build = (...args: string[]) =>
    spawnSync(process.execPath, [script, 'build', ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  test.each([['--os', 'plan9'], ['--os', 'windows', '--arch', 'arm64'], ['--arch', 'ia32'], ['--os']])(
    '%s prints usage with exit code 2 and never reads the key',
    (...args) => {
      const r = build(...args);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('foydalanish');
      expect(r.stderr).not.toContain('kalit yo');
    },
  );
});
