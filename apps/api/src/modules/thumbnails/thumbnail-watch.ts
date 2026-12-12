import { Injectable } from '@nestjs/common';

// Admin xona oqimi qurilmalarni "kuzatilmoqda" qiladi (ulanish soni bilan): kuzatilmasa qurilma rasm yubormaydi.
// Faqat jarayon xotirasida: API bitta jarayon (miniatura do'koni ham shunday).
@Injectable()
export class ThumbnailWatch {
  readonly #counts = new Map<string, number>();

  // Qaytgan funksiya bir marta ishlaydi: qayta chaqirish hisoblagichni ikki marta kamaytirmaydi.
  watch(deviceIds: Iterable<string>): () => void {
    const ids = [...new Set(deviceIds)];
    for (const id of ids) this.#counts.set(id, (this.#counts.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const id of ids) {
        const left = (this.#counts.get(id) ?? 0) - 1;
        if (left > 0) this.#counts.set(id, left);
        else this.#counts.delete(id);
      }
    };
  }

  isWatched(deviceId: string): boolean {
    return this.#counts.has(deviceId);
  }
}
