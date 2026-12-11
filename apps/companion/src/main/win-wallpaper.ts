import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { WallpaperPort, WallpaperStore } from '../core/wallpaper-guard.ts';
import { loadKoffi } from './koffi.ts';

const SPI_SETDESKWALLPAPER = 0x0014;
const SPI_GETDESKWALLPAPER = 0x0073;
const SPIF_UPDATEINIFILE_SENDCHANGE = 0x01 | 0x02;
const HWND_BROADCAST = 0xffff;
const WM_SETTINGCHANGE = 0x001a;
const SMTO_ABORTIFHUNG = 0x0002;
const MAX_PATH_CHARS = 1024;

// Windows: user32 SystemParametersInfoW (foydalanuvchi sessiyasida, Companion jarayonidan). dir — Companion'ning
// foydalanuvchi katalogidagi qulflangan oboi nusxasi va holati.
export function windowsWallpaper(dir: string): { port: WallpaperPort; store: WallpaperStore } {
  const user32 = loadKoffi().load('user32.dll');
  const getW = user32.func(
    'bool __stdcall SystemParametersInfoW(uint32 uiAction, uint32 uiParam, _Out_ void *pvParam, uint32 fWinIni)',
  ) as (action: number, param: number, buf: Buffer, ini: number) => boolean;
  const setW = user32.func(
    'bool __stdcall SystemParametersInfoW(uint32 uiAction, uint32 uiParam, str16 pvParam, uint32 fWinIni)',
  ) as (action: number, param: number, path: string, ini: number) => boolean;
  const broadcast = user32.func(
    'intptr_t __stdcall SendMessageTimeoutW(intptr_t hWnd, uint32 Msg, uintptr_t wParam, str16 lParam, uint32 fuFlags, uint32 uTimeout, _Out_ void *lpdwResult)',
  ) as (
    hwnd: number,
    msg: number,
    wParam: number,
    lParam: string,
    flags: number,
    timeout: number,
    out: Buffer,
  ) => number;
  const state = join(dir, 'wallpaper-lock.json');
  const appliedState = join(dir, 'wallpaper-image.json');

  const port: WallpaperPort = {
    get() {
      const buf = Buffer.alloc(MAX_PATH_CHARS * 2);
      if (!getW(SPI_GETDESKWALLPAPER, MAX_PATH_CHARS, buf, 0)) throw new Error('SPI_GETDESKWALLPAPER');
      const text = buf.toString('utf16le');
      const end = text.indexOf('\0');
      return end === -1 ? text : text.slice(0, end);
    },
    set(path) {
      if (!setW(SPI_SETDESKWALLPAPER, 0, path, SPIF_UPDATEINIFILE_SENDCHANGE)) throw new Error('SPI_SETDESKWALLPAPER');
    },
    keep(path) {
      const copy = join(dir, `locked-wallpaper${extname(path) || '.jpg'}`);
      if (!existsSync(path) || path.toLowerCase() === copy.toLowerCase()) return path;
      mkdirSync(dir, { recursive: true });
      copyFileSync(path, copy);
      return copy;
    },
    refreshPolicy() {
      // Explorer cheklovlar keshini yangilaydi (Sozlamalardagi fon sahifasi chiqib-kirishsiz yopiladi).
      broadcast(HWND_BROADCAST, WM_SETTINGCHANGE, 0, 'Policy', SMTO_ABORTIFHUNG, 5000, Buffer.alloc(8));
    },
  };
  const store: WallpaperStore = {
    load() {
      try {
        const v = JSON.parse(readFileSync(state, 'utf8')) as { path?: unknown };
        return typeof v.path === 'string' ? v.path : null;
      } catch {
        return null;
      }
    },
    save(path) {
      if (path === null) {
        rmSync(state, { force: true });
        return;
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(state, JSON.stringify({ path }));
    },
    loadApplied() {
      try {
        const v = JSON.parse(readFileSync(appliedState, 'utf8')) as { sha256?: unknown };
        return typeof v.sha256 === 'string' ? v.sha256 : null;
      } catch {
        return null;
      }
    },
    saveApplied(sha256) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(appliedState, JSON.stringify({ sha256 }));
    },
  };
  return { port, store };
}
