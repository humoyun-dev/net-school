import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron';
import { captureFailureCode, type RecordingSink, type RecordingStartOptions } from '../core/recording.ts';
import type { RecorderStart } from '../preload/recorder-bridge.ts';
import { hardenContents, windowPreferences } from './security.ts';

const START_TIMEOUT_MS = 15_000;
const CANCELLED = 'recording cancelled';
// stop(): renderer oxirgi bo'lakni yuborib 'stopped' deguncha kutish chegarasi (osilgan renderer to'xtatishni to'sib qo'ymasin).
const FLUSH_TIMEOUT_MS = 8_000;
// Windows antivirus/indekslovchi faylni soniyalab ushlashi mumkin: 5 urinish, kutish oshib boradi (100+200+300+400+500 = ~1.5 s).
const RENAME_RETRIES = 5;
const RENAME_RETRY_MS = 100;
// Hub'ning maxSegmentBytes chegarasi (32 MiB): kattaroq bo'lak hech qachon qabul qilinmaydi va qayta urinishni to'sib qo'yardi.
const MAX_SEGMENT_BYTES = 32 * 1024 * 1024;

// Ekran yozuvi: yashirin sandbox oyna (MediaRecorder DOM API, shuning uchun renderer'da) ekranni oladi va tayyor
// WebM bo'laklarini IPC orqali beradi; sink ularni diskdagi spool'ga yozadi (yadroga bayt bermaydi).
// Fayl nomi: `<startedAt>_<seq>_<durationMs>_<lessonId>.webm` (FileSpoolStore shuni parse qiladi); avval `.part` temp'ga
// yoziladi, tugagach rename qilinadi — ro'yxat yarim yozilgan faylni ko'rmaydi. seq = bo'lak boshlangan vaqtning epoch soniyalari: qayta ishga tushirishdan keyin
// ham hub'dagi (dars, qurilma, seq) bilan to'qnashmaydi, tartibi saqlanadi, qayta yuborish bir xil seq (idempotent).
// shortcut: int32 chegarasi (2038-yil), hub ustuni kengaytirilganda olib tashlanadi. start()/stop() ketma-ket bajariladi.
export class ElectronRecorderSink implements RecordingSink {
  readonly #preload: string;
  readonly #page: string;
  readonly #spoolDir: string;
  #lessonId = '';
  // Hali diskka yozilayotgan bo'laklar: stop() ularni kutadi.
  readonly #writes = new Set<Promise<void>>();
  // stop() oxirgi bo'lakni kutayotganda renderer 'stopped' deganda resolve bo'ladi.
  #stopped: (() => void) | null = null;
  // stop() chaqirilgandan keyingi (keyingi start()gacha) oyna o'limi core'ga onFailed sifatida yetmaydi.
  #stopping = false;
  #onFailed: ((reason: string) => void) | null = null;
  #win: BrowserWindow | null = null;
  #lastSeq = -1;
  // stop() har chaqirilganda oshadi: undan oldin navbatga qo'yilgan start() hech narsa ochmaydi.
  #gen = 0;
  #tail: Promise<unknown> = Promise.resolve();
  // Kutilayotgan start() uchun: renderer xabari yoki bekor qilish.
  #settle: { ok(): void; fail(err: Error): void } | null = null;

  constructor(opts: { preload: string; rendererDir: string; spoolDir: string }) {
    this.#spoolDir = opts.spoolDir;
    this.#preload = opts.preload;
    this.#page = join(opts.rendererDir, 'recorder.html');
    // Faqat shu sink'ning oynasidan kelgan xabarlar qabul qilinadi.
    const mine = (e: Electron.IpcMainEvent) =>
      this.#win !== null && !this.#win.isDestroyed() && e.sender === this.#win.webContents;
    ipcMain.on('recorder:started', (e) => {
      if (mine(e)) this.#settle?.ok();
    });
    ipcMain.on('recorder:stopped', (e) => {
      if (mine(e)) this.#stopped?.();
    });
    ipcMain.on('recorder:failed', (e, reason: unknown) => {
      if (!mine(e)) return;
      const code = captureFailureCode(reason);
      if (this.#settle) this.#settle.fail(new Error(code));
      else this.#died(this.#win, code); // yozish paytida oqim uzildi
    });
    ipcMain.on('recorder:segment', (e, seg: unknown) => {
      if (mine(e)) this.#segment(seg);
    });
  }

  onFailed(cb: (reason: string) => void): void {
    this.#onFailed = cb;
  }

  start(opts: RecordingStartOptions): Promise<void> {
    const gen = this.#gen;
    return this.#serial(() => this.#start(opts, gen));
  }

  // Kutilayotgan start()ni darhol bekor qiladi; ishlayotgan yozuvda oxirgi bo'lakni yozdirib (chegaralangan kutish),
  // so'ng oynani yopadi. Ikki marta chaqirish zararsiz.
  stop(): Promise<void> {
    this.#gen++;
    this.#stopping = true;
    this.#settle?.fail(new Error(CANCELLED));
    return this.#serial(() => this.#stop());
  }

  async #stop(): Promise<void> {
    const win = this.#win;
    // Har qanday xatoda ham oyna yopiladi (yashirin oyna ekranni olishda davom etmasin).
    try {
      if (win && !win.isDestroyed()) {
        const flushed = new Promise<void>((resolve) => {
          this.#stopped = resolve;
        });
        const timer = setTimeout(() => this.#stopped?.(), FLUSH_TIMEOUT_MS);
        try {
          win.webContents.send('recorder:stop');
          await flushed;
        } finally {
          clearTimeout(timer);
          this.#stopped = null;
        }
      }
      // Yozilayotgan fayllar yakunlansin (oxirgi bo'lak yo'qolmasin), keyin oyna yopiladi.
      await Promise.allSettled([...this.#writes]);
    } finally {
      this.#destroy();
    }
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(fn, fn);
    this.#tail = next.catch(() => undefined);
    return next;
  }

  async #start(opts: RecordingStartOptions, gen: number): Promise<void> {
    // lessonId fayl nomiga kiradi: yo'l ajratgichlariga yo'l qo'yilmaydi.
    if (!/^[A-Za-z0-9_-]+$/.test(opts.lessonId)) throw new Error('invalid lessonId');
    this.#stopping = false;
    this.#destroy();
    if (gen !== this.#gen) throw new Error(CANCELLED);
    const display = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
    if (!source) throw new Error('no_screen');
    if (gen !== this.#gen) throw new Error(CANCELLED);

    // Haqiqiy piksellar `maxWidth`dan kengroq bo'lsa, nisbat saqlanib kichraytiriladi (kattalashtirilmaydi).
    const width = display.size.width * display.scaleFactor;
    const height = display.size.height * display.scaleFactor;
    const scale = Math.min(1, opts.maxWidth / width);
    const start: RecorderStart = {
      sourceId: source.id,
      fps: opts.fps,
      maxWidth: Math.max(1, Math.round(width * scale)),
      maxHeight: Math.max(1, Math.round(height * scale)),
      bitrateKbps: opts.bitrateKbps,
      segmentSeconds: opts.segmentSeconds,
    };

    // Alohida sessiya: faqat ekran olish (`media`) ruxsat, tarmoq yo'q.
    const recorder = session.fromPartition('netschool-recorder');
    recorder.setPermissionRequestHandler((_c, permission, callback) => callback(permission === 'media'));
    recorder.setPermissionCheckHandler((_c, permission) => permission === 'media');
    recorder.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }));
    const win = new BrowserWindow({
      show: false,
      width: 1,
      height: 1,
      // Yashirin oyna sekinlashtirilsa MediaRecorder bo'laklari to'xtab qoladi.
      webPreferences: { ...windowPreferences(this.#preload), session: recorder, backgroundThrottling: false },
    });
    hardenContents(win.webContents);
    win.setMenu(null);
    this.#win = win;
    this.#lessonId = opts.lessonId;
    this.#lastSeq = -1;
    win.on('closed', () => this.#died(win, 'window_closed'));

    const timer: { id?: NodeJS.Timeout } = {};
    const started = new Promise<void>((ok, fail) => {
      this.#settle = { ok, fail };
      timer.id = setTimeout(() => fail(new Error('start_timeout')), START_TIMEOUT_MS);
    });
    win.webContents.on('render-process-gone', () => {
      if (this.#settle) this.#settle.fail(new Error('renderer_gone'));
      else this.#died(win, 'renderer_gone');
    });
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send('recorder:start', start);
    });
    try {
      void win.loadFile(this.#page).catch(() => this.#settle?.fail(new Error('load_failed')));
      await started;
    } catch (err) {
      this.#destroy();
      throw err;
    } finally {
      clearTimeout(timer.id);
      this.#settle = null;
    }
  }

  #destroy(): void {
    const win = this.#win;
    this.#win = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  // Oyna yozish paytida o'ldi (oqim tugadi, renderer qulab tushdi, oyna yopildi): ScreenRecorder'ga xabar beramiz.
  // Bizning o'z #destroy()imiz #win'ni oldin null qiladi, shuning uchun u bu yerga kelmaydi.
  #died(win: BrowserWindow | null, reason: string): void {
    if (!win || this.#win !== win) return;
    this.#destroy();
    this.#stopped?.(); // stop() oxirgi bo'lakni kutayotgan bo'lsa, oyna ketdi: kutish tugaydi
    if (!this.#stopping) this.#onFailed?.(reason);
  }

  // Rad etishda faqat sabab yoziladi (ekran baytlari hech qachon logga tushmaydi).
  #segment(raw: unknown): void {
    const reject = (why: string): void => {
      console.error(`recorder: segment rejected (${why})`);
    };
    const seg = raw as { startedAt?: unknown; durationMs?: unknown; bytes?: unknown } | null;
    // Renderer ArrayBuffer yuboradi; Uint8Array/Buffer ham qabul qilinadi.
    const bytes =
      seg?.bytes instanceof ArrayBuffer
        ? Buffer.from(new Uint8Array(seg.bytes))
        : seg?.bytes instanceof Uint8Array
          ? Buffer.from(seg.bytes)
          : null;
    if (!seg || !bytes || bytes.length === 0) {
      reject('no bytes');
      return;
    }
    if (bytes.length > MAX_SEGMENT_BYTES) {
      reject('too large');
      return;
    }
    const { startedAt, durationMs } = seg;
    if (typeof startedAt !== 'number' || !Number.isInteger(startedAt) || startedAt <= 0) {
      reject('startedAt');
      return;
    }
    if (typeof durationMs !== 'number' || !Number.isInteger(durationMs) || durationMs < 1) {
      reject('durationMs');
      return;
    }
    // Bir soniyada ikkita bo'lak chiqsa ham seq qat'iy o'sadi.
    const seq = Math.max(Math.floor(startedAt / 1000), this.#lastSeq + 1);
    this.#lastSeq = seq;
    const write = this.#write(`${startedAt}_${seq}_${durationMs}_${this.#lessonId}.webm`, bytes).catch(
      (err: unknown) => {
        console.error(`recorder: spool write failed (${(err as NodeJS.ErrnoException | null)?.code ?? 'error'})`);
      },
    );
    this.#writes.add(write);
    void write.finally(() => this.#writes.delete(write));
  }

  // Temp nomga yozib, so'ng rename: spool ro'yxati faqat tugallangan fayllarni ko'radi.
  async #write(name: string, bytes: Buffer): Promise<void> {
    await mkdir(this.#spoolDir, { recursive: true });
    const temp = join(this.#spoolDir, `.${randomUUID()}.part`);
    try {
      await writeFile(temp, bytes, { mode: 0o600 });
      // Windows: antivirus/indekslovchi faylni ushlab tursa rename EPERM/EBUSY beradi; qisqa kutib qayta uriniladi.
      const dest = join(this.#spoolDir, name);
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(temp, dest);
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (attempt >= RENAME_RETRIES || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
          await new Promise((r) => setTimeout(r, RENAME_RETRY_MS * (attempt + 1)));
        }
      }
    } catch (err) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}
