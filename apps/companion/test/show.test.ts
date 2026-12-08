import { describe, expect, test } from 'vitest';
import { HubError } from '../src/core/hub-client.ts';
import { allowedShowUrl, ShowController } from '../src/core/show.ts';

const access = { url: 'wss://hub.school.lan', token: 't' };

function setup(fail = 0) {
  const opened: unknown[] = [];
  let closed = 0;
  let requests = 0;
  const state = { now: 0, locked: false };
  const controller = new ShowController({
    hub: {
      json: async () => {
        requests++;
        if (requests <= fail) throw new HubError('network', 'down');
        return access as never;
      },
    },
    open: (a) => opened.push(a),
    close: () => closed++,
    locked: () => state.locked,
    now: () => state.now,
  });
  return { controller, opened, closed: () => closed, requests: () => requests, state };
}

describe('teacher screen on a student computer', () => {
  test('opens once while the lesson shows and closes when it stops', async () => {
    const s = setup();
    await s.controller.onHeartbeat('a');
    await s.controller.onHeartbeat('a');
    expect(s.opened).toEqual([access]);
    expect(s.requests()).toBe(1);
    await s.controller.onHeartbeat(null);
    await s.controller.onHeartbeat(null);
    expect(s.closed()).toBe(1);
    await s.controller.onHeartbeat('a');
    expect(s.opened).toHaveLength(2);
  });

  test('a restarted show replaces the old window', async () => {
    const s = setup();
    await s.controller.onHeartbeat('a');
    await s.controller.onHeartbeat('b');
    expect(s.closed()).toBe(1);
    expect(s.opened).toHaveLength(2);
  });

  test('retries on the next heartbeat after a failure', async () => {
    const s = setup(1);
    await s.controller.onHeartbeat('a');
    expect(s.opened).toEqual([]);
    await s.controller.onHeartbeat('a');
    expect(s.opened).toHaveLength(1);
  });

  // Ulanolmagan oyna (sertifikat, tarmoq) o'quvchini to'sib turmaydi va har 10 s da qayta ochilib miltillamaydi.
  test('a window that cannot play is closed and not reopened for a minute', async () => {
    const s = setup();
    await s.controller.onHeartbeat('a');
    s.controller.windowFailed();
    expect(s.closed()).toBe(1);
    await s.controller.onHeartbeat('a');
    expect(s.opened).toHaveLength(1);
    s.state.now += 60_000;
    await s.controller.onHeartbeat('a');
    expect(s.opened).toHaveLength(2);
  });

  test('a locked screen is never covered by the show', async () => {
    const s = setup();
    await s.controller.onHeartbeat('a');
    s.state.locked = true;
    await s.controller.onHeartbeat('a');
    expect(s.closed()).toBe(1);
    expect(s.opened).toHaveLength(1);
    s.state.locked = false;
    await s.controller.onHeartbeat('a');
    expect(s.opened).toHaveLength(2);
  });

  // Tomosha oynasi faqat o'z sahifasi va hub bilan gaplashadi.
  test('the viewer may only reach its own files and the hub', () => {
    const hub = 'https://hub.school.lan:8443';
    for (const ok of ['file:///app/show.html', `${hub}/rtc/validate`, 'wss://hub.school.lan:8443/rtc?a=1']) {
      expect(allowedShowUrl(ok, hub), ok).toBe(true);
    }
    for (const no of [
      'https://example.com/',
      'wss://hub.school.lan/rtc',
      'wss://hub.school.lan.evil.com:8443/rtc',
      'http://hub.school.lan:8443/',
      'ws://hub.school.lan:8443/rtc',
      'x',
    ]) {
      expect(allowedShowUrl(no, hub), no).toBe(false);
    }
  });
});
