import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { AdminRecordingsController, DeviceRecordingsController } from './recordings.controller.ts';
import { RecordingsService } from './recordings.service.ts';

@Module({
  controllers: [DeviceRecordingsController, AdminRecordingsController],
  providers: [Access, RecordingsService],
  exports: [RecordingsService],
})
export class RecordingsModule {}
