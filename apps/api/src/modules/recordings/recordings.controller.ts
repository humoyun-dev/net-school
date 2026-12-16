import { Body, Controller, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { declareRecordingRequestSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { ApiError } from '../../common/errors.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { authenticatedDevice, DeviceAuthGuard, DeviceUploadGuard } from '../devices/device-auth.guard.ts';
import { RecordingsService } from './recordings.service.ts';

const binary = (req: Request) => {
  if (req.headers['content-type'] !== 'application/octet-stream') throw new ApiError('validation_failed');
  return req;
};

@Controller('api/v1/device/recordings')
@DeviceRoute()
export class DeviceRecordingsController {
  constructor(@Inject(RecordingsService) private readonly recordings: RecordingsService) {}

  @Post()
  @UseGuards(DeviceAuthGuard)
  declare(@Body() body: unknown, @Req() req: Request) {
    return this.recordings.declare(authenticatedDevice(req), parseBody(declareRecordingRequestSchema, body));
  }

  @Put(':id/content')
  @UseGuards(DeviceUploadGuard)
  @HttpCode(204)
  async content(@Param('id') id: string, @Req() req: Request): Promise<void> {
    const length = Number(req.headers['content-length'] ?? -1);
    await this.recordings.receive(authenticatedDevice(req), id, length, binary(req));
  }
}
