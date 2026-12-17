// Ulashiladigan ekran manbasini tanlash (Electron'siz, unit testlanadi).

export interface ScreenSource {
  id: string;
  name: string;
}

// 0 ta: null; 1 ta: o'sha manba (so'ramaymiz); >=2: tanlovni `pick` hal qiladi,
// bekor qilingan yoki ro'yxatda yo'q id: null.
export async function chooseScreenSource(
  sources: ScreenSource[],
  pick: (sources: ScreenSource[]) => Promise<string | null>,
): Promise<ScreenSource | null> {
  if (sources.length === 0) return null;
  if (sources.length === 1) return sources[0] ?? null;
  const id = await pick(sources);
  return sources.find((source) => source.id === id) ?? null;
}
