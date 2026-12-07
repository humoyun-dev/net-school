import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { endLessonRequestSchema, startLessonRequestSchema } from '@netschool/contracts';
import type { Request, Response } from 'express';
import { idempotencyKeyOf } from '../../common/idempotency.ts';
import { requestContext } from '../../common/request-context.ts';
import { parseBody } from '../../common/validation.ts';
import { LessonsService } from './lessons.service.ts';

@Controller('api/v1')
export class LessonsController {
  constructor(@Inject(LessonsService) private readonly lessons: LessonsService) {}

  @Post('rooms/:roomId/lessons')
  async start(
    @Param('roomId') roomId: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = idempotencyKeyOf(req);
    const result = await this.lessons.start(
      requestContext(req),
      roomId,
      parseBody(startLessonRequestSchema, body),
      key,
    );
    res.status(result.status);
    return result.body;
  }

  @Get('rooms/:roomId/lessons/active')
  async active(@Param('roomId') roomId: string, @Req() req: Request) {
    return { lesson: await this.lessons.active(requestContext(req), roomId) };
  }

  @Get('rooms/:roomId/restart')
  roomRestart(@Param('roomId') roomId: string, @Req() req: Request) {
    return this.lessons.roomRestart(requestContext(req), roomId);
  }

  @Post('lessons/:lessonId/restart')
  async restartNow(
    @Param('lessonId') lessonId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.lessons.restartNow(requestContext(req), lessonId, idempotencyKeyOf(req));
    res.status(result.status);
    return result.body;
  }

  @Delete('lessons/:lessonId/restart')
  @HttpCode(204)
  async restartCancel(@Param('lessonId') lessonId: string, @Req() req: Request): Promise<void> {
    await this.lessons.restartCancel(requestContext(req), lessonId);
  }

  @Get('lessons/:lessonId')
  get(@Param('lessonId') lessonId: string, @Req() req: Request) {
    return this.lessons.get(requestContext(req), lessonId);
  }

  @Post('lessons/:lessonId/end')
  async end(
    @Param('lessonId') lessonId: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parseBody(endLessonRequestSchema, body ?? {});
    const result = await this.lessons.end(requestContext(req), lessonId, input, idempotencyKeyOf(req));
    res.status(result.status);
    return result.body;
  }
}
