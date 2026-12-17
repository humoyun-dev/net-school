import { describe, expect, test } from 'vitest';
import { allowedPermission, hubOrigin, sameHost, sameOrigin } from '../src/policy.ts';

describe('desktop shell rules', () => {
  test('only an https hub origin is accepted', () => {
    expect(hubOrigin('https://hub.school.lan')).toBe('https://hub.school.lan');
    expect(hubOrigin(' https://hub.school.lan:8443/rooms ')).toBe('https://hub.school.lan:8443');
    for (const bad of ['http://hub.school.lan', 'file:///etc/passwd', 'hub.school.lan', '', 'https://u:p@hub']) {
      expect(hubOrigin(bad), bad).toBeNull();
    }
  });

  test('the window stays on the hub', () => {
    expect(sameOrigin('https://hub.school.lan/rooms/1', 'https://hub.school.lan')).toBe(true);
    for (const away of [
      'https://hub.school.lan.evil.com/',
      'https://hub.school.lan:9/',
      'http://hub.school.lan/',
      'x',
    ]) {
      expect(sameOrigin(away, 'https://hub.school.lan'), away).toBe(false);
    }
  });

  test('permissions go only to the hub and its gateway port', () => {
    expect(sameHost('https://hub.school.lan:8444/screen', 'https://hub.school.lan')).toBe(true);
    for (const other of ['https://evil.example/', 'http://hub.school.lan/', 'x']) {
      expect(sameHost(other, 'https://hub.school.lan'), other).toBe(false);
    }
  });

  test('only what the remote screen needs is allowed', () => {
    for (const ok of [
      'fullscreen',
      'keyboardLock',
      'pointerLock',
      'clipboard-sanitized-write',
      'clipboard-read',
      'display-capture',
    ]) {
      expect(allowedPermission(ok)).toBe(true);
    }
    for (const no of ['media', 'geolocation', 'notifications', 'openExternal']) {
      expect(allowedPermission(no)).toBe(false);
    }
  });
});
