// NetSchool relizi (ADR 0021): `keygen` bir marta, keyin `build` — helper'ni ochiq kalit va tartib raqami bilan
// yig'adi, Companion paketini tuzadi va imzolaydi. Maxfiy kalit faqat shu kompyuterda: repo'da ham, hub'da ham yo'q.
// Kalit yo'qolsa kompyuterlarni qo'lda qayta o'rnatish kerak: uni oflayn zaxiralang.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeBundle, rawPublicKey } from '../apps/companion/scripts/bundle.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const keyPath = join(homedir(), '.netschool', 'update-signing.key');

function privateKey() {
  if (!existsSync(keyPath)) throw new Error(`kalit yo'q: avval \`pnpm release:keygen\` (${keyPath})`);
  return createPrivateKey(readFileSync(keyPath));
}

function keygen() {
  if (existsSync(keyPath)) throw new Error(`kalit allaqachon bor, ustiga yozilmaydi: ${keyPath}`);
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  const { privateKey: key } = generateKeyPairSync('ed25519');
  writeFileSync(keyPath, key.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`maxfiy kalit: ${keyPath} (oflayn zaxiralang, hech kimga bermang)`);
  console.log(`hub sozlamasi: UPDATE_PUBLIC_KEY=${rawPublicKey(key)}`);
}

function build() {
  const key = privateKey();
  const sequence = Math.floor(Date.now() / 1000);
  const commit = execFileSync('git', ['describe', '--tags', '--always'], { cwd: root, encoding: 'utf8' }).trim();
  // Bir commit'dan ikki reliz panelda va kompyuterda farqlansin.
  const version = `${commit}.${sequence}`;
  const env = {
    ...process.env,
    NETSCHOOL_HELPER_OSES: 'windows',
    NETSCHOOL_HELPER_ARCHES: 'amd64',
    NETSCHOOL_HELPER_VERSION: version,
    NETSCHOOL_UPDATE_PUBLIC_KEY: rawPublicKey(key),
    NETSCHOOL_UPDATE_SEQUENCE: String(sequence),
  };
  const node = (...args) => execFileSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  node(join(root, 'scripts', 'build-helper.mjs'));
  node(join(root, 'apps', 'companion', 'scripts', 'pack-win.mjs'), '--arch', 'x64');
  const out = join(root, 'apps', 'companion', 'out');
  const zip = readFileSync(join(out, 'netschool-companion-win32-x64.zip'));
  const bundle = join(out, `netschool-${version}.nsu`);
  writeFileSync(bundle, makeBundle({ zip, privateKey: key, version, sequence, arch: 'amd64' }));
  console.log(`\nqo'lda o'rnatish (birinchi marta): ${join(out, 'netschool-companion-win32-x64.zip')}`);
  console.log(`paneldan yangilash:               ${bundle}`);
}

const commands = { keygen, build, pubkey: () => console.log(rawPublicKey(privateKey())) };
const command = commands[process.argv[2]];
if (!command) {
  console.error('foydalanish: node scripts/release.mjs keygen | pubkey | build');
  process.exit(2);
}
command();
