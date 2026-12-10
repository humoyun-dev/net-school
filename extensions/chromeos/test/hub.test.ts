import { afterEach, describe, expect, test, vi } from 'vitest';
import { deviceSigningInput } from '../../../apps/api/src/modules/devices/device-keys.ts';
import { DEVICE_ID, type HubRequest, hubVerifies, install, json, must, ORIGIN } from './fakes.ts';

const T = 1_800_000_000_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

// Har chaqiruvda yangi modul nusxasi — service worker qayta tug'ilgandek (xotiradagi holat yo'qoladi).
async function worker() {
  const { Hub } = await import('../src/hub.ts');
  const { DeviceIdentity } = await import('../src/identity.ts');
  const identity = (await DeviceIdentity.load()) ?? (await DeviceIdentity.create());
  return { hub: new Hub(ORIGIN, { id: DEVICE_ID, identity }), identity };
}

// Hub'ning DeviceVerifier qoidasi: imzo `deviceSigningInput` ustida, timestamp qat'iy o'sadi.
function hubAccepts(req: HubRequest, publicKey: string, last: number): boolean {
  const input = deviceSigningInput(
    req.method,
    new URL(req.url).pathname + new URL(req.url).search,
    req.headers['x-ns-timestamp'] ?? '',
    Buffer.from(req.body),
  );
  return (
    req.headers['x-ns-device-id'] === DEVICE_ID &&
    Number(req.headers['x-ns-timestamp']) > last &&
    hubVerifies(publicKey, input, req.headers['x-ns-signature'])
  );
}

describe('signed hub client', () => {
  test('signed requests carry ADR 0005 headers the hub verifier accepts', async () => {
    const fx = install({ hub: () => json(200, { ok: true }) });
    const { hub, identity } = await worker();
    expect(await hub.json('POST', '/api/v1/device/heartbeat', {})).toEqual({ ok: true });
    await hub.json('GET', '/api/v1/device/policy?since=3');
    const post = must(fx.requests[0], 'post');
    const get = must(fx.requests[1], 'get');
    expect(post.url).toBe(`${ORIGIN}/api/v1/device/heartbeat`);
    expect(post.headers['content-type']).toBe('application/json');
    expect(new TextDecoder().decode(post.body)).toBe('{}');
    expect(hubAccepts(post, identity.publicKeySpki(), 0)).toBe(true);
    expect(get.body).toHaveLength(0);
    expect(hubAccepts(get, identity.publicKeySpki(), Number(post.headers['x-ns-timestamp']))).toBe(true);
  });

  test('timestamps stay strictly increasing across service worker restarts', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T });
    const fx = install({ hub: () => json(200, {}) });
    const first = await worker();
    await first.hub.json('POST', '/api/v1/device/heartbeat', {});
    await first.hub.json('POST', '/api/v1/device/heartbeat', {}); // o'sha millisekund
    vi.resetModules();
    vi.setSystemTime(T - 5_000); // soat orqaga surildi (NTP) va SW qayta tug'ildi
    const second = await worker();
    await Promise.all([
      second.hub.json('POST', '/api/v1/device/heartbeat', {}),
      second.hub.json('POST', '/api/v1/device/heartbeat', {}),
    ]);
    expect(fx.requests.map((r) => Number(r.headers['x-ns-timestamp']))).toEqual([T, T + 1, T + 2, T + 3]);
    expect(fx.local.lastTs).toBe(T + 3);
  });

  test('a 401 re-syncs the clock from the hub Date header and retries once', async () => {
    // Avval oldinda ketgan soat bilan saqlangan kelajakdagi timestamp qurilmani abadiy qulflab qo'ymaydi.
    vi.useFakeTimers({ toFake: ['Date'], now: T });
    let calls = 0;
    const fx = install({
      hub: () =>
        ++calls === 1
          ? json(401, { error: { code: 'unauthenticated' } }, { date: new Date(T).toUTCString() })
          : json(200, {}),
    });
    fx.local.lastTs = T + 3_600_000;
    const { hub } = await worker();
    await hub.json('POST', '/api/v1/device/heartbeat', {});
    const [, retry] = fx.requests.map((r) => Number(r.headers['x-ns-timestamp']));
    expect(retry).toBe(T);
    expect(fx.local.lastTs).toBe(T);

    install({ hub: () => json(401, { error: { code: 'unauthenticated' } }) });
    await expect((await worker()).hub.json('GET', '/api/v1/device/policy')).rejects.toMatchObject({
      status: 401,
      code: 'unauthenticated',
    });
  });
});
