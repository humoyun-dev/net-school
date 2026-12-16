import { HubError } from './hub-client.ts';

// Ekran yozuvi yadrosi (platformadan mustaqil): sink bo'laklarni beradi, uploader hub'ga yuklaydi.
// Haqiqiy ekran olish (Electron) va HTTP yuklash src/main'da shu portlarni amalga oshiradi.
export interface RecordingSegment {
  seq: number;
  startedAt: number;
  durationMs: number;
  bytes: Buffer;
}

export interface RecordingOptions {
  segmentSeconds: number;
  fps: number;
  maxWidth: number;
  bitrateKbps: number;
}

// Bitta start()..stop() davomida har `segmentSeconds`da bitta bo'lak. seq qat'iy o'sadi va qayta ishga tushirishdan
// omon qoladi (hub'da (dars, qurilma, seq) noyob): amalda bo'lak boshlangan vaqtning epoch soniyalari.
// start() rad etsa — shu qurilma ekranni yoza olmaydi (state 'unsupported').
export interface RecordingSink {
  start(opts: RecordingOptions): Promise<void>;
  // Bir marta ulanadi (ScreenRecorder konstruktorida); sink har start()da shu callback'ni chaqiraveradi.
  onSegment(cb: (seg: RecordingSegment) => void): void;
  // Bir marta ulanadi: start() muvaffaqiyatli bo'lgach ekran olish uzilsa (oqim tugadi, oyna ishdan chiqdi) chaqiriladi.
  onFailed(cb: () => void): void;
  stop(): Promise<void>;
}

// Hub ack'ida resolve bo'ladi; xatoda tashlaydi. `permanent: true` (hub 4xx) — bo'lak hech qachon qabul qilinmaydi:
// ScreenRecorder uni tashlab keyingisiga o'tadi. Boshqa xato (5xx, tarmoq, timeout) — vaqtinchalik, qayta uriniladi.
export interface RecordingUploader {
  upload(seg: RecordingSegment): Promise<void>;
}

// Hub HTTP 4xx (408/429 dan tashqari) — qayta urinish foyda bermaydi.
export function isPermanentUploadError(e: unknown): boolean {
  if (!(e instanceof HubError) || e.kind !== 'http' || e.status === null) return false;
  return e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

export type RecordingState = 'off' | 'on' | 'uploading' | 'buffering' | 'unsupported';

export class ScreenRecorder {
  readonly #sink: RecordingSink;
  readonly #uploader: RecordingUploader;
  readonly #maxBufferBytes: number;
  readonly #backoffMin: number;
  readonly #backoffMax: number;
  #running = false;
  #unsupported = false;
  // stop()/start() har yangi sessiyada oshadi: eski sessiyaning kechikkan natijalari e'tiborsiz qoladi.
  #gen = 0;
  #queue: RecordingSegment[] = [];
  #bytes = 0;
  #inFlight = false;
  #backoff: number;
  #retryTimer: NodeJS.Timeout | null = null;

  constructor(deps: {
    sink: RecordingSink;
    uploader: RecordingUploader;
    maxBufferBytes: number;
    backoffMinMs?: number;
    backoffMaxMs?: number;
  }) {
    this.#sink = deps.sink;
    this.#uploader = deps.uploader;
    this.#maxBufferBytes = deps.maxBufferBytes;
    this.#backoffMin = deps.backoffMinMs ?? 1_000;
    this.#backoffMax = deps.backoffMaxMs ?? 30_000;
    this.#backoff = this.#backoffMin;
    this.#sink.onSegment((seg) => this.#enqueue(seg));
    this.#sink.onFailed(() => void this.#failed());
  }

  state(): RecordingState {
    if (this.#unsupported) return 'unsupported';
    if (!this.#running) return 'off';
    if (this.#inFlight) return 'uploading';
    return this.#queue.length > 0 ? 'buffering' : 'on';
  }

  // Har heartbeat'da chaqirilishi mumkin: ishlab turgan (yoki 'unsupported') yozuvda hech narsa qilmaydi.
  // shortcut: yo'riqnoma o'zgarsa qayta ishga tushirilmaydi, keyingi darsda (stop) yangilanadi.
  async start(directive: RecordingOptions): Promise<void> {
    if (this.#running || this.#unsupported) return;
    this.#running = true;
    const gen = ++this.#gen;
    try {
      await this.#sink.start({
        segmentSeconds: directive.segmentSeconds,
        fps: directive.fps,
        maxWidth: directive.maxWidth,
        bitrateKbps: directive.bitrateKbps,
      });
    } catch {
      if (gen !== this.#gen) return; // kutish paytida stop() bo'lgan
      this.#running = false;
      this.#unsupported = true;
      // Yarim ochilgan sink oqib qolmasin.
      await this.#sink.stop().catch(() => undefined);
      return;
    }
    // start() kutilayotganda stop() kelgan: sink ishga tushib bo'ldi, lekin yozuv endi kerak emas (maxfiylik).
    // Yangi sessiya allaqachon boshlangan bo'lsa unga tegmaymiz (sink chaqiruvlarini ketma-ketlashtirish — sink'ning vazifasi).
    if (gen !== this.#gen && !this.#running) await this.#sink.stop().catch(() => undefined);
  }

  async stop(): Promise<void> {
    this.#unsupported = false;
    if (!this.#running) return;
    this.#running = false;
    this.#gen++;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#queue = [];
    this.#bytes = 0;
    this.#backoff = this.#backoffMin;
    await this.#sink.stop().catch(() => undefined);
  }

  // Ekran olish yozuv paytida uzildi: yolg'on «yozilmoqda» demaymiz — holat 'unsupported' (keyingi dars/stop() gacha).
  async #failed(): Promise<void> {
    if (!this.#running) return;
    this.#running = false;
    this.#unsupported = true;
    this.#gen++;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#queue = [];
    this.#bytes = 0;
    this.#backoff = this.#backoffMin;
    await this.#sink.stop().catch(() => undefined);
  }

  #enqueue(seg: RecordingSegment): void {
    if (!this.#running) return;
    // Xotira cheklanadi: uzoq uzilishda eng eski bo'laklar tashlanadi (yangisi har doim saqlanadi).
    while (this.#queue.length > 0 && this.#bytes + seg.bytes.length > this.#maxBufferBytes) {
      const old = this.#queue.shift();
      if (old) this.#bytes -= old.bytes.length;
    }
    this.#queue.push(seg);
    this.#bytes += seg.bytes.length;
    void this.#pump();
  }

  // Bir vaqtda bitta yuklash, seq tartibida (navbat sink tartibida to'ladi).
  async #pump(): Promise<void> {
    if (this.#inFlight || this.#retryTimer || !this.#running) return;
    const seg = this.#queue[0];
    if (!seg) return;
    const gen = this.#gen;
    this.#inFlight = true;
    let ok = false;
    let permanent = false;
    try {
      await this.#uploader.upload(seg);
      ok = true;
    } catch (e) {
      // Doimiy rad etilgan bo'lak abadiy qayta urinilib qurilmani to'sib qo'ymasin: tashlanadi (admin pleyeri bo'shliqni ko'rsatadi).
      permanent = isPermanentUploadError(e);
    }
    this.#inFlight = false;
    if (gen !== this.#gen) {
      // Eski sessiyaning kechikkan natijasi: yangi sessiya faqat band bayroqni bo'shatishni kutgan edi.
      if (this.#running) void this.#pump();
      return;
    }
    // Yuklash paytida bufer to'lib seg tashlangan bo'lishi mumkin: faqat hali navbatda bo'lsa o'chiramiz.
    if (ok || permanent) {
      this.#backoff = this.#backoffMin;
      const i = this.#queue.indexOf(seg);
      if (i >= 0) {
        this.#queue.splice(i, 1);
        this.#bytes -= seg.bytes.length;
      }
      void this.#pump();
      return;
    }
    const delay = this.#backoff;
    this.#backoff = Math.min(this.#backoff * 2, this.#backoffMax);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      void this.#pump();
    }, delay);
  }
}
