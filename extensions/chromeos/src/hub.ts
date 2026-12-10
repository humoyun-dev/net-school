import type { DeviceIdentity } from './identity.ts';
import { readState, writeState } from './state.ts';

export class HubError extends Error {
  readonly status: number | null;
  readonly code: string;

  constructor(status: number | null, code: string) {
    super(`hub: ${code}`);
    this.name = 'HubError';
    this.status = status;
    this.code = code;
  }
}

const TIMEOUT_MS = 10_000;
// Hub javobidagi `Date` (soniya aniqligida) bilan qurilma soati shundan ko'p farq qilsa, imzo soati tuzatiladi.
const CLOCK_SKEW_TOLERANCE_MS = 5_000;

// Service worker ichidagi barcha imzolangan so'rovlar ketma-ket: timestamp tartibi hub'ga yetib borish tartibi bilan bir.
let offsetMs = 0;
let tail: Promise<unknown> = Promise.resolve();

// Timestamp yuborishdan OLDIN saqlanadi: SW o'lib qayta tug'ilsa yoki soat orqaga surilsa ham qat'iy o'sadi.
async function nextTimestamp(): Promise<number> {
  const ts = Math.max(Math.round(Date.now() + offsetMs), ((await readState('lastTs')) ?? 0) + 1);
  await writeState({ lastTs: ts });
  return ts;
}

// 401 dan keyin hub vaqtiga moslash. Saqlangan timestamp ham tuzatilgan soatga tortiladi: oynadan (±30 s) tashqaridagi
// kelajak timestamp'larni hub qabul qilmagan, aks holda qurilma o'sha kelajakdan davom etib abadiy rad etilardi.
async function syncClock(hubTimeMs: number): Promise<void> {
  const skew = hubTimeMs - Date.now();
  offsetMs = Math.abs(skew) > CLOCK_SKEW_TOLERANCE_MS ? skew : 0;
  const last = (await readState('lastTs')) ?? 0;
  await writeState({ lastTs: Math.min(last, Math.round(Date.now() + offsetMs) - 1) });
}

// Hub xato kodi; `conflict`ning aniq sababi (`device_retired`, `device_active`, ...) bo'lsa — o'sha.
function errorCode(text: string): string | null {
  try {
    const error = (JSON.parse(text) as { error?: { code?: unknown; reason?: unknown } }).error;
    const code = error?.reason ?? error?.code;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}

// Hub bilan HTTPS JSON. `device` berilsa so'rov ADR 0005 bo'yicha imzolanadi (`x-ns-*`), aks holda (claim) imzosiz.
// TLS — Chrome ishonch ombori, tekshiruv o'chirilmaydi; redirect kuzatilmaydi.
export class Hub {
  readonly origin: string;
  readonly #device: { id: string; identity: DeviceIdentity } | null;

  constructor(origin: string, device: { id: string; identity: DeviceIdentity } | null = null) {
    this.origin = origin;
    this.#device = device;
  }

  json(method: string, path: string, body?: unknown): Promise<unknown> {
    const bytes = body === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(body));
    return this.#queued(method, path, bytes, 'application/json');
  }

  // Ikkilik tana (JPEG miniatura): imzo aynan yuboriladigan baytlar ustida; boshqa so'rovlar bilan bir navbatda.
  upload(path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<unknown> {
    return this.#queued('POST', path, bytes, contentType);
  }

  #queued(method: string, path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<unknown> {
    const run = () => this.#exchange(method, path, bytes, contentType);
    const next = tail.then(run, run);
    tail = next.catch(() => undefined);
    return next;
  }

  async #exchange(method: string, path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<unknown> {
    let res = await this.#send(method, path, bytes, contentType);
    // 401: soat noto'g'ri bo'lishi mumkin — hub vaqtiga moslab bir marta qayta imzolanadi.
    if (res.status === 401 && this.#device) {
      const hubTime = Date.parse(res.headers.get('date') ?? '');
      if (Number.isFinite(hubTime)) await syncClock(hubTime);
      res = await this.#send(method, path, bytes, contentType);
    }
    const text = await res.text();
    if (!res.ok) throw new HubError(res.status, errorCode(text) ?? `http_${res.status}`);
    return text ? JSON.parse(text) : undefined;
  }

  async #send(method: string, path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<Response> {
    const headers: Record<string, string> = bytes.length ? { 'content-type': contentType } : {};
    if (this.#device) {
      const ts = await nextTimestamp();
      headers['x-ns-device-id'] = this.#device.id;
      headers['x-ns-timestamp'] = String(ts);
      headers['x-ns-signature'] = await this.#device.identity.sign(method, path, ts, bytes);
    }
    try {
      return await fetch(`${this.origin}${path}`, {
        method,
        headers,
        body: bytes.length ? bytes : undefined,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new HubError(null, err instanceof DOMException && err.name === 'TimeoutError' ? 'timeout' : 'network');
    }
  }
}
