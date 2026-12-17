import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSpoolStore } from '../src/main/recording-spool.ts';

const L = '11111111-1111-4111-8111-111111111111';

describe('FileSpoolStore', () => {
  let dir: string;
  let store: FileSpoolStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spool-'));
    store = new FileSpoolStore(dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('lists finished files oldest-first and skips temp/garbage/empty', async () => {
    await writeFile(join(dir, `2000_2_500_${L}.webm`), 'bbb');
    await writeFile(join(dir, `1000_1_400_${L}.webm`), 'aa');
    await writeFile(join(dir, `.abc.part`), 'half');
    await writeFile(join(dir, 'garbage.webm'), 'x');
    await writeFile(join(dir, `3000_3_100_${L}.webm`), '');
    expect(await store.list()).toEqual([
      { key: `1000_1_400_${L}.webm`, lessonId: L, seq: 1, startedAt: 1000, durationMs: 400, size: 2 },
      { key: `2000_2_500_${L}.webm`, lessonId: L, seq: 2, startedAt: 2000, durationMs: 500, size: 3 },
    ]);
    expect(await store.totalBytes()).toBe(5);
  });

  it('reads, removes and tolerates a missing file', async () => {
    const key = `1000_1_400_${L}.webm`;
    await writeFile(join(dir, key), 'aa');
    expect((await store.read(key)).toString()).toBe('aa');
    await store.remove(key);
    await store.remove(key);
    expect(await store.list()).toEqual([]);
    expect(await new FileSpoolStore(join(dir, 'none')).list()).toEqual([]);
  });
});
