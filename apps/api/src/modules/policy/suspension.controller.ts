import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import { createAppBlockSuspensionSchema } from '@netschool/contracts';
import type { Request, Response } from 'express';
import { idempotencyKeyOf } from '../../common/idempotency.ts';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { parseSiteId } from './policy.service.ts';
import { SuspensionService } from './suspension.service.ts';

// Dastur taqiqini vaqtincha olib turish (faqat `policy.manage`): dizayn §5.5.
@Controller('api/v1/policies/app-block-suspensions')
export class SuspensionController {
  constructor(@Inject(SuspensionService) private readonly suspensions: SuspensionService) {}

  @Post()
  async create(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = idempotencyKeyOf(req);
    const input = parseBody(createAppBlockSuspensionSchema, body);
    const result = await this.suspensions.create(requestContext(req), input, key);
    res.status(result.status);
    return result.body;
  }

  @Get()
  list(@Query('siteId') siteId: unknown, @Req() req: Request) {
    return this.suspensions.list(requestContext(req), parseSiteId(siteId));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Req() req: Request) {
    return this.suspensions.cancel(requestContext(req), id);
  }
}
