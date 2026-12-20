import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveFiles, type RecordingDirDeps, recordingBaseDir } from '../src/main/recording-dir.ts';

describe('recording folder on D:', () => {
  let tmp: string;
  let userData: string;
  let deps: RecordingDirDeps & { restrict: ReturnType<typeof vi.fn> };
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'recdir-'));
    userData = join(tmp, 'profile');
    await mkdir(userData);
    deps = {
      root: join(tmp, 'D', 'NetSchool', 'yozuvlar'),
      fixedDrive: () => true,
      restrict: vi.fn(async () => true),
      user: 'o.ali',
    };
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  it('stays in the profile when D: is not a fixed disk', async () => {
    expect(await recordingBaseDir(userData, { ...deps, fixedDrive: () => false })).toBe(userData);
    expect(deps.restrict).not.toHaveBeenCalled();
  });

  it('creates a restricted, unguessable per-user folder and reuses it next time', async () => {
    const dir = await recordingBaseDir(userData, deps);
    expect(dir.startsWith(join(deps.root, 'o_ali-'))).toBe(true);
    expect(dir).toMatch(/-[0-9a-f]{12}$/);
    expect(deps.restrict).toHaveBeenCalledWith(dir);
    expect(await recordingBaseDir(userData, deps)).toBe(dir);
    // Ruxsatlar har ishga tushishda qayta qo'yiladi.
    expect(deps.restrict).toHaveBeenCalledTimes(2);
  });

  it('never keeps a folder whose permissions could not be restricted', async () => {
    deps.restrict.mockResolvedValue(false);
    expect(await recordingBaseDir(userData, deps)).toBe(userData);
    expect(await readdir(deps.root)).toEqual([]);
  });

  it('makes a new folder when the remembered one is gone or can no longer be restricted', async () => {
    const first = await recordingBaseDir(userData, deps);
    deps.restrict.mockImplementation(async (d: string) => d !== first);
    const second = await recordingBaseDir(userData, deps);
    expect(second).not.toBe(first);
    expect(second.startsWith(deps.root)).toBe(true);
  });

  it('moves finished segments across disks and leaves other files', async () => {
    const from = join(tmp, 'old');
    await mkdir(from);
    await writeFile(join(from, '1000_1_400_none.webm'), 'aa');
    await writeFile(join(from, '.x.part'), 'half');
    await moveFiles(from, join(tmp, 'new'));
    expect(await readdir(join(tmp, 'new'))).toEqual(['1000_1_400_none.webm']);
    expect(await readdir(from)).toEqual(['.x.part']);
  });
});
