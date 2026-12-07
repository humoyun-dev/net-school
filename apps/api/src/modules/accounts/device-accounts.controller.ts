import { Body, Controller, Get, HttpCode, Inject, Param, Put, Req, UseGuards } from '@nestjs/common';
import { helperAccountResultSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { correlationIdOf } from '../../common/correlation.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { DB, type Db } from '../../db/client.ts';
import { authenticatedDevice, HelperAuthGuard } from '../devices/device-auth.guard.ts';
import { AccountsService, pendingAccountActionOf } from './accounts.service.ts';

// Helper: o'z amalini olish va natijasini yuborish (ADR 0014: helper kaliti faqat `/device/helper/*`da).
@Controller('api/v1/device/helper/account-action')
@DeviceRoute()
@UseGuards(HelperAuthGuard)
export class DeviceAccountsController {
  constructor(
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  @Get()
  async pending(@Req() req: Request) {
    return { action: await pendingAccountActionOf(this.db, authenticatedDevice(req).id, this.now()) };
  }

  @Put(':id/result')
  @HttpCode(204)
  async result(@Param('id') id: string, @Body() body: unknown, @Req() req: Request): Promise<void> {
    const input = parseBody(helperAccountResultSchema, body);
    await this.accounts.report(authenticatedDevice(req), id, input, correlationIdOf(req));
  }
}
