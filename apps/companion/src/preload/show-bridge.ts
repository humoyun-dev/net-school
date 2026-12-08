// Tomosha oynasining yagona yuzasi: ulanish ma'lumotini qabul qilish.
export interface ShowMessage {
  url: string;
  token: string;
  connecting: string;
  // Faqat uzatishda: ekran manbasi (null — sinov rasmi).
  sourceId?: string | null;
}
export interface NetschoolShowBridge {
  onAccess(cb: (message: ShowMessage) => void): void;
  // Ulanib bo'lmadi, uzildi yoki video yo'q — oyna yopiladi.
  failed(): void;
}
