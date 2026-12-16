import { afterEach, describe, expect, test, vi } from 'vitest';
import { HubError } from '../src/core/hub-client.ts';
import {
  type RecordingSegment,
  type RecordingSink,
  type RecordingUploader,
  ScreenRecorder,
} from '../src/core/recording.ts';

const DIRECTIVE = { segmentSeconds: 10, fps: 2, maxWidth: 1280, bitrateKbps: 300 };

function seg(seq: number, size = 10): RecordingSegment {
  return { seq, startedAt: 1_000 * seq, durationMs: 10_000, bytes: Buffer.alloc(size, seq) };
}

function fakes(opts: { maxBufferBytes?: number; sinkStart?: () => Promise<void> } = {}) {
  let emit: (s: RecordingSegment) => void = () => {};
  let fail: () => void = () => {};
  const sink = {
    started: [] as unknown[],
    stops: 0,
    start: async (o: unknown) => {
      sink.started.push(o);
      await opts.sinkStart?.();
    },
    onSegment: (cb: (s: RecordingSegment) => void) => {
      emit = cb;
    },
    onFailed: (cb: () => void) => {
      fail = cb;
    },
    stop: async () => {
      sink.stops++;
    },
  } satisfies RecordingSink & { started: unknown[]; stops: number };
  const up = {
    done: [] as number[],
    attempts: [] as number[],
    fail: false,
    failWith: null as Error | null,
    // Qo'lda hal qilinadigan yuklash: test aniq paytda ack/xato beradi.
    gate: null as null | Promise<void>,
    upload: async (s: RecordingSegment) => {
      up.attempts.push(s.seq);
      if (up.gate) await up.gate;
      if (up.fail) throw up.failWith ?? new Error('network');
      up.done.push(s.seq);
    },
  } satisfies RecordingUploader & Record<string, unknown>;
  const recorder = new ScreenRecorder({
    sink,
    uploader: up,
    maxBufferBytes: opts.maxBufferBytes ?? 1_000,
    backoffMinMs: 100,
    backoffMaxMs: 400,
  });
  return { sink, up, recorder, emit: (s: RecordingSegment) => emit(s), fail: () => fail() };
}

describe('screen recorder (fake sink and uploader)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('uploads segments one at a time in seq order and clears them after ack', async () => {
    vi.useFakeTimers();
    const f = fakes();
    expect(f.recorder.state()).toBe('off');
    await f.recorder.start(DIRECTIVE);
    expect(f.sink.started).toEqual([DIRECTIVE]);
    expect(f.recorder.state()).toBe('on');
    let release: () => void = () => {};
    f.up.gate = new Promise<void>((r) => {
      release = r;
    });
    f.emit(seg(0));
    f.emit(seg(1));
    f.emit(seg(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0]); // bir vaqtda bitta
    expect(f.recorder.state()).toBe('uploading');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.done).toEqual([0, 1, 2]);
    expect(f.recorder.state()).toBe('on');
  });

  test('an upload error is retried with backoff and the segment is not lost', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    f.up.fail = true;
    f.emit(seg(0));
    f.emit(seg(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0]);
    expect(f.recorder.state()).toBe('buffering');
    await vi.advanceTimersByTimeAsync(100); // 1-qayta urinish
    await vi.advanceTimersByTimeAsync(200); // 2-qayta urinish (backoff ikki baravar)
    expect(f.up.attempts).toEqual([0, 0, 0]);
    f.up.fail = false;
    await vi.advanceTimersByTimeAsync(400);
    expect(f.up.done).toEqual([0, 1]); // tartib saqlangan, yo'qolgan yo'q
    expect(f.recorder.state()).toBe('on');
  });

  test('a permanently rejected segment (hub 4xx) is dropped and the queue advances', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    f.up.fail = true;
    f.up.failWith = new HubError('http', 'hub answered 400', 400, 'validation_failed');
    f.emit(seg(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0]);
    f.up.fail = false; // keyingi bo'lak qabul qilinadi
    f.emit(seg(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0, 1]); // 0 qayta urinilmadi
    expect(f.up.done).toEqual([1]);
    expect(f.recorder.state()).toBe('on');
  });

  test('a transient hub error (5xx) is still retried', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    f.up.fail = true;
    f.up.failWith = new HubError('http', 'hub answered 503', 503);
    f.emit(seg(0));
    await vi.advanceTimersByTimeAsync(0);
    f.up.fail = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(f.up.done).toEqual([0]);
  });

  test('drops the oldest buffered segment when the buffer cap is exceeded', async () => {
    vi.useFakeTimers();
    const f = fakes({ maxBufferBytes: 25 });
    await f.recorder.start(DIRECTIVE);
    f.up.fail = true;
    f.emit(seg(0));
    f.emit(seg(1));
    f.emit(seg(2)); // 30 bayt > 25: seg 0 tashlanadi
    await vi.advanceTimersByTimeAsync(0);
    f.up.fail = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(f.up.done).toEqual([1, 2]);
  });

  test('no segment is uploaded after stop()', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    f.up.fail = true;
    f.emit(seg(0));
    f.emit(seg(1));
    await vi.advanceTimersByTimeAsync(0);
    await f.recorder.stop();
    expect(f.sink.stops).toBe(1);
    expect(f.recorder.state()).toBe('off');
    f.up.fail = false;
    f.emit(seg(2)); // sink kech yuborgan bo'lak ham e'tiborsiz
    await vi.advanceTimersByTimeAsync(10_000);
    expect(f.up.done).toEqual([]);
    expect(f.up.attempts).toEqual([0]);
  });

  test('stop() when off is a no-op and does not touch the sink', async () => {
    const f = fakes();
    await f.recorder.stop();
    await f.recorder.stop();
    expect(f.sink.stops).toBe(0);
    expect(f.recorder.state()).toBe('off');
  });

  test('start() is idempotent while running and restarts cleanly after stop()', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    await f.recorder.start(DIRECTIVE);
    expect(f.sink.started).toHaveLength(1);
    await f.recorder.stop();
    await f.recorder.start(DIRECTIVE);
    expect(f.sink.started).toHaveLength(2);
    f.emit(seg(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.done).toEqual([0]);
  });

  test('a sink that cannot capture makes the state unsupported until stop()', async () => {
    const f = fakes({
      sinkStart: async () => {
        throw new Error('no permission');
      },
    });
    await f.recorder.start(DIRECTIVE);
    expect(f.recorder.state()).toBe('unsupported');
    await f.recorder.start(DIRECTIVE); // qayta urinmaydi
    expect(f.sink.started).toHaveLength(1);
    f.emit(seg(0));
    expect(f.up.attempts).toEqual([]);
    await f.recorder.stop(); // directive null
    expect(f.recorder.state()).toBe('off');
  });

  test('a new session uploads its segment even if the previous session upload was still in flight', async () => {
    vi.useFakeTimers();
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    let release: () => void = () => {};
    f.up.gate = new Promise<void>((r) => {
      release = r;
    });
    f.emit(seg(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0]);
    await f.recorder.stop();
    await f.recorder.start(DIRECTIVE); // yangi dars
    f.emit(seg(0)); // yangi sessiya: seq yana 0 dan
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0]); // eski yuklash band: yangisi kutadi
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.up.attempts).toEqual([0, 0]);
    expect(f.recorder.state()).toBe('on');
  });

  test('stop() while sink.start() is pending leaves the sink stopped and the state off', async () => {
    let resolveStart: () => void = () => {};
    const f = fakes({
      sinkStart: () =>
        new Promise<void>((r) => {
          resolveStart = r;
        }),
    });
    const starting = f.recorder.start(DIRECTIVE);
    await f.recorder.stop();
    expect(f.sink.stops).toBe(1);
    resolveStart();
    await starting;
    expect(f.sink.stops).toBe(2); // kech ishga tushgan sink qayta to'xtatildi
    expect(f.recorder.state()).toBe('off');
    f.emit(seg(0));
    expect(f.up.attempts).toEqual([]);
  });

  test('a failed sink.start() stops the half-started sink', async () => {
    const f = fakes({
      sinkStart: async () => {
        throw new Error('no permission');
      },
    });
    await f.recorder.start(DIRECTIVE);
    expect(f.recorder.state()).toBe('unsupported');
    expect(f.sink.stops).toBe(1);
  });

  test('capture dying after a successful start leaves the state unsupported and stops uploads', async () => {
    const f = fakes();
    await f.recorder.start(DIRECTIVE);
    f.emit(seg(0));
    await Promise.resolve();
    expect(f.recorder.state()).not.toBe('off');
    f.fail();
    await Promise.resolve();
    expect(f.recorder.state()).toBe('unsupported');
    expect(f.sink.stops).toBe(1);
    f.emit(seg(1));
    expect(f.up.attempts).toEqual([0]);
    await f.recorder.stop(); // dars tugadi: yangi sessiya mumkin
    expect(f.recorder.state()).toBe('off');
  });
});
