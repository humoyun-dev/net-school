// Tomosha oynasining yagona yuzasi: ulanish ma'lumotini qabul qilish.
export interface ShowMessage {
  url: string;
  token: string;
  connecting: string;
  failed: string;
}
export interface NetschoolShowBridge {
  onAccess(cb: (message: ShowMessage) => void): void;
}
