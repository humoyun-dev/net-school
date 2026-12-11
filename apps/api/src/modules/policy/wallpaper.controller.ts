import { Controller, Get, Inject, Param, Post, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../common/errors.ts';
import { requestContext } from '../../common/request-context.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { authenticatedDevice, DeviceAuthGuard } from '../devices/device-auth.guard.ts';
import { parseSiteId } from './policy.service.ts';
import { WallpaperService } from './wallpaper.service.ts';

const image = (file: { contentType: string; size: number; stream: NodeJS.ReadableStream }) =>
  new StreamableFile(file.stream as never, { type: file.contentType, length: file.size });

// Panel: tana — rasmning o'zi (JSON parser unga tegmaydi).
@Controller('api/v1/policies/wallpaper-image')
export class WallpaperController {
  constructor(@Inject(WallpaperService) private readonly wallpaper: WallpaperService) {}

  @Post()
  upload(@Query('siteId') siteId: unknown, @Req() req: Request) {
    if (req.headers['content-type'] !== 'application/octet-stream') throw new ApiError('validation_failed');
    return this.wallpaper.upload(requestContext(req), parseSiteId(siteId), req);
  }

  @Get(':sha256')
  async read(@Param('sha256') sha256: string, @Query('siteId') siteId: unknown, @Req() req: Request) {
    return image(await this.wallpaper.forPanel(requestContext(req), parseSiteId(siteId), sha256));
  }
}

// Companion (qurilma imzosi): oboi rasmini yuklab oladi va SHA-256 ni o'zi tekshiradi.
@Controller('api/v1/device/wallpaper')
@DeviceRoute()
@UseGuards(DeviceAuthGuard)
export class DeviceWallpaperController {
  constructor(@Inject(WallpaperService) private readonly wallpaper: WallpaperService) {}

  @Get(':sha256')
  async download(@Param('sha256') sha256: string, @Req() req: Request) {
    return image(await this.wallpaper.forDevice(authenticatedDevice(req), sha256));
  }
}
