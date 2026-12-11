import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { DeviceShowController, MediaController } from './media.controller.ts';
import { MediaService } from './media.service.ts';
import { SignalProxy } from './signal-proxy.ts';

@Module({
  controllers: [MediaController, DeviceShowController],
  providers: [Access, MediaService, SignalProxy],
  exports: [MediaService],
})
export class MediaModule {}
