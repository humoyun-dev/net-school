import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { loadKoffi } from './koffi.ts';

// Ekran yozuvi papkasi (egasi, 2026-12-20: laboratoriya kompyuterlarida C: to'lgan). D: doimiy lokal disk bo'lsa spool,
// arxiv va yuklash temp'i `D:\NetSchool\yozuvlar\<foydalanuvchi>-<tasodifiy>` ostida, aks holda avvalgidek userData'da.
// Nom tasodifiy, shuning uchun boshqa o'quvchi papkani oldindan yaratib qo'ya olmaydi; ruxsatlar har ishga tushishda
// faqat shu foydalanuvchi, Administrators va SYSTEM'ga qayta qo'yiladi (D: ildizi `Users`ga o'qishni beradi).
// shortcut: papka egasi tekshirilmaydi (yo'qolgan papka nomini boshqa foydalanuvchi qayta yaratsa va bizga to'liq ruxsat
// bersa, u egasi bo'lib qoladi); kerak bo'lsa Get-Acl bilan egasini tekshirish.
export const D_ROOT = 'D:\\NetSchool\\yozuvlar';
const MEMO = 'recordings-dir.txt';
const DRIVE_FIXED = 3;

export interface RecordingDirDeps {
  root: string;
  fixedDrive: () => boolean;
  // Papkani faqat joriy foydalanuvchi + Administrators + SYSTEM ko'radigan qiladi; muvaffaqiyatda true.
  restrict: (dir: string) => Promise<boolean>;
  user: string;
}

export async function recordingBaseDir(userData: string, deps: RecordingDirDeps = windowsDeps()): Promise<string> {
  if (!deps.fixedDrive()) return userData;
  const memo = join(userData, MEMO);
  const remembered = (await readFile(memo, 'utf8').catch(() => '')).trim();
  if (remembered.startsWith(deps.root) && (await isDir(remembered)) && (await deps.restrict(remembered))) {
    return remembered;
  }
  try {
    await mkdir(deps.root, { recursive: true });
    const dir = join(
      deps.root,
      `${deps.user.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}-${randomBytes(6).toString('hex')}`,
    );
    await mkdir(dir); // recursive emas: nom band bo'lsa xato (birovniki ishlatilmaydi)
    if (!(await deps.restrict(dir))) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      return userData;
    }
    await writeFile(memo, dir);
    return dir;
  } catch (err) {
    console.warn(
      `recording: D: folder unavailable, using the profile (${(err as NodeJS.ErrnoException).code ?? 'error'})`,
    );
    return userData;
  }
}

// Disklar orasida `rename` ishlamaydi (EXDEV): nusxa, keyin o'chirish. Ko'chmagan fayl joyida qoladi (keyingi safar).
export async function moveFiles(from: string, to: string): Promise<void> {
  const names = (await readdir(from).catch(() => [] as string[])).filter((n) => n.endsWith('.webm'));
  if (names.length === 0) return;
  await mkdir(to, { recursive: true });
  for (const name of names) {
    try {
      await copyFile(join(from, name), join(to, name));
      await rm(join(from, name), { force: true });
    } catch {
      // best-effort
    }
  }
}

async function isDir(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
}

function windowsDeps(): RecordingDirDeps {
  const domain = process.env.USERDOMAIN;
  const user = userInfo().username;
  const account = domain ? `${domain}\\${user}` : user;
  return {
    root: D_ROOT,
    user,
    fixedDrive: () => {
      if (process.platform !== 'win32') return false;
      try {
        const kernel32 = loadKoffi().load('kernel32.dll');
        const getDriveType = kernel32.func('uint32 __stdcall GetDriveTypeW(str16 root)');
        return getDriveType('D:\\') === DRIVE_FIXED;
      } catch {
        return false;
      }
    },
    restrict: (dir) =>
      new Promise((resolve) => {
        // (OI)(CI)F — papka va ichidagi hamma narsaga to'liq; meros uziladi (/inheritance:r), boshqalar ko'rmaydi.
        execFile(
          'icacls',
          [dir, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`, '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F'],
          { windowsHide: true, timeout: 30_000 },
          (err) => resolve(!err),
        );
      }),
  };
}
