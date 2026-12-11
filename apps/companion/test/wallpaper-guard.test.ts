import { describe, expect, test } from 'vitest';
import { WallpaperGuard, type WallpaperPort, type WallpaperStore } from '../src/core/wallpaper-guard.ts';

function world(initial: string, normalize = (p: string) => p) {
  const calls: string[] = [];
  let current = initial;
  let saved: string | null = null;
  let failSet = false;
  const port: WallpaperPort = {
    get: () => current,
    set: (p) => {
      calls.push(`set ${p}`);
      if (!failSet) current = normalize(p);
    },
    keep: (p) => `C:\\copy\\${p.split('\\').pop()}`,
    refreshPolicy: () => calls.push('refresh'),
  };
  let applied: string | null = null;
  const store: WallpaperStore = {
    load: () => saved,
    save: (p) => (saved = p),
    loadApplied: () => applied,
    saveApplied: (sha) => (applied = sha),
  };
  const errors: unknown[] = [];
  return {
    calls,
    errors,
    store,
    guard: () => new WallpaperGuard(port, store, (_m, err) => errors.push(err)),
    change: (p: string) => (current = p),
    current: () => current,
    saved: () => saved,
    failSet: () => (failSet = true),
  };
}

describe('wallpaper guard', () => {
  test('locking keeps a copy of the current wallpaper and refreshes the policy once', () => {
    const w = world('C:\\Users\\s\\cat.jpg');
    const g = w.guard();
    g.tick(true);
    g.tick(true);
    expect(w.saved()).toBe('C:\\copy\\cat.jpg');
    expect(w.calls).toEqual(['refresh']);
  });

  test('a changed wallpaper is put back to the locked copy', () => {
    const w = world('C:\\Users\\s\\cat.jpg');
    const g = w.guard();
    g.tick(true);
    w.change('C:\\Users\\s\\Downloads\\dog.png');
    g.tick(true);
    expect(w.current()).toBe('C:\\copy\\cat.jpg');
    expect(w.calls).toEqual(['refresh', 'set C:\\copy\\cat.jpg']);
  });

  test('a path Windows reports differently after restoring does not cause a restore loop', () => {
    const w = world(
      'C:\\Users\\s\\cat.jpg',
      () => 'C:\\Users\\s\\AppData\\Roaming\\Microsoft\\Windows\\Themes\\TranscodedWallpaper',
    );
    const g = w.guard();
    g.tick(true);
    w.change('C:\\dog.png');
    g.tick(true);
    g.tick(true);
    g.tick(true);
    expect(w.calls.filter((c) => c.startsWith('set'))).toHaveLength(1);
  });

  test('case differences are not a change', () => {
    const w = world('C:\\Users\\s\\cat.jpg');
    const g = w.guard();
    g.tick(true);
    w.change('c:\\COPY\\CAT.JPG');
    g.tick(true);
    expect(w.calls).toEqual(['refresh']);
  });

  test('a restore that does not take keeps retrying and never adopts the new wallpaper', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(true);
    w.failSet();
    w.change('C:\\dog.png');
    g.tick(true);
    g.tick(true);
    expect(w.calls.filter((c) => c.startsWith('set'))).toHaveLength(2);
    expect(w.errors).toHaveLength(2);
  });

  test('turning the rule off forgets the lock; turning it on again locks the wallpaper of that moment', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(true);
    g.tick(false);
    expect(w.saved()).toBeNull();
    w.change('C:\\dog.png');
    g.tick(false);
    expect(w.current()).toBe('C:\\dog.png');
    g.tick(true);
    expect(w.saved()).toBe('C:\\copy\\dog.png');
    expect(w.calls).toEqual(['refresh', 'refresh']);
  });

  test('a restarted Companion keeps the stored lock', () => {
    const w = world('C:\\cat.jpg');
    w.guard().tick(true);
    w.change('C:\\dog.png');
    w.guard().tick(true);
    expect(w.current()).toBe('C:\\copy\\cat.jpg');
  });

  test('a solid colour (no image) is locked as no image', () => {
    const w = world('');
    const g = w.guard();
    g.tick(true);
    w.change('C:\\dog.png');
    g.tick(true);
    expect(w.calls).toEqual(['refresh', 'set ']);
    expect(w.current()).toBe('');
  });

  const img = (n: string) => ({ sha256: n.repeat(64), path: `C:\\img\\${n.repeat(64)}.jpg` });

  test('with the lock on the image is enforced', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(true, img('a'));
    expect(w.current()).toBe(img('a').path);
    w.change('C:\\dog.png');
    g.tick(true, img('a'));
    expect(w.current()).toBe(img('a').path);
    expect(w.saved()).toBe(img('a').path);
  });

  test('with the lock on a not yet downloaded image does not lock the old wallpaper', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(true, { sha256: 'a'.repeat(64), path: null });
    expect(w.saved()).toBeNull();
    g.tick(true, img('a'));
    expect(w.current()).toBe(img('a').path);
  });

  test('with the lock off the image is set once per new sha256', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(false, img('a'));
    expect(w.current()).toBe(img('a').path);
    w.change('C:\\dog.png');
    g.tick(false, img('a'));
    expect(w.current()).toBe('C:\\dog.png');
    g.tick(false, img('b'));
    expect(w.current()).toBe(img('b').path);
    // Qayta ishga tushganda ham eslab qolinadi.
    w.change('C:\\dog.png');
    w.guard().tick(false, img('b'));
    expect(w.current()).toBe('C:\\dog.png');
  });

  test('removing the image keeps the current wallpaper', () => {
    const w = world('C:\\cat.jpg');
    const g = w.guard();
    g.tick(true, img('a'));
    g.tick(true, null);
    expect(w.current()).toBe(img('a').path);
    g.tick(false, null);
    expect(w.current()).toBe(img('a').path);
  });
});
