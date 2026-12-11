import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ShowAccess } from '@netschool/contracts';
import { and, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { lessonDevices, lessons } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import type { AuthenticatedDevice } from '../devices/device-auth.guard.ts';
import { Outbox } from '../events/event-log.ts';
import { accessToken, liveShow, type MediaConfig, roomService, SHOW_LEASE_MS } from './livekit.ts';

type LessonRow = typeof lessons.$inferSelect;

// Har ko'rsatuvning o'z xonasi (nomi — yangi id): qayta boshlash eskisi bilan aralashmaydi. LiveKit'da `auto_create: false`: o'chirilgan xonaga eski token bilan qayta kirib bo'lmaydi.
@Injectable()
export class MediaService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Outbox) private readonly outbox: Outbox,
  ) {}

  get enabled(): boolean {
    return Boolean(this.config.media);
  }

  async start(ctx: RequestContext, lessonId: string): Promise<ShowAccess> {
    const lesson = await this.#owned(ctx, lessonId);
    const media = this.#media();
    if (lesson.status !== 'active') throw new ApiError('conflict', 'Lesson has ended', 'lesson_ended');
    const showId = randomUUID();
    try {
      await roomService(media, 'CreateRoom', { name: showId, emptyTimeout: 600 }, this.now());
    } catch {
      throw new ApiError('upstream_unavailable', 'Media server is not available');
    }
    const live = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({ showId: lessons.showId })
        .from(lessons)
        .where(eq(lessons.id, lesson.id))
        .for('update');
      const [row] = await tx
        .update(lessons)
        .set({ showId, showSeenAt: new Date(this.now()) })
        .where(and(eq(lessons.id, lesson.id), eq(lessons.status, 'active')))
        .returning({ id: lessons.id });
      // Shu orada dars tugagan: yaratilgan xona o'chiriladi. Oldingi ko'rsatuv xonasi ham yopiladi.
      const stale = row ? before?.showId : showId;
      if (stale) await this.outbox.enqueue(tx, lesson.organizationId, 'media.close', { roomName: stale });
      if (row) await this.#audit(tx, ctx, lesson, 'lesson.show_start');
      return Boolean(row);
    });
    this.outbox.kick();
    if (!live) throw new ApiError('conflict', 'Lesson has ended', 'lesson_ended');
    return this.#access(this.access.actor(ctx).userId, {
      room: showId,
      roomJoin: true,
      canPublish: true,
      canSubscribe: false,
      canPublishData: false,
      canPublishSources: ['screen_share', 'screen_share_audio'],
    });
  }

  async renew(ctx: RequestContext, lessonId: string): Promise<void> {
    const lesson = await this.#owned(ctx, lessonId);
    const [row] = await this.db
      .update(lessons)
      .set({ showSeenAt: new Date(this.now()) })
      .where(
        and(
          eq(lessons.id, lesson.id),
          eq(lessons.status, 'active'),
          isNotNull(lessons.showId),
          gt(lessons.showSeenAt, new Date(this.now() - SHOW_LEASE_MS)),
        ),
      )
      .returning({ id: lessons.id });
    if (!row) throw new ApiError('conflict', 'Nothing is being shown', 'not_showing');
  }

  async stop(ctx: RequestContext, lessonId: string): Promise<void> {
    const lesson = await this.#owned(ctx, lessonId);
    await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({ showId: lessons.showId })
        .from(lessons)
        .where(eq(lessons.id, lesson.id))
        .for('update');
      if (!before?.showId) return;
      await tx.update(lessons).set({ showId: null, showSeenAt: null }).where(eq(lessons.id, lesson.id));
      await this.outbox.enqueue(tx, lesson.organizationId, 'media.close', { roomName: before.showId });
      await this.#audit(tx, ctx, lesson, 'lesson.show_stop');
    });
    this.outbox.kick();
  }

  // Yangilanmay qolgan ko'rsatuvlar (tab yopilgan, aloqa uzilgan): xona o'chiriladi.
  async expireShows(now: number): Promise<void> {
    if (!this.config.media) return;
    const stale = lte(lessons.showSeenAt, new Date(now - SHOW_LEASE_MS));
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: lessons.id, showId: lessons.showId, organizationId: lessons.organizationId })
        .from(lessons)
        .where(and(isNotNull(lessons.showId), stale))
        .for('update');
      for (const row of rows) {
        await tx.update(lessons).set({ showId: null, showSeenAt: null }).where(eq(lessons.id, row.id));
        await this.outbox.enqueue(tx, row.organizationId, 'media.close', { roomName: row.showId as string });
      }
    });
  }

  // Qurilma: o'z faol darsida ko'rsatuv bo'lsa faqat tomosha tokeni.
  async watch(device: AuthenticatedDevice): Promise<ShowAccess> {
    this.#media();
    const [row] = await this.db
      .select({ lesson: lessons })
      .from(lessonDevices)
      .innerJoin(lessons, eq(lessons.id, lessonDevices.lessonId))
      .where(
        and(eq(lessonDevices.deviceId, device.id), isNull(lessonDevices.releasedAt), eq(lessons.status, 'active')),
      );
    const showId = row ? liveShow(row.lesson, this.now()) : null;
    if (!showId) throw new ApiError('conflict', 'Nothing is being shown', 'not_showing');
    return this.#access(device.id, {
      room: showId,
      roomJoin: true,
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
      // Sinfdoshlar bir-birining qurilma id'sini ko'rmaydi.
      hidden: true,
    });
  }

  // Outbox orqali: media server javob bermasa qayta uriniladi.
  async closeRoom(roomName: string): Promise<void> {
    if (this.config.media) await roomService(this.config.media, 'DeleteRoom', { room: roomName }, this.now());
  }

  #access(identity: string, video: Record<string, unknown>): ShowAccess {
    return {
      url: this.config.publicOrigin.replace(/^https:/, 'wss:'),
      token: accessToken(this.#media(), identity, video, this.now()),
    };
  }

  #media(): MediaConfig {
    if (!this.config.media) throw new ApiError('capability_unavailable', 'Screen sharing is not configured');
    return this.config.media;
  }

  async #owned(ctx: RequestContext, lessonId: string): Promise<LessonRow> {
    const actor = this.access.actor(ctx);
    const [lesson] = isUuid(lessonId)
      ? await this.db
          .select()
          .from(lessons)
          .where(and(eq(lessons.id, lessonId), eq(lessons.organizationId, actor.organizationId)))
      : [];
    if (!lesson) return this.access.deny(ctx, 'command.issue', { targetType: 'lesson', targetId: lessonId });
    await this.access.require(
      ctx,
      'command.issue',
      {
        organizationId: lesson.organizationId,
        siteId: lesson.siteId,
        roomId: lesson.roomId,
        ownerUserId: lesson.teacherUserId,
      },
      { targetType: 'lesson', targetId: lesson.id },
    );
    return lesson;
  }

  #audit(tx: Db, ctx: RequestContext, lesson: LessonRow, action: string) {
    return this.audit.write(
      tx,
      {
        organizationId: lesson.organizationId,
        siteId: lesson.siteId,
        actorUserId: this.access.actor(ctx).userId,
        action,
        targetType: 'lesson',
        targetId: lesson.id,
        result: 'succeeded',
      },
      ctx.correlationId,
    );
  }
}
