// Qobiq qoidalari (Electron'siz, unit testlanadi).

// Foydalanuvchi kiritgan manzildan hub origin'i; faqat https, login/parolsiz.
export function hubOrigin(value: string): string | null {
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (url?.protocol !== 'https:' || url.username || url.password) return null;
  return url.origin;
}

export const sameOrigin = (target: string, origin: string): boolean =>
  URL.canParse(target) && new URL(target).origin === origin;

// Masofaviy ekran oynasi so'raydiganlari; qolgani (kamera, mikrofon, joylashuv...) rad etiladi.
const ALLOWED = new Set(['fullscreen', 'keyboardLock', 'pointerLock', 'clipboard-sanitized-write']);
export const allowedPermission = (permission: string): boolean => ALLOWED.has(permission);
