import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import {
  claimRequestSchema,
  createChromeosTokenRequestSchema,
  createEnrollmentBatchRequestSchema,
  createEnrollmentRequestSchema,
} from '@netschool/contracts';
import type { Request } from 'express';
import { requestContext } from '../../common/request-context.ts';
import { DeviceRoute } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { EnrollmentsService } from './enrollments.service.ts';

@Controller('api/v1')
export class EnrollmentsController {
  constructor(@Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService) {}

  @Post('enrollments/batch')
  @Header('Cache-Control', 'no-store')
  createBatch(@Body() body: unknown, @Req() req: Request) {
    return this.enrollments.createBatch(requestContext(req), parseBody(createEnrollmentBatchRequestSchema, body));
  }

  @Post('enrollments')
  @Header('Cache-Control', 'no-store')
  create(@Body() body: unknown, @Req() req: Request) {
    return this.enrollments.create(requestContext(req), parseBody(createEnrollmentRequestSchema, body));
  }

  @Post('enrollments/chromeos')
  @Header('Cache-Control', 'no-store')
  createChromeos(@Body() body: unknown, @Req() req: Request) {
    return this.enrollments.createChromeosToken(requestContext(req), parseBody(createChromeosTokenRequestSchema, body));
  }

  @Post('enrollments/chromeos/:tokenId/revoke')
  @HttpCode(204)
  async revokeChromeos(@Param('tokenId') tokenId: string, @Req() req: Request): Promise<void> {
    await this.enrollments.revokeChromeosToken(requestContext(req), tokenId);
  }

  @Get('sites/:siteId/enrollments/chromeos')
  async listChromeos(@Param('siteId') siteId: string, @Req() req: Request) {
    return { tokens: await this.enrollments.listChromeosTokens(requestContext(req), siteId) };
  }

  @Post('enrollments/claim')
  @DeviceRoute()
  claim(@Body() body: unknown, @Req() req: Request) {
    const ctx = requestContext(req);
    return this.enrollments.claim(parseBody(claimRequestSchema, body), ctx.clientIp, ctx.correlationId);
  }

  @Delete('enrollments/:enrollmentId')
  @HttpCode(204)
  async revoke(@Param('enrollmentId') enrollmentId: string, @Req() req: Request): Promise<void> {
    await this.enrollments.revoke(requestContext(req), enrollmentId);
  }

  @Get('sites/:siteId/enrollments')
  async list(@Param('siteId') siteId: string, @Req() req: Request) {
    return { enrollments: await this.enrollments.list(requestContext(req), siteId) };
  }
}
