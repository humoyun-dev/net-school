// Tomosha oynasining yagona yuzasi: ulanish ma'lumotini qabul qilish.
export interface ShowMessage {
  url: string;
  token: string;
  connecting: string;
}
export interface NetschoolShowBridge {
  onAccess(cb: (message: ShowMessage) => void): void;
  // Ulanib bo'lmadi, uzildi yoki video yo'q — oyna yopiladi.
  failed(): void;
}
