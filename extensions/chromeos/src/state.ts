// Kengaytmaning doimiy holati `chrome.storage.local`da: service worker o'ldirilib qayta tug'ilsa ham qoladi.
export interface State {
  enrollment: { deviceId: string; siteId: string; hubOrigin: string };
  // Ro'yxatdan o'tmaganlik sababi: `not_configured`, `no_machine_id` yoki hub xato kodi (`device_retired` — shu profil
  // uchun yakuniy).
  enrollError: string;
  // So'nggi imzo timestamp'i (ADR 0005: hub `ts > last_signed_ts` talab qiladi).
  lastTs: number;
  // Dars bloki (Companion overlay qoidalari): `until` — devor soati bo'yicha lease tugashi, SW qayta tug'ilsa ham qoladi.
  lock: {
    lessonId: string;
    sequence: string | null;
    locked: boolean;
    message: string | null;
    until: number;
    leaseMs: number;
  };
  // Blok paytida biz ochgan tablar va har oynada blokdan oldin faol bo'lgan tab (blok olinganda qaytariladi).
  lockTabs: { created: number[]; previous: Record<string, number> };
  // Popup uchun oxirgi heartbeat natijasi.
  status: { online: boolean; help: boolean };
  // Qayta claim oldidan kutish (heartbeat 401 yoki rad etilgan claim): ketma-ket soni, oxirgisi vaqti va kutish chegarasi.
  rekey: { count: number; at: number; maxMs?: number };
  // Hub'ga yuborilgan capability hisoboti (`deviceId JSON`): faqat o'zgarganda qayta yuboriladi.
  capabilitiesSent: string;
}

export async function readState<K extends keyof State>(key: K): Promise<State[K] | undefined> {
  return (await chrome.storage.local.get(key))[key] as State[K] | undefined;
}

export const writeState = (items: Partial<State>): Promise<void> => chrome.storage.local.set(items);

export const clearState = (key: keyof State): Promise<void> => chrome.storage.local.remove(key);
