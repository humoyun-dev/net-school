import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { CatalogService } from './catalog.service.ts';
import { DeviceSoftwareController } from './device-software.controller.ts';
import { RolloutService } from './rollout.service.ts';
import { SoftwareController } from './software.controller.ts';

@Module({
  controllers: [SoftwareController, DeviceSoftwareController],
  providers: [Access, CatalogService, RolloutService],
  // Kampus executor'i markaz paketini katalogga qo'shadi va tarqatadi.
  exports: [CatalogService, RolloutService],
})
export class SoftwareModule {}
