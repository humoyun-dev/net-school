import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { WallpaperImage } from '@netschool/contracts';
import type { HubClient } from './hub-client.ts';

// Maktab oboi rasmi: hub'dan imzo bilan yuklanadi, SHA-256 tekshiriladi va faqat shundan keyin `<sha256>.<jpg|png>`
// bo'lib qoladi. tick() 2 soniyada o'qiydi: bu yerda tarmoq kutilmaydi, yuklash fonda ketadi.
export interface WallpaperTarget {
  sha256: string;
  // Tekshirilgan fayl yo'li; tayyor bo'lmaguncha null (hech qachon qo'yilmaydi).
  path: string | null;
}

const RETRY_MS = 60_000;
const KEPT = /^[0-9a-f]{64}\.(jpg|png)$|\.part$/;

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export class WallpaperImages {
  readonly #hub: Pick<HubClient, 'download'>;
  readonly #dir: string;
  readonly #now: () => number;
  readonly #log: (message: string, err: unknown) => void;
  #ready: { sha256: string; path: string } | null = null;
  #busy = false;
  #failed: { sha256: string; at: number } | null = null;

  constructor(deps: {
    hub: Pick<HubClient, 'download'>;
    dir: string;
    now?: () => number;
    log: (message: string, err: unknown) => void;
  }) {
    this.#hub = deps.hub;
    this.#dir = deps.dir;
    this.#now = deps.now ?? Date.now;
    this.#log = deps.log;
  }

  target(image: WallpaperImage | null): WallpaperTarget | null {
    if (image === null) return null;
    if (this.#ready?.sha256 === image.sha256) return this.#ready;
    const retryLater = this.#failed?.sha256 === image.sha256 && this.#now() - this.#failed.at < RETRY_MS;
    if (!this.#busy && !retryLater) {
      this.#busy = true;
      void this.#ensure(image).finally(() => {
        this.#busy = false;
      });
    }
    return { sha256: image.sha256, path: null };
  }

  async #ensure(image: WallpaperImage): Promise<void> {
    const final = join(this.#dir, `${image.sha256}.${image.contentType === 'image/png' ? 'png' : 'jpg'}`);
    const temp = join(this.#dir, `${randomUUID()}.part`);
    try {
      await mkdir(this.#dir, { recursive: true });
      // Oldingi ishga tushishdan qolgan fayl ham qayta tekshiriladi (diskda o'zgartirilgan bo'lishi mumkin).
      if (
        !(await sha256Of(final).then(
          (h) => h === image.sha256,
          () => false,
        ))
      ) {
        await this.#hub.download(`/api/v1/device/wallpaper/${image.sha256}`, temp, image.size);
        if ((await sha256Of(temp)) !== image.sha256) throw new Error('downloaded wallpaper does not match its sha256');
        await rm(final, { force: true });
        await rename(temp, final);
      }
      this.#ready = { sha256: image.sha256, path: final };
      this.#failed = null;
      // Faqat joriy rasm qoladi.
      for (const name of await readdir(this.#dir)) {
        if (KEPT.test(name) && name !== `${image.sha256}.${final.slice(-3)}`) {
          await rm(join(this.#dir, name), { force: true }).catch(() => undefined);
        }
      }
    } catch (err) {
      this.#failed = { sha256: image.sha256, at: this.#now() };
      this.#log('wallpaper image', err);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
}
