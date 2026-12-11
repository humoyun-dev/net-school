// Oboi qulfi (os.lockWallpaper) uchun sessiya ichidagi qo'riqchi: Windows'ning NoChangingWallPaper siyosati faqat
// Sozlamalarni to'sadi, rasmga o'ng tugma yoki boshqa dastur oboini baribir almashtiradi (2026-12-11, haqiqiy PC).
// Qoida yoqilganda joriy oboi nusxalanib eslab qolinadi va o'zgarsa qaytariladi; qoida o'chsa unutiladi.
// Maktab oboi rasmi bo'lsa maqsad shu rasm: qulf yoqiq — qulflanadi, o'chiq — har yangi sha256'da bir marta qo'yiladi.
import type { WallpaperTarget } from './wallpaper-image.ts';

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
  // Oxirgi qo'yilgan maktab rasmining sha256'i (qulf o'chiq paytda har rasm bir marta qo'yiladi).
  loadApplied(): string | null;
  saveApplied(sha256: string): void;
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
  #applied: string | null;

  constructor(port: WallpaperPort, store: WallpaperStore, log: (message: string, err: unknown) => void) {
    this.#port = port;
    this.#store = store;
    this.#log = log;
    this.#locked = store.load();
    this.#applied = store.loadApplied();
    if (this.#locked !== null) this.#ours = [this.#locked];
  }

  tick(on: boolean, image: WallpaperTarget | null = null): void {
    try {
      this.#tick(on, image);
    } catch (err) {
      this.#log('wallpaper guard', err);
    }
  }

  #markApplied(sha256: string): void {
    if (this.#applied === sha256) return;
    this.#store.saveApplied(sha256);
    this.#applied = sha256;
  }

  #tick(on: boolean, image: WallpaperTarget | null): void {
    const target = image?.path ?? null;
    if (!on) {
      if (this.#locked !== null) this.#store.save(null);
      this.#locked = null;
      this.#ours = [];
      this.#on = false;
      if (image && target !== null && this.#applied !== image.sha256) {
        this.#port.set(target);
        this.#markApplied(image.sha256);
      }
      return;
    }
    if (!this.#on) {
      this.#on = true;
      this.#port.refreshPolicy();
    }
    // Rasm hali yuklanmoqda: eski oboini qulflab yubormaymiz (tayyor bo'lgach rasm qulflanadi).
    if (image && target === null && this.#locked === null) return;
    const current = this.#port.get();
    if (target !== null && this.#locked !== target) {
      this.#locked = target;
      this.#ours = [target];
      this.#store.save(target);
    } else if (this.#locked === null) {
      this.#locked = current === '' ? '' : this.#port.keep(current);
      this.#ours = [this.#locked, current];
      this.#store.save(this.#locked);
      return;
    }
    if (!this.#ours.some((p) => same(p, current))) {
      this.#port.set(this.#locked);
      const after = this.#port.get();
      // Qaytmagan bo'lsa o'quvchining oboisi "bizniki" deb olinmaydi: keyingi tick yana urinadi.
      if (same(after, current)) throw new Error(`oboi qaytmadi: ${current}`);
      if (!this.#ours.some((p) => same(p, after))) this.#ours.push(after);
    }
    if (image && target !== null) this.#markApplied(image.sha256);
  }
}
