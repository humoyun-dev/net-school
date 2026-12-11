import { Body, Controller, Get, HttpCode, Inject, Param, Put, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { helperSoftwareResultSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { correlationIdOf } from '../../common/correlation.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { authenticatedDevice, HelperAuthGuard } from '../devices/device-auth.guard.ts';
import { RolloutService } from './rollout.service.ts';

// Helper: o'z amalini va paketini olish, natijasini yuborish (ADR 0014: helper kaliti faqat `/device/helper/*`da).
@Controller('api/v1/device/helper')
@DeviceRoute()
@UseGuards(HelperAuthGuard)
export class DeviceSoftwareController {
  constructor(@Inject(RolloutService) private readonly rollout: RolloutService) {}

  @Get('software-action')
  pending(@Req() req: Request) {
    return this.rollout.fetch(authenticatedDevice(req));
  }

  @Get('packages/:sha256')
  async download(@Param('sha256') sha256: string, @Req() req: Request) {
    const { size, stream } = await this.rollout.download(authenticatedDevice(req), sha256);
    return new StreamableFile(stream, { type: 'application/octet-stream', length: size });
  }

  @Put('software-action/:id/result')
  @HttpCode(204)
  async result(@Param('id') id: string, @Body() body: unknown, @Req() req: Request): Promise<void> {
    const input = parseBody(helperSoftwareResultSchema, body);
    await this.rollout.report(authenticatedDevice(req), id, input, correlationIdOf(req));
  }
}
