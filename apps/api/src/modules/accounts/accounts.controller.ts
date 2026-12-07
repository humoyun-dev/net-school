import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import { createAccountActionRequestSchema, previewAccountActionRequestSchema } from '@netschool/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { idempotencyKeyOf } from '../../common/idempotency.ts';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { parseSiteId } from '../policy/policy.service.ts';
import { AccountsService } from './accounts.service.ts';

const listQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });

@Controller('api/v1/account-actions')
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly accounts: AccountsService) {}

  @Get('inventory')
  inventory(@Query('siteId') siteId: unknown, @Req() req: Request) {
    return this.accounts.inventory(requestContext(req), parseSiteId(siteId));
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: unknown, @Req() req: Request) {
    return this.accounts.preview(requestContext(req), parseBody(previewAccountActionRequestSchema, body));
  }

  // 202: qabul qilindi; natija har qurilma bo'yicha keyin keladi.
  @Post()
  async create(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const key = idempotencyKeyOf(req);
    const input = parseBody(createAccountActionRequestSchema, body);
    const result = await this.accounts.create(requestContext(req), input, key);
    res.status(result.status);
    return result.body;
  }

  @Get()
  async list(@Query() query: unknown, @Req() req: Request) {
    const { limit } = parseBody(listQuerySchema, query);
    return { actions: await this.accounts.list(requestContext(req), limit) };
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: Request) {
    return this.accounts.get(requestContext(req), id);
  }
}
