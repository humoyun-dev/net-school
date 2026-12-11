import { claimRequestSchema } from '@netschool/contracts';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseDevicePublicKey, verifyClaimProof } from '../../../apps/api/src/modules/devices/device-keys.ts';
import { ensureEnrolled } from '../src/enroll.ts';
import {
  bodyOf,
  CONFIG,
  claimed,
  DEVICE_ID,
  idbValues,
  install,
  json,
  must,
  ORIGIN,
  REPORT,
  SITE_ID,
  TOKEN,
} from './fakes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const noSleep = async () => undefined;

describe('enrollment', () => {
  test('enrollment claims with machineId and stores the device id', async () => {
    const fx = install({
      managed: CONFIG,
      attributes: {
        getDirectoryDeviceId: 'dir-device-1',
        getDeviceAssetId: 'Xona 101 №5',
        getDeviceSerialNumber: 'SN1',
      },
      hub: () => claimed(),
    });
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ deviceId: DEVICE_ID });

    const req = must(fx.requests[0], 'claim');
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${ORIGIN}/api/v1/enrollments/claim`);
    expect(req.headers['x-ns-signature']).toBeUndefined();
    // Hub sxemasi va proof tekshiruvi (hub'ning o'z kodi).
    const body = claimRequestSchema.parse(bodyOf(req));
    expect(body).toMatchObject({
      token: TOKEN,
      platform: 'chromeos',
      machineId: 'dir-device-1',
      hostname: 'Xona-101--5', // hostname policy'si yo'q: asset id, hub qoidasiga moslab
      capabilities: REPORT,
    });
    const key = must(parseDevicePublicKey(body.publicKey), 'hub key');
    expect(verifyClaimProof(key, TOKEN, body.publicKey, body.proof)).toBe(true);
    expect(fx.local.enrollment).toEqual({ deviceId: DEVICE_ID, siteId: SITE_ID, hubOrigin: ORIGIN });
    expect(fx.local.enrollError).toBeUndefined();

    // Ro'yxatdan o'tgan: hub'ga qayta murojaat yo'q.
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ deviceId: DEVICE_ID });
    expect(fx.requests).toHaveLength(1);
  });

  test('no machineId means the extension does not enroll and reports why', async () => {
    // `chrome.enterprise` yo'q (boshqarilmagan qurilma) yoki bo'sh qiymat (majburan o'rnatilmagan) — zaxira id yo'q.
    for (const attributes of [null, { getDirectoryDeviceId: '', getDeviceHostname: 'cb-1' }]) {
      const fx = install({ managed: CONFIG, attributes, hub: () => claimed() });
      expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: 'no_machine_id' });
      expect(fx.requests).toHaveLength(0);
      expect(fx.local.enrollError).toBe('no_machine_id');
      expect(fx.local.enrollment).toBeUndefined();
      expect(idbValues(fx.idb)).toHaveLength(0);
    }
    const fx = install({ hub: () => claimed() });
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: 'not_configured' });
    expect(fx.local.enrollError).toBe('not_configured');
  });

  test('claim backs off on 409 and 429, other rejections are recorded without retry', async () => {
    const statuses = [429, 409, 429];
    const waits: number[] = [];
    let fx = install({
      managed: CONFIG,
      hub: () => {
        const s = statuses.shift();
        return s ? json(s, { error: { code: s === 429 ? 'rate_limited' : 'conflict' } }) : claimed();
      },
    });
    const sleep = async (ms: number) => void waits.push(ms);
    expect(await ensureEnrolled(REPORT, sleep)).toEqual({ deviceId: DEVICE_ID });
    expect(fx.requests).toHaveLength(4);
    expect(waits).toHaveLength(3);
    expect([...waits].sort((a, b) => a - b)).toEqual(waits); // har kutish oldingisidan uzun
    expect(new Set(waits).size).toBe(3);
    // Hamma urinish bitta kalit bilan.
    expect(new Set(fx.requests.map((r) => bodyOf(r).publicKey)).size).toBe(1);

    // Doimiy 429: qisqa urinishlardan keyin to'xtaydi, qolganini alarm qayta boshlaydi.
    fx = install({ managed: CONFIG, hub: () => json(429, { error: { code: 'rate_limited' } }) });
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: 'rate_limited' });
    expect(fx.requests.length).toBeLessThanOrEqual(5);

    // Bekor qilingan / muddati o'tgan token yoki noto'g'ri proof — qayta urinilmaydi.
    fx = install({ managed: CONFIG, hub: () => json(401, { error: { code: 'unauthenticated' } }) });
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: 'unauthenticated' });
    expect(fx.requests).toHaveLength(1);
    expect(fx.local.enrollError).toBe('unauthenticated');

    // `conflict`ning aniq sababi kod sifatida saqlanadi; hisobdan chiqarilgan qurilma va token chegarasi o'tkinchi emas.
    for (const reason of ['device_retired', 'token_device_limit']) {
      fx = install({ managed: CONFIG, hub: () => json(409, { error: { code: 'conflict', reason } }) });
      expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: reason });
      expect(fx.requests).toHaveLength(1);
    }

    fx = install({ managed: CONFIG });
    expect(await ensureEnrolled(REPORT, noSleep)).toEqual({ error: 'network' });
  });

  test('a new hub origin enrolls again with the same key', async () => {
    const fx = install({ managed: CONFIG, hub: () => claimed() });
    await ensureEnrolled(REPORT, noSleep);
    fx.chrome.storage.managed.data.hubOrigin = 'https://new-hub.school.example';
    await ensureEnrolled(REPORT, noSleep);
    expect(fx.requests.map((r) => r.url)).toEqual([
      `${ORIGIN}/api/v1/enrollments/claim`,
      'https://new-hub.school.example/api/v1/enrollments/claim',
    ]);
    expect(bodyOf(fx.requests[1]).publicKey).toBe(bodyOf(fx.requests[0]).publicKey);
    expect(fx.local.enrollment).toMatchObject({ hubOrigin: 'https://new-hub.school.example' });
  });
});
