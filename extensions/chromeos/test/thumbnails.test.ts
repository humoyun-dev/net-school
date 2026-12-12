import { THUMBNAIL_CLIENT_MIN_INTERVAL_MS, THUMBNAIL_MAX_BYTES } from '@netschool/domain';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  CONFIG,
  fakeFrame,
  fakeHub,
  fakeImaging,
  frameDataUrl,
  frameSize,
  install,
  lesson,
  settle,
  until,
} from './fakes.ts';

const T = 1_800_000_000_000;
const DIRECTIVE = { intervalMs: 1_000, maxWidth: 480 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: T });
});

afterEach(async () => {
  await until(() => vi.getTimerCount() > 0, 'drain', 300).catch(() => undefined);
  await settle();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const wake = () => import('../src/background.ts');

function setup(thumbnails: typeof DIRECTIVE | null = DIRECTIVE) {
  const hub = fakeHub();
  hub.lesson = lesson({ locked: false, sequence: null }, thumbnails);
  const fx = install({ managed: CONFIG, hub: hub.handle });
  const imaging = fakeImaging();
  const beats = () => hub.accepted.filter((r) => r === 'POST /api/v1/device/heartbeat').length;
  return { hub, fx, imaging, beats, captures: () => fx.chrome.tabs.capture.calls };
}

// Hub'ga yetgan kadrlar soni `n` bo'lguncha (har bir kadr WebCrypto imzosi tufayli haqiqiy vaqt oladi).
const frames = (hub: ReturnType<typeof fakeHub>, n: number) => until(() => hub.frames.length >= n, `${n} frames`);

describe('active-tab thumbnails', () => {
  test('streams thumbnails at the hub interval only while directed', async () => {
    const { hub, beats, captures } = setup();
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);

    vi.advanceTimersByTime(999);
    await settle();
    expect(hub.frames).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await frames(hub, 2);
    vi.advanceTimersByTime(1_000);
    await frames(hub, 3);
    expect(hub.frames.every((f) => f.contentType === 'image/jpeg')).toBe(true);
    expect(hub.accepted.filter((r) => r === 'POST /api/v1/device/thumbnails')).toHaveLength(3);

    // Dars tugadi: keyingi heartbeat direktivani olib tashlaydi — oqim darhol to'xtaydi.
    hub.lesson = null;
    await until(() => vi.getTimerCount() > 0, 'timers');
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 2, 'heartbeat without lesson');
    await settle();
    const sent = hub.frames.length;
    const taken = captures();
    vi.advanceTimersByTime(5_000);
    await settle();
    expect(hub.frames).toHaveLength(sent);
    expect(captures()).toBe(taken);
  });

  test('uploads thumbnails on a top-level directive without a lesson', async () => {
    const { hub, beats } = setup(null);
    hub.lesson = null;
    hub.thumbnails = DIRECTIVE;
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);
  });

  test('never streams faster than the client minimum even if the hub asks for it', async () => {
    const { hub, beats, captures } = setup({ intervalMs: 50, maxWidth: 480 });
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);
    const first = captures();
    vi.advanceTimersByTime(THUMBNAIL_CLIENT_MIN_INTERVAL_MS - 1);
    await settle();
    expect(captures()).toBe(first);
    vi.advanceTimersByTime(1);
    await frames(hub, 2);
  });

  test('does not stream without a hub directive', async () => {
    const { hub, beats, captures } = setup(null);
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    vi.advanceTimersByTime(5_000);
    await settle();
    expect(captures()).toBe(0);
    expect(hub.frames).toHaveLength(0);
  });

  test('scales the frame to maxWidth and drops frames over the byte limit', async () => {
    const { hub, fx, imaging, beats, captures } = setup({ intervalMs: 1_000, maxWidth: 320 });
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);
    expect(frameSize(hub.frames[0]?.bytes ?? new Uint8Array())).toEqual({ width: 320, height: 180 });

    // Allaqachon kichik kadr o'zgarishsiz yuboriladi.
    fx.chrome.tabs.capture.run = async () => frameDataUrl(200, 100);
    vi.advanceTimersByTime(1_000);
    await frames(hub, 2);
    expect(frameSize(hub.frames[1]?.bytes ?? new Uint8Array())).toEqual({ width: 200, height: 100 });

    // Chegaradan oshgan kadr tashlanadi (sikl davom etadi), chegaradagi o'tadi.
    fx.chrome.tabs.capture.run = async () => frameDataUrl(1920, 1080);
    imaging.scaledBytes = THUMBNAIL_MAX_BYTES + 1;
    const taken = captures();
    vi.advanceTimersByTime(1_000);
    await until(() => captures() > taken, 'oversized capture');
    await settle();
    expect(hub.frames).toHaveLength(2);
    imaging.scaledBytes = THUMBNAIL_MAX_BYTES;
    vi.advanceTimersByTime(1_000);
    await frames(hub, 3);
    expect(hub.frames[2]?.bytes.length).toBe(THUMBNAIL_MAX_BYTES);
  });

  test('skips uncapturable pages without failing the loop', async () => {
    const { hub, fx, beats, captures } = setup();
    fx.chrome.tabs.capture.run = async () => {
      throw new Error('Cannot access a chrome:// URL');
    };
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await until(() => captures() === 1, 'first capture');
    vi.advanceTimersByTime(1_000);
    await until(() => captures() === 2, 'second capture');
    await settle();
    expect(hub.frames).toHaveLength(0);

    // Heartbeat sikli buzilmagan va oddiy sahifaga qaytilganda kadrlar yana ketadi.
    fx.chrome.tabs.capture.run = async () => frameDataUrl(640, 360);
    vi.advanceTimersByTime(1_000);
    await frames(hub, 1);
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 2, 'heartbeat still running');
  });

  test('stops when the hub says the device left the lesson and resumes on the next directive', async () => {
    const { hub, beats, captures } = setup();
    hub.thumbnailStatus = 409;
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await until(() => hub.accepted.includes('POST /api/v1/device/thumbnails'), 'rejected upload');
    await settle();
    const taken = captures();
    vi.advanceTimersByTime(3_000);
    await settle();
    expect(captures()).toBe(taken);

    hub.thumbnailStatus = 204;
    await until(() => vi.getTimerCount() > 0, 'timers');
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 2, 'next heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);
  });

  test('stops streaming when the hub is unreachable and resumes after the next good heartbeat', async () => {
    const { hub, fx, beats, captures } = setup();
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await frames(hub, 1);

    // Birinchi sikl tugagach (status yozilgan, keyingi taymer qo'yilgan) hub uziladi.
    await until(() => (fx.local.status as { online: boolean } | undefined)?.online === true, 'first cycle done');
    await settle();
    hub.down = true;
    vi.advanceTimersByTime(10_000);
    await until(() => (fx.local.status as { online: boolean } | undefined)?.online === false, 'offline status');
    await settle();
    const taken = captures();
    vi.advanceTimersByTime(5_000);
    await settle();
    expect(captures()).toBe(taken);

    hub.down = false;
    await until(() => vi.getTimerCount() > 0, 'timers');
    vi.advanceTimersByTime(10_000);
    await until(() => beats() === 2, 'next heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await until(() => captures() > taken, 'streaming resumed');
  });

  test('does not upload a frame whose capture finished after the stream stopped', async () => {
    const { hub, fx, beats } = setup();
    let release: () => void = () => undefined;
    fx.chrome.tabs.capture.run = () => new Promise((resolve) => (release = () => resolve(frameDataUrl(300, 200))));
    await wake();
    await until(() => beats() === 1, 'first heartbeat');
    await vi.advanceTimersByTimeAsync(0);
    await until(() => fx.chrome.tabs.capture.calls === 1, 'capture started');
    const { stopThumbnails } = await import('../src/thumbnails.ts');
    stopThumbnails();
    release();
    await settle();
    expect(hub.frames).toHaveLength(0);
  });
});

test('fake frame helpers round trip', () => {
  expect(frameSize(fakeFrame(480, 270))).toEqual({ width: 480, height: 270 });
});
