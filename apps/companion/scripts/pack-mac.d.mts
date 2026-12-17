export const HELPER_APPS: { suffix: string; idSuffix: string; from: string; name: string }[];
export const POSTINSTALL: string;
export const ENROLL_SH: string;
export function mainPlist(xml: string): string;
export function helperPlist(xml: string, suffix: string): string;
export function lockBundles<T extends object>(
  components: T[],
): (T & { BundleIsRelocatable: false; BundleIsVersionChecked: false })[];
export interface MacTools {
  // Ad-hoc imzo (`codesign --force [--deep] -s -`).
  codesign(path: string, opts?: { deep?: boolean }): void;
  // Komponent plist (BundleIsRelocatable=false) bilan `pkgbuild`; `root` — payload, `scripts` — postinstall papkasi.
  pkgbuild(req: { root: string; scripts: string; out: string; identifier: string; version: string }): void;
}
export const defaultTools: MacTools;
export function packMac(opts: {
  arch: 'x64' | 'arm64';
  appDistDir: string;
  // `pnpm build:helper` natijasi: netschool-helper-darwin-{amd64,arm64} (yo'q yoki Mach-O bo'lmasa paket yig'ilmaydi).
  helperDistDir: string;
  outDir: string;
  getElectronZip: (opts: { version: string; arch: string }) => Promise<Buffer>;
  pkgVersion: string;
  // Berilsa: imzodan keyin staging root'dan yangilanish zip'i yoziladi (havolalar havola yozuvi sifatida).
  updateZipOut?: string;
  version?: string;
  tools?: MacTools;
}): Promise<{ pkg: string; updateZip?: string }>;
