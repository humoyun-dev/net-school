import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { LoginThrottle } from '../identity/login-throttle.ts';
import { PolicyModule } from '../policy/policy.module.ts';
import { PowerModule } from '../power/power.module.ts';
import { SoftwareModule } from '../software/software.module.ts';
import { CAMPUS_CLAIM_THROTTLE, CampusService } from './campus.service.ts';
import { CampusActionsService } from './campus-actions.service.ts';
import { CampusAdminController } from './campus-admin.controller.ts';
import { CampusExecutor } from './campus-executor.service.ts';
import { CampusHubController } from './campus-hub.controller.ts';
import { CampusLinkService } from './campus-link.service.ts';
import { CampusPackageFetcher } from './campus-package.fetcher.ts';
import { CampusSyncController } from './campus-sync.controller.ts';
import { CampusSyncWorker } from './campus-sync.worker.ts';
import { CampusAuthGuard, CampusVerifier } from './campus-verifier.ts';
import { CentralClock } from './central-client.ts';

@Module({
  imports: [PolicyModule, PowerModule, SoftwareModule],
  controllers: [CampusAdminController, CampusHubController, CampusSyncController],
  providers: [
    Access,
    CampusService,
    CampusActionsService,
    CampusVerifier,
    CampusAuthGuard,
    // Kampus tomoni (P3c): markazga sinxronlash; standalone'da tick 'disabled'.
    CampusLinkService,
    CampusSyncWorker,
    CampusExecutor,
    // Sync va paket yuklash bitta imzo hisoblagichi bilan.
    CentralClock,
    CampusPackageFetcher,
    // Claim IP cheklovi boshqa cheklovlardan alohida hisoblanadi.
    { provide: CAMPUS_CLAIM_THROTTLE, useFactory: (now: Clock) => new LoginThrottle(now), inject: [CLOCK] },
  ],
  // Maintenance worker amal muddatini tugatadi.
  exports: [CampusActionsService],
})
export class CampusModule {}
