import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  createSoftwareActionRequestSchema,
  previewSoftwareActionRequestSchema,
  uploadPackageQuerySchema,
} from '@netschool/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../common/errors.ts';
import { idempotencyKeyOf } from '../../common/idempotency.ts';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { CatalogService } from './catalog.service.ts';
import { RolloutService } from './rollout.service.ts';

@Controller('api/v1/software')
export class SoftwareController {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(RolloutService) private readonly rollout: RolloutService,
  ) {}

  @Get('packages')
  async packages(@Req() req: Request) {
    return { packages: await this.catalog.list(requestContext(req)) };
  }

  // Tana — paketning o'zi (JSON parser unga tegmaydi), ma'lumotlar so'rov satrida.
  @Post('packages')
  upload(@Query() query: unknown, @Req() req: Request) {
    if (req.headers['content-type'] !== 'application/octet-stream') throw new ApiError('validation_failed');
    return this.catalog.upload(requestContext(req), parseBody(uploadPackageQuerySchema, query), req);
  }

  @Delete('packages/:id')
  @HttpCode(204)
  async retire(@Param('id') id: string, @Req() req: Request): Promise<void> {
    await this.catalog.retire(requestContext(req), id);
  }

  @Post('actions/preview')
  @HttpCode(200)
  preview(@Body() body: unknown, @Req() req: Request) {
    return this.rollout.preview(requestContext(req), parseBody(previewSoftwareActionRequestSchema, body));
  }

  @Post('actions')
  async create(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parseBody(createSoftwareActionRequestSchema, body);
    const out = await this.rollout.create(requestContext(req), input, idempotencyKeyOf(req));
    res.status(out.status);
    return out.body;
  }

  @Get('actions')
  async list(@Req() req: Request) {
    return { actions: await this.rollout.list(requestContext(req)) };
  }

  @Get('actions/:id')
  get(@Param('id') id: string, @Req() req: Request) {
    return this.rollout.get(requestContext(req), id);
  }

  @Post('actions/:id/resume')
  @HttpCode(200)
  resume(@Param('id') id: string, @Req() req: Request) {
    return this.rollout.resume(requestContext(req), id);
  }

  @Post('actions/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Req() req: Request) {
    return this.rollout.cancel(requestContext(req), id);
  }
}
