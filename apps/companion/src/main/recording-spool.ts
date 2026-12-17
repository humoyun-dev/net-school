import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SpoolEntry, SpoolStore } from '../core/recording.ts';

// Fayl nomi: `<startedAt>_<seq>_<durationMs>_<lessonId>.webm` (sink yozadi). lessonId (UUID) ichida `_` yo'q, lekin
// baribir 3-`_`dan keyingi hamma narsa lessonId deb olinadi. `size` fayldan.
const NAME = /^(\d+)_(\d+)_(\d+)_([A-Za-z0-9_-]+)\.webm$/;

// Diskdagi spool: faqat tugallangan `*.webm` fayllar (sink `.part` temp'ga yozib rename qiladi) ko'rinadi.
export class FileSpoolStore implements SpoolStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async list(): Promise<SpoolEntry[]> {
    const out: SpoolEntry[] = [];
    for (const name of await this.#names()) {
      const m = NAME.exec(name);
      const size = await this.#size(name);
      // O'qib bo'lmaydigan (nom noto'g'ri yoki 0 bayt) fayl hech qachon yuborilmaydi: tozalanadi, navbatni to'smaydi.
      if (!m || size === null || size === 0) {
        if (size !== null) await this.remove(name);
        continue;
      }
      out.push({
        key: name,
        startedAt: Number(m[1]),
        seq: Number(m[2]),
        durationMs: Number(m[3]),
        lessonId: m[4] as string,
        size,
      });
    }
    return out.sort((a, b) => a.startedAt - b.startedAt || a.seq - b.seq);
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.#path(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.#path(key), { force: true }); // force: yo'q fayl (ENOENT) xato emas
  }

  async totalBytes(): Promise<number> {
    let total = 0;
    for (const name of await this.#names()) total += (await this.#size(name)) ?? 0;
    return total;
  }

  // `.part` temp'lar va boshqa narsalar chiqarib tashlanadi.
  async #names(): Promise<string[]> {
    try {
      return (await readdir(this.#dir)).filter((n) => n.endsWith('.webm') && !n.startsWith('.'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async #size(name: string): Promise<number | null> {
    try {
      const s = await stat(this.#path(name));
      return s.isFile() ? s.size : null;
    } catch {
      return null; // evict bilan poyga: fayl yo'q bo'ldi
    }
  }

  // Kalit faqat fayl nomi: yo'l ajratgichli kalit spool'dan chiqib ketmasin.
  #path(key: string): string {
    if (key !== key.replace(/[\\/]/g, '') || key === '..' || key === '.') throw new Error('invalid spool key');
    return join(this.#dir, key);
  }
}
