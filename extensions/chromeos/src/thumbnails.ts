import { THUMBNAIL_CLIENT_MIN_INTERVAL_MS, THUMBNAIL_MAX_BYTES } from '@netschool/domain';
import { type Hub, HubError } from './hub.ts';

// Dars davomida faol tab miniaturasi (spec §4): hub heartbeat'da `{intervalMs, maxWidth}` beradi, direktiva yo'qolsa
// yoki dars tugasa oqim darhol to'xtaydi. Kadr faqat xotirada: storage'ga, logga yozilmaydi.
const PATH = '/api/v1/device/thumbnails';
const QUALITY = 0.6;
// Osilib qolgan capture (masalan, discard qilingan tab) butun oqimni to'xtatib qo'ymasin.
const CAPTURE_TIMEOUT_MS = 5_000;

export interface Directive {
  intervalMs: number;
  maxWidth: number;
}

let hub: Hub | null = null;
let directive: Directive | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
// Har to'xtatish oqimni "eskirtiradi": to'xtatilgandan keyin tugagan capture kadr yubormaydi.
let generation = 0;

// Har heartbeat'da chaqiriladi: ishlab turgan oqimda faqat direktiva yangilanadi.
export function syncThumbnails(client: Hub, next: Directive | null): void {
  if (!next) {
    stopThumbnails();
    return;
  }
  // Companion bilan bir xil: hub so'ragandan tez emas, lekin mijoz chegarasidan sekin (Chrome ham ≤ 2 capture/s).
  directive = { intervalMs: Math.max(next.intervalMs, THUMBNAIL_CLIENT_MIN_INTERVAL_MS), maxWidth: next.maxWidth };
  hub = client;
  if (timer === undefined) schedule(0);
}

export function stopThumbnails(): void {
  generation++;
  directive = null;
  hub = null;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function schedule(delayMs: number): void {
  timer = setTimeout(() => void tick(), delayMs);
}

async function tick(): Promise<void> {
  const current = directive;
  const client = hub;
  if (!current || !client) return;
  // Keyingi tick avval: kadr sekin olinsa ham sur'at siljimaydi; band bo'lsa kadr olinmaydi (navbat yo'q).
  schedule(current.intervalMs);
  if (busy) return;
  busy = true;
  const mine = generation;
  try {
    const frame = await capture(current.maxWidth);
    // Capture paytida to'xtatilgan yoki hub almashgan bo'lsa kadr yuborilmaydi.
    if (frame && frame.length <= THUMBNAIL_MAX_BYTES && mine === generation) {
      await client.upload(PATH, frame, 'image/jpeg');
    }
  } catch (err) {
    // Dars tugagan (409): keyingi heartbeat direktiva bilan qayta boshlaydi. Boshqa xato — bitta kadr tushadi.
    if (err instanceof HubError && err.status === 409 && mine === generation) stopThumbnails();
  } finally {
    busy = false;
  }
}

// null — sahifa olinmaydi (chrome://, xato sahifasi, Web Store, ruxsat yo'q): sikl buzilmaydi.
async function capture(maxWidth: number): Promise<Uint8Array<ArrayBuffer> | null> {
  let dataUrl: string;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    dataUrl = await Promise.race([
      chrome.tabs.captureVisibleTab(undefined, { format: 'jpeg', quality: Math.round(QUALITY * 100) }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('capture timeout')), CAPTURE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const captured = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([captured], { type: 'image/jpeg' }));
  try {
    if (bitmap.width <= maxWidth) return captured;
    const width = maxWidth;
    const height = Math.max(1, Math.round((bitmap.height * maxWidth) / bitmap.width));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
