import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { LoginThrottle } from '../identity/login-throttle.ts';
import { PolicyModule } from '../policy/policy.module.ts';
import { CAMPUS_CLAIM_THROTTLE, CampusService } from './campus.service.ts';
import { CampusAdminController } from './campus-admin.controller.ts';
import { CampusHubController } from './campus-hub.controller.ts';
import { CampusLinkService } from './campus-link.service.ts';
import { CampusSyncController } from './campus-sync.controller.ts';
import { CampusSyncWorker } from './campus-sync.worker.ts';
import { CampusAuthGuard, CampusVerifier } from './campus-verifier.ts';

@Module({
  imports: [PolicyModule],
  controllers: [CampusAdminController, CampusHubController, CampusSyncController],
  providers: [
    Access,
    CampusService,
    CampusVerifier,
    CampusAuthGuard,
    // Kampus tomoni (P3c): markazga sinxronlash; standalone'da tick 'disabled'.
    CampusLinkService,
    CampusSyncWorker,
    // Claim IP cheklovi boshqa cheklovlardan alohida hisoblanadi.
    { provide: CAMPUS_CLAIM_THROTTLE, useFactory: (now: Clock) => new LoginThrottle(now), inject: [CLOCK] },
  ],
})
export class CampusModule {}
