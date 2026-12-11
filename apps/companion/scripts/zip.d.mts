export interface ZipEntry {
  name: string;
  data: Buffer;
  // Unix rejimi (faqat readZip withModes bilan yoki writeZip'ga berilganda).
  mode?: number;
}
export function readZip(buf: Buffer, opts?: { withModes?: boolean }): ZipEntry[];
export function writeZip(entries: ZipEntry[]): Buffer;
