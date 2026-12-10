import { vi } from 'vitest';
import { parseDevicePublicKey, verifySignature } from '../../../apps/api/src/modules/devices/device-keys.ts';

// Testlar uchun soxta chrome.*, IndexedDB va hub (fetch). Har test `install()` bilan yangi to'plam oladi;
// "service worker qayta tug'ildi" — `vi.resetModules()` + qayta import, saqlangan ma'lumot shu obyektlarda qoladi.

export const ORIGIN = 'https://hub.school.example';
export const TOKEN = `nsc_${'t'.repeat(43)}`;
export const CONFIG = { hubOrigin: ORIGIN, enrollmentToken: TOKEN };
export const DEVICE_ID = '7d1f2a40-3c55-4b8e-9a61-0f2e8c4d5b6a';
export const SITE_ID = '0b9a7c1e-2f43-4d6a-8e15-3c7b9d0f1a2e';
export const REPORT = {
  protocolVersion: 1 as const,
  os: 'chromeos' as const,
  architecture: 'x64',
  desktopSession: null,
  capabilities: {},
};

type Attr = 'getDirectoryDeviceId' | 'getDeviceHostname' | 'getDeviceAssetId' | 'getDeviceSerialNumber';
const ATTRS: Attr[] = ['getDirectoryDeviceId', 'getDeviceHostname', 'getDeviceAssetId', 'getDeviceSerialNumber'];

function area(data: Record<string, unknown>) {
  return {
    data,
    get: async (keys?: string | string[]) =>
      Object.fromEntries([keys ?? Object.keys(data)].flat().flatMap((k) => (k in data ? [[k, data[k]]] : []))),
    set: async (items: Record<string, unknown>) => void Object.assign(data, structuredClone(items)),
    remove: async (keys: string | string[]) => {
      for (const k of [keys].flat()) delete data[k];
    },
  };
}

// IndexedDB'ning kengaytma ishlatadigan qismi (open/upgrade, bitta store, get/put). Qiymatlar structuredClone bilan
// saqlanadi — haqiqiy IDB kabi, shuning uchun CryptoKey nusxasi ham eksport qilinmaydigan bo'lib qoladi.
export function fakeIndexedDB() {
  const dbs = new Map<string, Map<string, Map<unknown, unknown>>>();
  const later = (fn: () => void) => queueMicrotask(fn);
  const indexedDB = {
    open(name: string) {
      const open: Record<string, unknown> & { onupgradeneeded?: () => void; onsuccess?: () => void } = {};
      later(() => {
        const fresh = !dbs.has(name);
        const stores = dbs.get(name) ?? new Map<string, Map<unknown, unknown>>();
        dbs.set(name, stores);
        open.result = {
          createObjectStore: (store: string) => stores.set(store, new Map()),
          close: () => undefined,
          transaction: (store: string) => {
            const tx: Record<string, unknown> & { oncomplete?: () => void } = {};
            const map = stores.get(store);
            if (!map) throw new Error(`no store ${store}`);
            const request = (run: () => unknown) => {
              const req: Record<string, unknown> & { onsuccess?: () => void } = {};
              later(() => {
                req.result = run();
                req.onsuccess?.();
                later(() => tx.oncomplete?.());
              });
              return req;
            };
            tx.objectStore = () => ({
              get: (key: unknown) => request(() => structuredClone(map.get(key))),
              put: (value: unknown, key: unknown) => request(() => map.set(key, structuredClone(value)) && key),
            });
            return tx;
          },
        };
        if (fresh) open.onupgradeneeded?.();
        open.onsuccess?.();
      });
      return open;
    },
  };
  return { indexedDB, dbs };
}

export const idbValues = (dbs: ReturnType<typeof fakeIndexedDB>['dbs']) =>
  [...dbs.values()].flatMap((stores) => [...stores.values()]).flatMap((store) => [...store.values()]);

export interface HubRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const claimed = () => json(201, { deviceId: DEVICE_ID, siteId: SITE_ID, heartbeatIntervalSeconds: 10 });

export function install(
  opts: {
    managed?: Record<string, unknown>;
    // null — `chrome.enterprise` umuman yo'q (boshqarilmagan qurilma yoki oddiy Chromium).
    attributes?: Partial<Record<Attr, string>> | null;
    hub?: (req: HubRequest) => Response | Promise<Response>;
  } = {},
) {
  const local = area({});
  const sync = area({});
  const managed = area(opts.managed ?? {});
  const attributes = opts.attributes === undefined ? { getDirectoryDeviceId: 'dir-device-1' } : opts.attributes;
  const chrome = {
    storage: { managed, local, sync, session: area({}) },
    enterprise:
      attributes === null
        ? undefined
        : {
            deviceAttributes: Object.fromEntries(
              ATTRS.map((n) => [n, (cb: (value: string) => void) => queueMicrotask(() => cb(attributes[n] ?? ''))]),
            ),
          },
  };
  const idb = fakeIndexedDB();
  const requests: HubRequest[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const req: HubRequest = {
      method: init.method ?? 'GET',
      url,
      headers: { ...(init.headers as Record<string, string>) }, // kengaytma kichik harfli Record yuboradi
      body: (init.body as Uint8Array | undefined) ?? new Uint8Array(),
    };
    requests.push(req);
    if (!opts.hub) throw new TypeError('network');
    return opts.hub(req);
  });
  vi.stubGlobal('chrome', chrome);
  vi.stubGlobal('indexedDB', idb.indexedDB);
  vi.stubGlobal('fetch', fetch);
  return { chrome, local: local.data, idb: idb.dbs, requests };
}

export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing ${what}`);
  return value;
}

export const bodyOf = (req: HubRequest | undefined) =>
  JSON.parse(new TextDecoder().decode(must(req, 'request').body)) as Record<string, unknown>;

// Hub'ning o'z tekshiruvi (device-keys.ts): kanonik Ed25519 SPKI va imzo.
export function hubVerifies(publicKey: string, input: Buffer, signature: string | undefined): boolean {
  const key = parseDevicePublicKey(publicKey);
  return key !== null && signature !== undefined && verifySignature(key, input, signature);
}
