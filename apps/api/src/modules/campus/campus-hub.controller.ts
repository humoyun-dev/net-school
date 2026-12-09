import { Body, Controller, Header, Inject, Post, Req } from '@nestjs/common';
import { campusClaimSchema } from '@netschool/contracts';
import type { Request } from 'express';
import { requestContext } from '../../common/request-context.ts';
import { DeviceRoute, Public } from '../../common/route-flags.ts';
import { parseBody } from '../../common/validation.ts';
import { CampusService } from './campus.service.ts';

// Kampus hub'i sessiya va Origin'siz keladi: token — yagona hujjat. DeviceRoute OriginGuard'ni ham o'tkazadi.
@Controller('api/v1/campus')
export class CampusHubController {
  constructor(@Inject(CampusService) private readonly campus: CampusService) {}

  @Post('claim')
  @Public()
  @DeviceRoute()
  @Header('Cache-Control', 'no-store')
  claim(@Body() body: unknown, @Req() req: Request) {
    const ctx = requestContext(req);
    return this.campus.claim(parseBody(campusClaimSchema, body), ctx.clientIp, ctx.correlationId);
  }
}
