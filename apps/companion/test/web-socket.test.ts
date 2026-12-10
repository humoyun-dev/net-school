import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { startWebPipe, webSocketPath } from '../src/main/web-pipe.ts';

const sync = { current: () => ({ baseline: null, lesson: null }) as never, onExtensionReport: () => {} };
const noSubscribe = () => () => {};

describe('webSocketPath', () => {
  test('linux uses XDG_RUNTIME_DIR, macOS the Application Support dir', () => {
    expect(webSocketPath('linux', { XDG_RUNTIME_DIR: '/run/user/1000' }, '/home/a')).toBe(
      '/run/user/1000/netschool/web.sock',
    );
    expect(webSocketPath('darwin', {}, '/Users/a')).toBe('/Users/a/Library/Application Support/NetSchool/web.sock');
  });
  test('no usable path without an absolute XDG_RUNTIME_DIR or on Windows', () => {
    expect(webSocketPath('linux', {}, '/home/a')).toBeNull();
    expect(webSocketPath('linux', { XDG_RUNTIME_DIR: 'run' }, '/home/a')).toBeNull();
    expect(webSocketPath('win32', {}, 'C:\\Users\\a')).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('unix socket directory', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ns-sock-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('creates the directory with mode 0700', async () => {
    const path = join(root, 'netschool', 'web.sock');
    const pipe = await startWebPipe(path, sync, noSubscribe);
    expect(statSync(join(root, 'netschool')).mode & 0o777).toBe(0o700);
    expect(statSync(path).isSocket()).toBe(true);
    await pipe.close();
  });

  test('tightens a looser directory and replaces a stale socket', async () => {
    const dir = join(root, 'netschool');
    mkdirSync(dir, { mode: 0o755 });
    const path = join(dir, 'web.sock');
    const stale = createServer();
    await new Promise<void>((r) => stale.listen(path, r));
    const pipe = await startWebPipe(path, sync, noSubscribe);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    await pipe.close();
    stale.close();
  });

  test('refuses a non-socket at the socket path', async () => {
    const dir = join(root, 'netschool');
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(join(dir, 'web.sock'), 'x');
    await expect(startWebPipe(join(dir, 'web.sock'), sync, noSubscribe)).rejects.toThrow(/not a socket/);
  });
});
