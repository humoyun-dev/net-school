import { Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { requestContext } from '../../common/request-context.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { authenticatedDevice, DeviceAuthGuard } from '../devices/device-auth.guard.ts';
import { MediaService } from './media.service.ts';

@Controller('api/v1')
export class MediaController {
  constructor(@Inject(MediaService) private readonly media: MediaService) {}

  @Get('media')
  info() {
    return { enabled: this.media.enabled };
  }

  @Post('lessons/:lessonId/show')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  start(@Param('lessonId') lessonId: string, @Req() req: Request) {
    return this.media.start(requestContext(req), lessonId);
  }

  @Post('lessons/:lessonId/show/renew')
  @HttpCode(204)
  async renew(@Param('lessonId') lessonId: string, @Req() req: Request): Promise<void> {
    await this.media.renew(requestContext(req), lessonId);
  }

  @Delete('lessons/:lessonId/show')
  @HttpCode(204)
  async stop(@Param('lessonId') lessonId: string, @Req() req: Request): Promise<void> {
    await this.media.stop(requestContext(req), lessonId);
  }
}

@Controller('api/v1/device/show')
@DeviceRoute()
@UseGuards(DeviceAuthGuard)
export class DeviceShowController {
  constructor(@Inject(MediaService) private readonly media: MediaService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  watch(@Req() req: Request) {
    return this.media.watch(authenticatedDevice(req));
  }
}
