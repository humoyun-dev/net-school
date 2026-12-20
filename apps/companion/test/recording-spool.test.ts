import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSpoolStore, pruneArchive } from '../src/main/recording-spool.ts';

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

  it('a lesson-less segment (always-on recording) lists with lessonId null', async () => {
    await writeFile(join(dir, '1000_1_400_none.webm'), 'aa');
    expect(await store.list()).toEqual([
      { key: '1000_1_400_none.webm', lessonId: null, seq: 1, startedAt: 1000, durationMs: 400, size: 2 },
    ]);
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

describe('local recording archive', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'archive-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('archive() moves an uploaded segment out of the spool; without an archive dir it removes it', async () => {
    const spool = join(dir, 'spool');
    const archive = join(dir, 'archive');
    const key = `1000_1_400_${L}.webm`;
    const store = new FileSpoolStore(spool, archive);
    await mkdir(spool);
    await writeFile(join(spool, key), 'aa');
    await store.archive(key);
    await store.archive(key); // yo'q fayl xato emas
    expect(await store.list()).toEqual([]);
    expect(await readdir(archive)).toEqual([key]);
    const plain = new FileSpoolStore(archive);
    await plain.archive(key);
    expect(await readdir(archive)).toEqual([]);
  });

  it('pruneArchive drops segments older than the age limit, then the oldest over the size cap', async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = 10 * day;
    const name = (startedAt: number, seq: number) => `${startedAt}_${seq}_60000_${L}.webm`;
    await writeFile(join(dir, name(now - 8 * day, 1)), 'x'.repeat(10)); // 8 kun: eski
    await writeFile(join(dir, name(now - 3 * day, 2)), 'x'.repeat(10));
    await writeFile(join(dir, name(now - 2 * day, 3)), 'x'.repeat(10));
    await writeFile(join(dir, name(now - 1 * day, 4)), 'x'.repeat(10));
    await writeFile(join(dir, 'notes.txt'), 'keep');
    expect(await pruneArchive(dir, now, 7 * day, 25)).toBe(2); // eski + hajm uchun eng eskisi
    expect((await readdir(dir)).sort()).toEqual([name(now - 2 * day, 3), name(now - 1 * day, 4), 'notes.txt'].sort());
    expect(await pruneArchive(join(dir, 'missing'), now, 7 * day, 25)).toBe(0);
  });
});
