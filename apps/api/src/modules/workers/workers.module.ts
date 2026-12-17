import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.ts';
import { CampusModule } from '../campus/campus.module.ts';
import { LessonFilesModule } from '../lesson-files/lesson-files.module.ts';
import { LessonsModule } from '../lessons/lessons.module.ts';
import { MediaModule } from '../media/media.module.ts';
import { PolicyModule } from '../policy/policy.module.ts';
import { RecordingsModule } from '../recordings/recordings.module.ts';
import { RemoteSessionsModule } from '../remote-sessions/remote-sessions.module.ts';
import { SoftwareModule } from '../software/software.module.ts';
import { MaintenanceWorker } from './maintenance.worker.ts';
import { OutboxWorker } from './outbox.worker.ts';

@Module({
  imports: [
    MediaModule,
    LessonFilesModule,
    RecordingsModule,
    SoftwareModule,
    AccountsModule,
    LessonsModule,
    RemoteSessionsModule,
    PolicyModule,
    CampusModule,
  ],
  providers: [OutboxWorker, MaintenanceWorker],
  exports: [OutboxWorker, MaintenanceWorker],
})
export class WorkersModule {}
