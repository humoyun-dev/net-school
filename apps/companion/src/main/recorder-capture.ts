import { join } from 'node:path';
import { BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron';
import type { RecordingOptions, RecordingSegment, RecordingSink } from '../core/recording.ts';
import type { RecorderStart } from '../preload/recorder-bridge.ts';
import { hardenContents, windowPreferences } from './security.ts';

const START_TIMEOUT_MS = 15_000;
const CANCELLED = 'recording cancelled';

// Ekran yozuvi: yashirin sandbox oyna (MediaRecorder DOM API, shuning uchun renderer'da) ekranni oladi va tayyor
// WebM bo'laklarini IPC orqali beradi; seq'ni shu yerda (main) 0 dan sanaymiz. start()/stop() ketma-ket bajariladi.
export class ElectronRecorderSink implements RecordingSink {
  readonly #preload: string;
  readonly #page: string;
  #cb: ((seg: RecordingSegment) => void) | null = null;
  #win: BrowserWindow | null = null;
  #seq = 0;
  // stop() har chaqirilganda oshadi: undan oldin navbatga qo'yilgan start() hech narsa ochmaydi.
  #gen = 0;
  #tail: Promise<unknown> = Promise.resolve();
  // Kutilayotgan start() uchun: renderer xabari yoki bekor qilish.
  #settle: { ok(): void; fail(err: Error): void } | null = null;

  constructor(opts: { preload: string; rendererDir: string }) {
    this.#preload = opts.preload;
    this.#page = join(opts.rendererDir, 'recorder.html');
    // Faqat shu sink'ning oynasidan kelgan xabarlar qabul qilinadi.
    const mine = (e: Electron.IpcMainEvent) => this.#win !== null && e.sender === this.#win.webContents;
    ipcMain.on('recorder:started', (e) => {
      if (mine(e)) this.#settle?.ok();
    });
    ipcMain.on('recorder:failed', (e) => {
      if (!mine(e)) return;
      if (this.#settle) this.#settle.fail(new Error('screen capture failed'));
      else this.#destroy(); // yozish paytida oqim uzildi
    });
    ipcMain.on('recorder:segment', (e, seg: unknown) => {
      if (mine(e)) this.#segment(seg);
    });
  }

  onSegment(cb: (seg: RecordingSegment) => void): void {
    this.#cb = cb;
  }

  start(opts: RecordingOptions): Promise<void> {
    const gen = this.#gen;
    return this.#serial(() => this.#start(opts, gen));
  }

  // Kutilayotgan start()ni darhol bekor qiladi, so'ng oynani yopadi; ikki marta chaqirish zararsiz.
  stop(): Promise<void> {
    this.#gen++;
    this.#settle?.fail(new Error(CANCELLED));
    return this.#serial(async () => this.#destroy());
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(fn, fn);
    this.#tail = next.catch(() => undefined);
    return next;
  }

  async #start(opts: RecordingOptions, gen: number): Promise<void> {
    this.#destroy();
    if (gen !== this.#gen) throw new Error(CANCELLED);
    const display = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
    if (!source) throw new Error('no screen');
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
    this.#seq = 0;

    const timer: { id?: NodeJS.Timeout } = {};
    const started = new Promise<void>((ok, fail) => {
      this.#settle = { ok, fail };
      timer.id = setTimeout(() => fail(new Error('screen capture timed out')), START_TIMEOUT_MS);
    });
    win.webContents.once('render-process-gone', () => this.#settle?.fail(new Error('recorder window gone')));
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send('recorder:start', start);
    });
    try {
      void win.loadFile(this.#page).catch((err: Error) => this.#settle?.fail(err));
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

  #segment(raw: unknown): void {
    const seg = raw as { startedAt?: unknown; durationMs?: unknown; bytes?: unknown } | null;
    if (!seg || !(seg.bytes instanceof Uint8Array) || seg.bytes.byteLength === 0) return;
    const { startedAt, durationMs } = seg;
    if (typeof startedAt !== 'number' || typeof durationMs !== 'number' || !Number.isFinite(startedAt)) return;
    if (!Number.isInteger(durationMs) || durationMs < 1) return;
    this.#cb?.({
      seq: this.#seq++,
      startedAt,
      durationMs,
      bytes: Buffer.from(seg.bytes.buffer, seg.bytes.byteOffset, seg.bytes.byteLength),
    });
  }
}
