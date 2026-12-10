// Kengaytmaning doimiy holati `chrome.storage.local`da: service worker o'ldirilib qayta tug'ilsa ham qoladi.
export interface State {
  enrollment: { deviceId: string; siteId: string; hubOrigin: string };
  // Ro'yxatdan o'tmaganlik sababi (popup ko'rsatadi): `not_configured`, `no_machine_id` yoki hub xato kodi.
  enrollError: string;
  // So'nggi imzo timestamp'i (ADR 0005: hub `ts > last_signed_ts` talab qiladi).
  lastTs: number;
}

export async function readState<K extends keyof State>(key: K): Promise<State[K] | undefined> {
  return (await chrome.storage.local.get(key))[key] as State[K] | undefined;
}

export const writeState = (items: Partial<State>): Promise<void> => chrome.storage.local.set(items);

export const clearState = (key: keyof State): Promise<void> => chrome.storage.local.remove(key);
