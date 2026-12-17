// Qobiq qoidalari (Electron'siz, unit testlanadi).

// Foydalanuvchi kiritgan manzildan hub origin'i; faqat https, login/parolsiz.
export function hubOrigin(value: string): string | null {
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (url?.protocol !== 'https:' || url.username || url.password) return null;
  return url.origin;
}

export const sameOrigin = (target: string, origin: string): boolean =>
  URL.canParse(target) && new URL(target).origin === origin;

// Hub va uning gateway porti (masofaviy ekran iframe'i, ADR 0008): bir xil host, https.
export const sameHost = (target: string, origin: string): boolean => {
  if (!URL.canParse(target)) return false;
  const url = new URL(target);
  return url.protocol === 'https:' && url.hostname === new URL(origin).hostname;
};

// Masofaviy ekran oynasi so'raydiganlari; qolgani (kamera, mikrofon, joylashuv...) rad etiladi.
// 'display-capture' — getDisplayMedia avval shu ruxsatdan o'tadi (usiz setDisplayMediaRequestHandler'ga yetmaydi);
// kamera/mikrofon 'media' bo'lib keladi va rad etiladi.
const ALLOWED = new Set([
  'fullscreen',
  'keyboardLock',
  'pointerLock',
  'clipboard-sanitized-write',
  'clipboard-read',
  'display-capture',
]);
export const allowedPermission = (permission: string): boolean => ALLOWED.has(permission);
