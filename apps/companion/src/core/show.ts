import { type ShowAccess, showAccessSchema } from '@netschool/contracts';
import type { HubClient } from './hub-client.ts';

// Tomosha oynasining sessiyasi faqat o'z fayllarini va hub'ning o'zini (https/wss, aynan shu host va port) yuklaydi.
export function allowedShowUrl(url: string, hubOrigin: string): boolean {
  if (!URL.canParse(url)) return false;
  const target = new URL(url);
  if (target.protocol === 'file:') return true;
  return (target.protocol === 'https:' || target.protocol === 'wss:') && target.host === new URL(hubOrigin).host;
}

// P2a: heartbeat'dagi `show` belgisi bo'yicha o'qituvchi ekrani oynasini ochadi va yopadi.
export class ShowController {
  readonly #hub: Pick<HubClient, 'json'>;
  readonly #open: (access: ShowAccess) => void;
  readonly #close: () => void;
  #active = false;

  constructor(deps: { hub: Pick<HubClient, 'json'>; open: (access: ShowAccess) => void; close: () => void }) {
    this.#hub = deps.hub;
    this.#open = deps.open;
    this.#close = deps.close;
  }

  async onHeartbeat(show: boolean): Promise<void> {
    if (!show) {
      if (this.#active) this.#close();
      this.#active = false;
      return;
    }
    if (this.#active) return;
    try {
      const access = await this.#hub.json('GET', '/api/v1/device/show', undefined, showAccessSchema);
      this.#open(access);
      this.#active = true;
    } catch {
      // Keyingi heartbeat'da qayta uriniladi.
    }
  }

  // Oyna kutilmaganda yo'qoldi (renderer qulashi): keyingi heartbeat qayta ochadi.
  windowGone(): void {
    this.#active = false;
  }
}
