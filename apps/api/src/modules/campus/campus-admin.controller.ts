import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  campusActionsQuerySchema,
  campusAuditQuerySchema,
  createCampusActionSchema,
  createCampusPairingSchema,
} from '@netschool/contracts';
import type { Request, Response } from 'express';
import { idempotencyKeyOf } from '../../common/idempotency.ts';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { CampusService } from './campus.service.ts';
import { CampusActionsService } from './campus-actions.service.ts';

@Controller('api/v1/campus-hubs')
export class CampusAdminController {
  constructor(
    @Inject(CampusService) private readonly campus: CampusService,
    @Inject(CampusActionsService) private readonly actions: CampusActionsService,
  ) {}

  @Post('pairings')
  @Header('Cache-Control', 'no-store')
  createPairing(@Body() body: unknown, @Req() req: Request) {
    return this.campus.createPairing(requestContext(req), parseBody(createCampusPairingSchema, body));
  }

  @Get()
  list(@Req() req: Request) {
    return this.campus.list(requestContext(req));
  }

  @Get(':id')
  detail(@Param('id') id: string, @Req() req: Request) {
    return this.campus.detail(requestContext(req), id);
  }

  @Get(':id/audit')
  audit(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    return this.campus.auditPage(requestContext(req), id, parseBody(campusAuditQuerySchema, query));
  }

  // 201: navbatga qo'yildi; kampusda bajarilgani keyin `status`/`result`da.
  @Post(':id/actions')
  async createAction(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = idempotencyKeyOf(req);
    const result = await this.actions.create(requestContext(req), id, parseBody(createCampusActionSchema, body), key);
    res.status(result.status);
    return result.body;
  }

  @Get(':id/actions')
  async listActions(@Param('id') id: string, @Query() query: unknown, @Req() req: Request) {
    const { limit } = parseBody(campusActionsQuerySchema, query);
    return { actions: await this.actions.list(requestContext(req), id, limit) };
  }

  @Post(':id/actions/:actionId/cancel')
  @HttpCode(200)
  cancelAction(@Param('id') id: string, @Param('actionId') actionId: string, @Req() req: Request) {
    return this.actions.cancel(requestContext(req), id, actionId);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Param('id') id: string, @Req() req: Request) {
    return this.campus.revoke(requestContext(req), id);
  }
}
