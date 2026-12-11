import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { IdentityModule } from '../identity/identity.module.ts';
import { DeviceThumbnailController } from './device-thumbnail.controller.ts';
import { ThumbnailIngest } from './thumbnail-ingest.ts';
import { ThumbnailStore } from './thumbnail-store.ts';
import { ThumbnailStream } from './thumbnail-stream.ts';
import { ThumbnailWatch } from './thumbnail-watch.ts';
import { ThumbnailsController } from './thumbnails.controller.ts';

@Module({
  imports: [IdentityModule],
  controllers: [ThumbnailsController, DeviceThumbnailController],
  providers: [Access, ThumbnailStore, ThumbnailWatch, ThumbnailIngest, ThumbnailStream],
  exports: [ThumbnailStore, ThumbnailStream, ThumbnailWatch],
})
export class ThumbnailsModule {}
