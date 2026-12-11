// Oboi qulfi (os.lockWallpaper) uchun sessiya ichidagi qo'riqchi: Windows'ning NoChangingWallPaper siyosati faqat
// Sozlamalarni to'sadi, rasmga o'ng tugma yoki boshqa dastur oboini baribir almashtiradi (2026-12-11, haqiqiy PC).
// Qoida yoqilganda joriy oboi nusxalanib eslab qolinadi va o'zgarsa qaytariladi; qoida o'chsa unutiladi.

export interface WallpaperPort {
  // Joriy oboi fayli ('' — rasm yo'q, rang).
  get(): string;
  set(path: string): void;
  // Qulflangan oboi nusxasi (fayl yo'qolsa ham qaytarish mumkin bo'lsin); nusxalab bo'lmasa asl yo'l.
  keep(path: string): string;
  // Explorer va Sozlamalar siyosatni qayta o'qisin (chiqib-kirishsiz).
  refreshPolicy(): void;
}

export interface WallpaperStore {
  load(): string | null;
  save(path: string | null): void;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class WallpaperGuard {
  readonly #port: WallpaperPort;
  readonly #store: WallpaperStore;
  readonly #log: (message: string, err: unknown) => void;
  #locked: string | null;
  // set()dan keyin Windows qaytaradigan yo'l qulflangandan farq qilishi mumkin (masalan TranscodedWallpaper).
  #ours: string[] = [];
  #on = false;

  constructor(port: WallpaperPort, store: WallpaperStore, log: (message: string, err: unknown) => void) {
    this.#port = port;
    this.#store = store;
    this.#log = log;
    this.#locked = store.load();
    if (this.#locked !== null) this.#ours = [this.#locked];
  }

  tick(on: boolean): void {
    try {
      this.#tick(on);
    } catch (err) {
      this.#log('wallpaper guard', err);
    }
  }

  #tick(on: boolean): void {
    if (!on) {
      if (this.#locked !== null) this.#store.save(null);
      this.#locked = null;
      this.#ours = [];
      this.#on = false;
      return;
    }
    if (!this.#on) {
      this.#on = true;
      this.#port.refreshPolicy();
    }
    const current = this.#port.get();
    if (this.#locked === null) {
      this.#locked = current === '' ? '' : this.#port.keep(current);
      this.#ours = [this.#locked, current];
      this.#store.save(this.#locked);
      return;
    }
    if (this.#ours.some((p) => same(p, current))) return;
    this.#port.set(this.#locked);
    const after = this.#port.get();
    // Qaytmagan bo'lsa o'quvchining oboisi "bizniki" deb olinmaydi: keyingi tick yana urinadi.
    if (same(after, current)) throw new Error(`oboi qaytmadi: ${current}`);
    if (!this.#ours.some((p) => same(p, after))) this.#ours.push(after);
  }
}
