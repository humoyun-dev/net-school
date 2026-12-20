import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SpoolEntry, SpoolStore } from '../core/recording.ts';

// Fayl nomi: `<startedAt>_<seq>_<durationMs>_<lessonId>.webm` (sink yozadi). lessonId (UUID) ichida `_` yo'q, lekin
// baribir 3-`_`dan keyingi hamma narsa lessonId deb olinadi. `size` fayldan. Darssiz bo'lakda lessonId o'rnida NO_LESSON.
const NAME = /^(\d+)_(\d+)_(\d+)_([A-Za-z0-9_-]+)\.webm$/;
export const NO_LESSON = 'none';

// Diskdagi spool: faqat tugallangan `*.webm` fayllar (sink `.part` temp'ga yozib rename qiladi) ko'rinadi.
export class FileSpoolStore implements SpoolStore {
  readonly #dir: string;
  readonly #archiveDir: string | null;

  // archiveDir berilsa hub qabul qilgan bo'laklar o'chirilmay shu papkaga ko'chadi (pruneArchive tozalaydi).
  constructor(dir: string, archiveDir: string | null = null) {
    this.#dir = dir;
    this.#archiveDir = archiveDir;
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
        lessonId: m[4] === NO_LESSON ? null : (m[4] as string),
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

  async archive(key: string): Promise<void> {
    if (!this.#archiveDir) return this.remove(key);
    await mkdir(this.#archiveDir, { recursive: true });
    try {
      await rename(this.#path(key), join(this.#archiveDir, key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; // evict bilan poyga: fayl allaqachon yo'q
    }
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

// Kompyuterdagi arxiv: `maxAgeMs`dan eski (bo'lak boshlangan vaqt bo'yicha) va jami `maxBytes`dan oshgan eng eski
// bo'laklar o'chiriladi. Faqat bizning nomdagi `.webm` fayllarga tegiladi. Qaytaradi: o'chirilganlar soni.
export async function pruneArchive(dir: string, now: number, maxAgeMs: number, maxBytes: number): Promise<number> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }
  const files: { name: string; startedAt: number; size: number }[] = [];
  for (const name of names) {
    const m = NAME.exec(name);
    if (!m) continue;
    try {
      files.push({ name, startedAt: Number(m[1]), size: (await stat(join(dir, name))).size });
    } catch {}
  }
  files.sort((a, b) => a.startedAt - b.startedAt);
  let total = files.reduce((n, f) => n + f.size, 0);
  let removed = 0;
  for (const f of files) {
    if (f.startedAt >= now - maxAgeMs && total <= maxBytes) break;
    await rm(join(dir, f.name), { force: true });
    total -= f.size;
    removed++;
  }
  return removed;
}
