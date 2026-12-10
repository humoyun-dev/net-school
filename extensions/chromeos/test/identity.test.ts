import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { deviceSigningInput } from '../../../apps/api/src/modules/devices/device-keys.ts';
import { DeviceIdentity } from '../src/identity.ts';
import { bodyOf, CONFIG, claimed, hubVerifies, idbValues, install, must, REPORT } from './fakes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

// packages/contracts/fixtures: device-signature.json va claim-proof.json vektorlari (Companion va Go helper ham o'qiydi).
interface Vector {
  name: string;
  privateKeyPem: string;
  method: string;
  pathWithQuery: string;
  timestamp: number;
  bodyBase64: string;
  expectedSignature: string;
  token: string;
  expectedPublicKey: string;
  expectedProof: string;
}
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../../../packages/contracts/fixtures', name), 'utf8')) as {
    vectors: Vector[];
  };

// Fixture PEM kalitini WebCrypto'ga eksport qilinmaydigan qilib yuklaydi (kengaytmadagi kalit kabi).
async function fromPem(pem: string): Promise<DeviceIdentity> {
  const der = (k: ReturnType<typeof createPrivateKey>, type: 'pkcs8' | 'spki') =>
    new Uint8Array(k.export({ type, format: 'der' }));
  const priv = createPrivateKey(pem);
  return DeviceIdentity.fromKeys({
    privateKey: await crypto.subtle.importKey('pkcs8', der(priv, 'pkcs8'), 'Ed25519', false, ['sign']),
    publicKey: await crypto.subtle.importKey('spki', der(createPublicKey(priv), 'spki'), 'Ed25519', true, ['verify']),
  });
}

describe('device identity', () => {
  test('the private key is generated once, kept non-extractable and survives a reload', async () => {
    const fx = install({ managed: CONFIG, hub: () => claimed() });
    const { ensureEnrolled } = await import('../src/enroll.ts');
    // onStartup, onInstalled va alarm bir vaqtda kelishi mumkin: kalit va claim bitta.
    const [a, b] = await Promise.all([ensureEnrolled(REPORT), ensureEnrolled(REPORT)]);
    expect(a).toEqual(b);
    expect(fx.requests).toHaveLength(1);
    const publicKey = bodyOf(fx.requests[0]).publicKey as string;

    const stored = idbValues(fx.idb) as CryptoKeyPair[];
    expect(stored).toHaveLength(1);
    const { privateKey } = must(stored[0], 'stored key');
    expect(privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow();

    vi.resetModules(); // service worker qayta tug'ildi
    const reloaded = must(await (await import('../src/identity.ts')).DeviceIdentity.load(), 'reloaded key');
    expect(reloaded.publicKeySpki()).toBe(publicKey);
    const sig = await reloaded.sign('GET', '/api/v1/device/policy', 1, new Uint8Array());
    const input = deviceSigningInput('GET', '/api/v1/device/policy', '1', Buffer.alloc(0));
    expect(hubVerifies(publicKey, input, sig)).toBe(true);

    expect(await (await import('../src/enroll.ts')).ensureEnrolled(REPORT)).toEqual(a);
    expect(fx.requests).toHaveLength(1);
  });

  test('signatures verify with the hub device verifier input', async () => {
    // TS ↔ Go ↔ hub imzo vektorlari (Ed25519 deterministik): kengaytma imzosi bayt-ba-bayt bir xil.
    for (const v of fixture('device-signature.json').vectors) {
      const identity = await fromPem(v.privateKeyPem);
      const body = new Uint8Array(Buffer.from(v.bodyBase64, 'base64'));
      const sig = await identity.sign(v.method, v.pathWithQuery, v.timestamp, body);
      expect(sig, v.name).toBe(v.expectedSignature);
      const input = deviceSigningInput(v.method, v.pathWithQuery, String(v.timestamp), Buffer.from(body));
      expect(hubVerifies(identity.publicKeySpki(), input, sig)).toBe(true);
    }
    for (const v of fixture('claim-proof.json').vectors) {
      const identity = await fromPem(v.privateKeyPem);
      expect(identity.publicKeySpki()).toBe(v.expectedPublicKey);
      expect(await identity.claimProof(v.token)).toBe(v.expectedProof);
    }

    // Yangi WebCrypto kaliti: SPKI hub'ning kanonik Ed25519 tekshiruvidan o'tadi, imzo hub kiritmasida to'g'ri.
    install();
    const fresh = await DeviceIdentity.create();
    const body = new TextEncoder().encode('{"a":1}');
    const sig = await fresh.sign('PUT', '/api/v1/device/capabilities?x=1', 1_800_000_000_123, body);
    const input = deviceSigningInput('PUT', '/api/v1/device/capabilities?x=1', '1800000000123', Buffer.from(body));
    expect(hubVerifies(fresh.publicKeySpki(), input, sig)).toBe(true);
  });
});
