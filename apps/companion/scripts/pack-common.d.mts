export function assertNotTestBuild(appDistDir: string): void;
export function readHelper(opts: {
  helperDistDir: string;
  os: 'linux' | 'darwin';
  goArch: string;
  // Bajariladigan fayl sarlavhasi (ELF yoki Mach-O).
  magic: Buffer;
  kind: string;
}): Buffer;
// Yo'llar resources/app'ga nisbatan (`package.json`, `dist/...`).
export function appPayloadEntries(appDistDir: string): { path: string; data: Buffer }[];
export function runPackCli<T>(opts: {
  platform: 'linux' | 'darwin';
  tmpPrefix: string;
  pack: (opts: {
    arch: 'x64' | 'arm64';
    appDistDir: string;
    helperDistDir: string;
    outDir: string;
    pkgVersion: string;
    getElectronZip: (opts: { version: string; arch: string }) => Promise<Buffer>;
  }) => Promise<T>;
}): Promise<T>;
