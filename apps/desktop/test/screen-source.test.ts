import { describe, expect, test, vi } from 'vitest';
import { chooseScreenSource } from '../src/screen-source.ts';

const a = { id: 'screen:0', name: 'Ekran 1' };
const b = { id: 'screen:1', name: 'Ekran 2' };

describe('ekran manbasini tanlash', () => {
  test('bo`sh ro`yxat: null, pick chaqirilmaydi', async () => {
    const pick = vi.fn();
    expect(await chooseScreenSource([], pick)).toBeNull();
    expect(pick).not.toHaveBeenCalled();
  });

  test('bitta manba: o`sha manba, pick chaqirilmaydi', async () => {
    const pick = vi.fn();
    expect(await chooseScreenSource([a], pick)).toBe(a);
    expect(pick).not.toHaveBeenCalled();
  });

  test('ikki manba: pick chaqiriladi, tanlangan manba qaytadi', async () => {
    const pick = vi.fn(async () => b.id);
    expect(await chooseScreenSource([a, b], pick)).toBe(b);
    expect(pick).toHaveBeenCalledWith([a, b]);
  });

  test('pick null qaytarsa (bekor): null', async () => {
    expect(await chooseScreenSource([a, b], async () => null)).toBeNull();
  });

  test('pick ro`yxatda yo`q id qaytarsa: null', async () => {
    expect(await chooseScreenSource([a, b], async () => 'screen:9')).toBeNull();
  });
});
