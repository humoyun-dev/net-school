import { execFile } from 'node:child_process';

const GUID =
  /^\s*MachineGuid\s+REG_SZ\s+([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*$/m;

// `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid` chiqishidan GUID (noto'g'ri bo'lsa null).
export function parseMachineGuid(regQueryOutput: string): string | null {
  return GUID.exec(regQueryOutput)?.[1] ?? null;
}

// Faqat Windows; boshqa OS yoki o'qib bo'lmasa null (xona tokeni bunday kompyuterda ishlamaydi).
export function readMachineGuid(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
      { windowsHide: true },
      (err, stdout) => resolve(err ? null : parseMachineGuid(stdout)),
    );
  });
}
