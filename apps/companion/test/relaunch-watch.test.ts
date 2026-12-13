import { describe, expect, test } from 'vitest';
import { watchAppReplaced } from '../src/core/relaunch-watch.ts';

function setup(first: { ino: number } | null) {
  let current = first;
  let tick: () => void = () => {};
  let interval = 0;
  let stopped = false;
  let replaced = 0;
  const stop = watchAppReplaced({
    path: '/opt/netschool/app',
    stat: () => current,
    every: (ms, fn) => {
      interval = ms;
      tick = fn;
      return () => {
        stopped = true;
      };
    },
    onReplaced: () => replaced++,
  });
  return {
    stop,
    tick: () => tick(),
    set: (v: { ino: number } | null) => {
      current = v;
    },
    interval: () => interval,
    stopped: () => stopped,
    replaced: () => replaced,
  };
}

describe('watchAppReplaced', () => {
  test('inode o‘zgarmasa onReplaced chaqirilmaydi, interval 60 000 ms', () => {
    const w = setup({ ino: 7 });
    w.tick();
    w.tick();
    expect(w.replaced()).toBe(0);
    expect(w.interval()).toBe(60_000);
  });

  test('inode o‘zgarsa bir marta chaqiriladi, keyingi tekshiruvlarda takrorlanmaydi', () => {
    const w = setup({ ino: 7 });
    w.set({ ino: 8 });
    w.tick();
    w.tick();
    expect(w.replaced()).toBe(1);
  });

  test('papka vaqtincha yo‘q (stat null) bo‘lsa hech narsa qilinmaydi, qaytgach tekshiruv davom etadi', () => {
    const w = setup({ ino: 7 });
    w.set(null);
    w.tick();
    expect(w.replaced()).toBe(0);
    w.set({ ino: 9 });
    w.tick();
    expect(w.replaced()).toBe(1);
  });

  test('boshlanishda papka o‘qilmasa hech qachon ishga tushmaydi, qaytarilgan funksiya intervalni to‘xtatadi', () => {
    const w = setup(null);
    w.set({ ino: 1 });
    w.tick();
    expect(w.replaced()).toBe(0);
    w.stop();
    expect(w.stopped()).toBe(true);
  });
});
