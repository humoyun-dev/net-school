export const DEB_POSTINST: string;
export const DEB_PRERM: string;
export function debControl(opts: { version: string; debArch: string; installedSize: number }): string;
export function rpmSpec(opts: { version: string; files: { path: string; mode: string }[]; dirs: string[] }): string;
export interface BuildRequest {
  kind: 'deb' | 'rpm';
  // Payload, DEBIAN/, netschool.spec va modes fayli turgan katalog (faqat o'qiladi).
  stage: string;
  out: string;
  rpmArch: string;
}
export function dockerBuild(req: BuildRequest): void;
export function packLinux(opts: {
  arch: 'x64' | 'arm64';
  appDistDir: string;
  // `pnpm build:helper` natijasi: netschool-helper-linux-{amd64,arm64} (yo'q bo'lsa paket yig'ilmaydi).
  helperDistDir: string;
  outDir: string;
  getElectronZip: (opts: { version: string; arch: string }) => Promise<Buffer>;
  pkgVersion: string;
  // Berilsa: Companion katalogiga nisbatan yo'llar + ildizda netschool-helper bilan yangilanish zip'i yoziladi.
  updateZipOut?: string;
  version?: string;
  build?: (req: BuildRequest) => void | Promise<void>;
}): Promise<{ deb: string; rpm: string; updateZip?: string }>;
