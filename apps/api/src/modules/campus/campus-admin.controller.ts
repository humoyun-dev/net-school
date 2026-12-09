import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { campusAuditQuerySchema, createCampusPairingSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { CampusService } from './campus.service.ts';

@Controller('api/v1/campus-hubs')
export class CampusAdminController {
  constructor(@Inject(CampusService) private readonly campus: CampusService) {}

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

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Param('id') id: string, @Req() req: Request) {
    return this.campus.revoke(requestContext(req), id);
  }
}
