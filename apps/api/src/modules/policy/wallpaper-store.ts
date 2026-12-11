import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { WallpaperImage } from '@netschool/contracts';
import { ApiError } from '../../common/errors.ts';
import type { ApiConfig } from '../../config/config.ts';

export const WALLPAPER_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png' } as const;

// Rasm fayli: `FILES_DIR/wallpapers/<sha256>.<jpg|png>` (kontent bo'yicha manzil). Chaqiruvchi sha256 ni hex64 deb tekshirgan.
export const wallpaperDir = (config: ApiConfig) => {
  if (!config.files) throw new ApiError('capability_unavailable', 'File storage is not configured');
  return join(config.files.dir, 'wallpapers');
};
export const wallpaperPath = (config: ApiConfig, image: WallpaperImage) =>
  join(wallpaperDir(config), `${image.sha256}.${WALLPAPER_EXT[image.contentType]}`);

// Bazaviy hujjat yozishning har yo'li (panel PUT, kampus executor, tiklash) shu yerdan o'tadi: bu hub'da yo'q rasmga
// ishora qiluvchi siyosat qurilmalarga 404 beradi, shuning uchun saqlanmaydi.
export async function assertWallpaperStored(config: ApiConfig, image: WallpaperImage | null | undefined) {
  if (!image) return;
  const file = config.files ? await stat(wallpaperPath(config, image)).catch(() => null) : null;
  if (!file || file.size !== image.size) throw new ApiError('validation_failed', 'Wallpaper image is not uploaded');
}
