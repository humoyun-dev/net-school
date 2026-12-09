import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { campusSyncSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { requestContext } from '../../common/request-context.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { CampusService } from './campus.service.ts';
import { CampusActionsService } from './campus-actions.service.ts';
import { authenticatedHub, CampusAuthGuard } from './campus-verifier.ts';

// Kampus hub'ining o'zi chaqiradi: sessiya va Origin yo'q, har so'rov hub kaliti bilan imzolangan.
// Tana chegarasi (8 MiB) faqat shu yo'lda va faqat jonli hub ID'si bilan — app.ts'da.
@Controller('api/v1/campus')
@DeviceRoute()
@UseGuards(CampusAuthGuard)
export class CampusSyncController {
  constructor(
    @Inject(CampusService) private readonly campus: CampusService,
    @Inject(CampusActionsService) private readonly actions: CampusActionsService,
  ) {}

  @Post('sync')
  @HttpCode(200)
  sync(@Body() body: unknown, @Req() req: Request) {
    return this.campus.sync(
      authenticatedHub(req),
      parseBody(campusSyncSchema, body),
      requestContext(req).correlationId,
    );
  }

  // Imzoli GET (bo'sh tana): 8 MiB darvozasi faqat POST /sync'ga tegishli.
  @Get('packages/:sha256')
  async download(@Param('sha256') sha256: string, @Req() req: Request) {
    const { size, stream } = await this.actions.downloadPackage(authenticatedHub(req), sha256);
    return new StreamableFile(stream, { type: 'application/octet-stream', length: size });
  }
}
