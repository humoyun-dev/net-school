// Qurilma identiteti (ADR 0005): Ed25519 kalit WebCrypto'da yaratiladi, maxfiy kalit eksport qilinmaydigan
// `CryptoKey` sifatida IndexedDB'da turadi — kengaytma kodi ham uni o'qib chiqara olmaydi, faqat imzolaydi.
const DB_NAME = 'netschool';
const STORE = 'identity';
const KEY = 'device';

function idb<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

// `Uint8Array.toBase64` Chrome 140'dan; minimum 137.
function base64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const utf8 = (text: string) => new TextEncoder().encode(text);

export class DeviceIdentity {
  readonly #keys: CryptoKeyPair;
  readonly #spki: string;

  constructor(keys: CryptoKeyPair, spki: string) {
    this.#keys = keys;
    this.#spki = spki;
  }

  static async fromKeys(keys: CryptoKeyPair): Promise<DeviceIdentity> {
    return new DeviceIdentity(keys, base64url(await crypto.subtle.exportKey('spki', keys.publicKey)));
  }

  static async load(): Promise<DeviceIdentity | null> {
    const keys = await idb<CryptoKeyPair | undefined>('readonly', (s) => s.get(KEY));
    return keys ? DeviceIdentity.fromKeys(keys) : null;
  }

  // Faqat `ensureEnrolled` chaqiradi (u bir vaqtda bitta ishlaydi): ikkinchi kalit birinchisining ustiga yozilmaydi.
  static async create(): Promise<DeviceIdentity> {
    const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']);
    await idb('readwrite', (s) => s.put(keys, KEY));
    return DeviceIdentity.fromKeys(keys);
  }

  // SPKI DER, base64url — hub `publicKey` sifatida kutadigan shakl.
  publicKeySpki(): string {
    return this.#spki;
  }

  // Hub'dagi `deviceSigningInput` bilan bayt-ba-bayt bir xil: `NSDEV1\n<method>\n<path>\n<ts>\n<sha256(body) hex>`.
  async sign(method: string, pathWithQuery: string, ts: number, body: Uint8Array<ArrayBuffer>): Promise<string> {
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return this.#sign(`NSDEV1\n${method}\n${pathWithQuery}\n${ts}\n${hash}`);
  }

  // Kalit egaligini isbotlaydi va uni tokenga bog'laydi: `NSCLAIM1\n<token>\n<publicKey>`.
  claimProof(token: string): Promise<string> {
    return this.#sign(`NSCLAIM1\n${token}\n${this.#spki}`);
  }

  async #sign(text: string): Promise<string> {
    return base64url(await crypto.subtle.sign('Ed25519', this.#keys.privateKey, utf8(text)));
  }
}
