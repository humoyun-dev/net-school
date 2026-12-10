import { type KeyObject, sign } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import type { CampusConfig } from '../../config/config.ts';
import { deviceSigningInput } from '../devices/device-keys.ts';

export interface CentralSigner {
  hubId: string;
  key: KeyObject;
  // Markaz har hub uchun qat'iy o'suvchi vaqtni talab qiladi (replay himoyasi) — CentralClock beradi.
  timestamp: number;
}

// Markaz hub'ning barcha imzoli so'rovlari (sync va paket yuklash) uchun bitta o'suvchi hisoblagich tutadi va teng
// yoki kichik vaqtni replay deb rad etadi. Shuning uchun so'rovlar navbat bilan: keyingisi oldingisi markazda
// tekshirilgandan (javob sarlavhalari kelgandan) keyin imzolanadi, aks holda kichik vaqtli so'rov ikkinchi yetib 401
// olardi. Vaqt navbat kelganda olinadi — kutish ±30 s oynani buzmaydi.
@Injectable()
export class CentralClock {
  #last = 0;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(@Inject(CLOCK) private readonly now: Clock) {}

  signed<T>(send: (timestamp: number) => Promise<T>): Promise<T> {
    const result = this.#queue.then(() => {
      this.#last = Math.max(this.now(), this.#last + 1);
      return send(this.#last);
    });
    this.#queue = result.catch(() => {});
    return result;
  }
}

// Imzo qurilma imzosi qoidasi bilan (method, path, vaqt, tana) hub kaliti ustida.
function signatureHeaders(method: string, path: string, raw: Buffer, signer?: CentralSigner): Record<string, string> {
  if (!signer) return {};
  const ts = String(signer.timestamp);
  return {
    'x-ns-hub-id': signer.hubId,
    'x-ns-timestamp': ts,
    'x-ns-signature': sign(null, deviceSigningInput(method, path, ts, raw), signer.key).toString('base64url'),
  };
}

// Kampus → markaz JSON POST. Ishonch faqat markaz CA'siga (pin): `ca` tizim CA'larini almashtiradi, TLS tekshiruvi
// hech qachon o'chirilmaydi.
export function postCentral(
  campus: CampusConfig,
  path: string,
  json: string,
  signer?: CentralSigner,
): Promise<{ status: number; json: unknown }> {
  const raw = Buffer.from(json);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'content-length': String(raw.length),
    ...signatureHeaders('POST', path, raw, signer),
  };
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, campus.centralUrl),
      { method: 'POST', ca: campus.centralCa, headers, timeout: 30_000 },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            body = undefined;
          }
          resolve({ status: res.statusCode ?? 0, json: body });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('central hub did not answer in 30 s')));
    req.on('error', reject);
    req.end(raw);
  });
}

// Imzoli GET (bo'sh tana), xuddi shu CA pin bilan. Javob sarlavhalari kelganda qaytadi, tanani chaqiruvchi oqim
// sifatida o'qiydi; 30 s jim qolgan ulanish uziladi (oqim xato bilan tugaydi).
export function getCentral(campus: CampusConfig, path: string, signer: CentralSigner): Promise<IncomingMessage> {
  const headers = signatureHeaders('GET', path, Buffer.alloc(0), signer);
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, campus.centralUrl),
      { method: 'GET', ca: campus.centralCa, headers, timeout: 30_000 },
      resolve,
    );
    req.on('timeout', () => req.destroy(new Error('central hub did not answer in 30 s')));
    req.on('error', reject);
    req.end();
  });
}

// Xato matni: holat kodi va markazning barqaror xato kodi (tana boshqa narsa oshkor qilmaydi).
// Markaz xato konverti: { error: { code, reason?, ... } } (error-filter.ts).
export function centralError(res: { status: number; json: unknown }): Error {
  const body = (res.json as { error?: { code?: unknown; reason?: unknown } } | undefined)?.error;
  const code = [body?.code, body?.reason].filter((v) => typeof v === 'string').join('/');
  return new Error(`central hub answered ${res.status}${code ? ` ${code}` : ''}`);
}
