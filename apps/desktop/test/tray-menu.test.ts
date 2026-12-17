import { describe, expect, it } from 'vitest';
import { trayMenuModel } from '../src/tray-menu.ts';

const labels = (m: ReturnType<typeof trayMenuModel>) => m.items.map((i) => i.label);

describe('trayMenuModel', () => {
  it("ulashish yo'q: to'xtatish bandi yo'q, tooltip hub'ni o'z ichiga oladi", () => {
    const m = trayMenuModel({ sharing: false, visible: true, hub: 'https://hub.school' });
    expect(m.items.some((i) => i.action === 'stop')).toBe(false);
    expect(m.tooltip).toContain('https://hub.school');
  });

  it('ulashish bor: faol "Ulashishni to\'xtatish" birinchi, tooltip ulashilmoqda', () => {
    const m = trayMenuModel({ sharing: true, visible: false, hub: 'https://hub.school' });
    expect(m.items[0]).toEqual({ label: "Ulashishni to'xtatish", enabled: true, action: 'stop' });
    expect(m.tooltip).toBe('NetSchool — ekran ulashilmoqda');
  });

  it('hub yo\'q: nofaol "Hub sozlanmagan" yorlig\'i', () => {
    const m = trayMenuModel({ sharing: false, visible: true, hub: null });
    expect(m.items).toContainEqual({ label: 'Hub sozlanmagan', enabled: false, action: null });
  });

  it("ko'rsatish/yashirish yorlig'i oyna holatiga qarab; Chiqish doim bor", () => {
    for (const sharing of [false, true]) {
      const shown = trayMenuModel({ sharing, visible: true, hub: null });
      const hidden = trayMenuModel({ sharing, visible: false, hub: null });
      expect(labels(shown)).toContain('Yashirish');
      expect(labels(hidden)).toContain("Ko'rsatish");
      for (const m of [shown, hidden])
        expect(m.items.at(-1)).toEqual({ label: 'Chiqish', enabled: true, action: 'quit' });
    }
  });
});
