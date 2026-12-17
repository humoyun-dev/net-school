// Asosiy jarayon bitta CommonJS fayl (Playwright e2e ESM entry'li Electron'ni ulay olmaydi).
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await build({
  entryPoints: { main: join(root, 'src/main.ts') },
  outdir: join(root, 'dist'),
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  logLevel: 'warning',
});

// Asosiy oyna preload'i ham sandbox'da: CJS, faqat `electron`.
await build({
  entryPoints: { 'main-preload': join(root, 'src/main-preload.ts') },
  outdir: join(root, 'dist'),
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  logLevel: 'warning',
});

// Ekran tanlash oynasi: preload sandbox'da (CJS, faqat `electron`), renderer — brauzer ES moduli, html nusxalanadi.
await build({
  entryPoints: { 'picker-preload': join(root, 'src/picker-preload.ts') },
  outdir: join(root, 'dist'),
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  logLevel: 'warning',
});
await build({
  entryPoints: { picker: join(root, 'src/picker.ts') },
  outdir: join(root, 'dist/renderer'),
  bundle: true,
  platform: 'browser',
  target: 'chrome140',
  format: 'esm',
  logLevel: 'warning',
});
cpSync(join(root, 'src/picker.html'), join(root, 'dist/renderer/picker.html'));
