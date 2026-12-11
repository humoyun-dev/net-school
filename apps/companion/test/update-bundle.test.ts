import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { makeBundle, rawPublicKey } from '../scripts/bundle.mjs';

describe('signed update bundle', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const zip = randomBytes(3000);

  test('signs a manifest that pins the zip, then appends the zip', () => {
    const bundle = makeBundle({ zip, privateKey, version: 'abc1234', sequence: 1800000000, arch: 'amd64' });
    const [magic, manifestLine, signatureLine] = bundle.subarray(0, 600).toString('latin1').split('\n');
    expect(magic).toBe('NSUPDATE1');
    expect(JSON.parse(manifestLine as string)).toEqual({
      purpose: 'netschool-companion-update',
      version: 'abc1234',
      sequence: 1800000000,
      arch: 'amd64',
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
    });
    expect(
      verify(null, Buffer.from(manifestLine as string), publicKey, Buffer.from(signatureLine as string, 'base64')),
    ).toBe(true);
    expect(bundle.subarray(bundle.length - zip.length).equals(zip)).toBe(true);
  });

  test('the public key is the raw 32 bytes the helper is built with', () => {
    expect(Buffer.from(rawPublicKey(publicKey), 'base64')).toHaveLength(32);
  });
});
