import { type ShowAccess, showAccessSchema } from '@netschool/contracts';
import type { HubClient } from './hub-client.ts';

// Ulanolmagan ko'rsatuv shuncha vaqt qayta ochilmaydi (o'quvchi ekrani miltillamaydi).
const RETRY_AFTER_FAILURE_MS = 60_000;

// Tomosha oynasining sessiyasi faqat o'z fayllarini va hub'ning o'zini (https/wss, aynan shu host va port) yuklaydi.
export function allowedShowUrl(url: string, hubOrigin: string): boolean {
  if (!URL.canParse(url)) return false;
  const target = new URL(url);
  if (target.protocol === 'file:') return true;
  return (target.protocol === 'https:' || target.protocol === 'wss:') && target.host === new URL(hubOrigin).host;
}

// P2a: heartbeat'dagi ko'rsatuv id'si bo'yicha o'qituvchi ekrani oynasini ochadi va yopadi. Oyna butun ekranli va
// o'quvchi yopa olmaydi, shuning uchun ko'rsatadigan narsa bo'lmasa (aloqa yo'q, ulanolmadi, bloklangan) darhol
// yopiladi.
export class ShowController {
  readonly #hub: Pick<HubClient, 'json'>;
  readonly #open: (access: ShowAccess) => void;
  readonly #close: () => void;
  readonly #locked: () => boolean;
  readonly #now: () => number;
  #current: string | null = null;
  #failed: { id: string; at: number } | null = null;

  constructor(deps: {
    hub: Pick<HubClient, 'json'>;
    open: (access: ShowAccess) => void;
    close: () => void;
    locked?: () => boolean;
    now?: () => number;
  }) {
    this.#hub = deps.hub;
    this.#open = deps.open;
    this.#close = deps.close;
    this.#locked = deps.locked ?? (() => false);
    this.#now = deps.now ?? (() => performance.now());
  }

  // showId null — ko'rsatuv yo'q yoki hub bilan aloqa yo'q.
  async onHeartbeat(showId: string | null): Promise<void> {
    const target = this.#locked() ? null : showId;
    if (this.#current !== null && this.#current !== target) this.#drop();
    if (target === null || this.#current === target) return;
    if (this.#failed?.id === target && this.#now() - this.#failed.at < RETRY_AFTER_FAILURE_MS) return;
    try {
      const access = await this.#hub.json('GET', '/api/v1/device/show', undefined, showAccessSchema);
      this.#open(access);
      this.#current = target;
    } catch {
      // Keyingi heartbeat'da qayta uriniladi.
    }
  }

  // Oyna ulanolmadi, uzildi yoki video kelmadi.
  windowFailed(): void {
    if (this.#current === null) return;
    this.#failed = { id: this.#current, at: this.#now() };
    this.#drop();
  }

  // Oyna kutilmaganda yo'qoldi (renderer qulashi): keyingi heartbeat qayta ochadi.
  windowGone(): void {
    this.#current = null;
  }

  #drop(): void {
    this.#current = null;
    this.#close();
  }
}
