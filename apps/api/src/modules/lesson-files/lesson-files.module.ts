import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { CommandsModule } from '../commands/commands.module.ts';
import { DeviceFilesController, LessonFilesController } from './lesson-files.controller.ts';
import { LessonFilesService } from './lesson-files.service.ts';

@Module({
  imports: [CommandsModule],
  controllers: [LessonFilesController, DeviceFilesController],
  providers: [Access, LessonFilesService],
  exports: [LessonFilesService],
})
export class LessonFilesModule {}
