import { Module } from '@nestjs/common';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { LoginThrottle } from '../identity/login-throttle.ts';
import { CAMPUS_CLAIM_THROTTLE, CampusService } from './campus.service.ts';
import { CampusAdminController } from './campus-admin.controller.ts';
import { CampusHubController } from './campus-hub.controller.ts';
import { CampusSyncController } from './campus-sync.controller.ts';
import { CampusAuthGuard, CampusVerifier } from './campus-verifier.ts';

@Module({
  controllers: [CampusAdminController, CampusHubController, CampusSyncController],
  providers: [
    Access,
    CampusService,
    CampusVerifier,
    CampusAuthGuard,
    // Claim IP cheklovi boshqa cheklovlardan alohida hisoblanadi.
    { provide: CAMPUS_CLAIM_THROTTLE, useFactory: (now: Clock) => new LoginThrottle(now), inject: [CLOCK] },
  ],
})
export class CampusModule {}
