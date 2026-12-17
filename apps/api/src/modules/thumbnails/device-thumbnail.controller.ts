import { Controller, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../common/errors.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { DB, type Db } from '../../db/client.ts';
import { authenticatedDevice, DeviceAuthGuard } from '../devices/device-auth.guard.ts';
import { thumbnailScopeOf } from './active-lesson.ts';
import { ThumbnailStore } from './thumbnail-store.ts';
import { ThumbnailWatch } from './thumbnail-watch.ts';

export const THUMBNAIL_POST_PATH = '/api/v1/device/thumbnails';

// Brauzer kengaytmasi (ChromeOS) WS upgrade sarlavhalarini qo'ya olmaydi: kadr imzolangan POST bilan keladi
// (imzo aynan yuborilgan JPEG baytlari ustida). Qoidalar WS bilan bir xil; kadr faqat ThumbnailStore'ga tushadi.
@Controller('api/v1/device/thumbnails')
@DeviceRoute()
@UseGuards(DeviceAuthGuard)
export class DeviceThumbnailController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ThumbnailStore) private readonly store: ThumbnailStore,
    @Inject(ThumbnailWatch) private readonly watch: ThumbnailWatch,
  ) {}

  @Post()
  @HttpCode(204)
  async frame(@Req() req: Request): Promise<void> {
    const device = authenticatedDevice(req);
    const scope = await thumbnailScopeOf(this.db, this.watch, device.id);
    if (!scope) throw new ApiError('conflict');
    // Parser faqat `image/jpeg`ni Buffer qiladi (limit — THUMBNAIL_MAX_BYTES); boshqasida `req.body` Buffer emas.
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) throw new ApiError('validation_failed');
    const stored = this.store.put(device.id, scope.lessonId, body);
    if (stored === 'too_fast') throw new ApiError('rate_limited');
    if (stored === 'not_jpeg') throw new ApiError('validation_failed');
  }
}
