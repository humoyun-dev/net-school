import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { DeclareFileRequest, LessonFile } from '@netschool/contracts';
import { authorize } from '@netschool/domain';
import { and, asc, desc, eq, isNull, lt, or, sql, sum } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { devices, lessonDevices, lessonFiles, lessons, organizations } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import { CommandsService } from '../commands/commands.service.ts';
import type { AuthenticatedDevice } from '../devices/device-auth.guard.ts';
import { Outbox } from '../events/event-log.ts';

// Fayl yetib borishi uchun buyruq muddati.
const DELIVER_TTL_SECONDS = 600;
// E'lon qilingan, lekin baytlari kelmagan yozuv.
const PENDING_TTL_MS = 60 * 60_000;
const MAX_FILES_PER_LESSON = 500;

type FileRow = typeof lessonFiles.$inferSelect;
type LessonRow = typeof lessons.$inferSelect;

const view = (f: FileRow, hostname: string | null): LessonFile => ({
  id: f.id,
  lessonId: f.lessonId,
  kind: f.kind as LessonFile['kind'],
  name: f.name,
  size: f.size,
  createdAt: f.createdAt.toISOString(),
  hostname,
});

@Injectable()
export class LessonFilesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(CommandsService) private readonly commands: CommandsService,
    @Inject(Outbox) private readonly outbox: Outbox,
  ) {}

  async share(ctx: RequestContext, lessonId: string, name: string, body: Readable): Promise<LessonFile> {
    const lesson = await this.#owned(ctx, lessonId);
    if (lesson.status !== 'active') throw new ApiError('conflict', 'Lesson has ended', 'lesson_ended');
    const { dir, maxBytes } = this.#store();
    const id = randomUUID();
    const temp = join(dir, `.upload-${id}`);
    await mkdir(dir, { recursive: true });
    try {
      const { size, sha256, tooLarge } = await receiveFile(body, temp, maxBytes);
      if (tooLarge || size === 0) throw new ApiError('validation_failed', 'File is empty or too large');
      const row = await this.db.transaction(async (tx) => {
        const created = await this.#insert(tx, lesson, { id, kind: 'material', name, size, sha256, status: 'ready' });
        const [live] = await tx
          .select({ status: lessons.status })
          .from(lessons)
          .where(eq(lessons.id, lesson.id))
          .for('share');
        if (live?.status !== 'active') throw new ApiError('conflict', 'Lesson has ended', 'lesson_ended');
        await this.commands.dispatch(
          tx,
          lesson,
          'file.deliver',
          { fileId: id, name, size, sha256 },
          this.access.actor(ctx).userId,
          DELIVER_TTL_SECONDS,
        );
        await this.audit.write(
          tx,
          {
            organizationId: lesson.organizationId,
            siteId: lesson.siteId,
            actorUserId: this.access.actor(ctx).userId,
            action: 'lesson.file_share',
            targetType: 'lesson',
            targetId: lesson.id,
            result: 'succeeded',
            details: { fileId: id, name, size },
          },
          ctx.correlationId,
        );
        await rename(temp, join(dir, id));
        return created;
      });
      this.outbox.kick();
      return view(row, null);
    } finally {
      await rm(temp, { force: true });
    }
  }

  // Xonaning shu aktyor ko'ra oladigan oxirgi darsi fayllari (dars tugagach ham).
  async ofRoom(ctx: RequestContext, roomId: string): Promise<{ lessonId: string | null; files: LessonFile[] }> {
    const actor = this.access.actor(ctx);
    const recent = isUuid(roomId)
      ? await this.db
          .select()
          .from(lessons)
          .where(and(eq(lessons.roomId, roomId), eq(lessons.organizationId, actor.organizationId)))
          .orderBy(desc(lessons.startedAt))
          .limit(20)
      : [];
    const lesson = recent.find((l) => this.#allowed(ctx, l));
    if (!lesson) return { lessonId: null, files: [] };
    const rows = await this.db
      .select({ file: lessonFiles, hostname: devices.hostname })
      .from(lessonFiles)
      .leftJoin(devices, eq(devices.id, lessonFiles.deviceId))
      .where(and(eq(lessonFiles.lessonId, lesson.id), eq(lessonFiles.status, 'ready')))
      .orderBy(asc(lessonFiles.createdAt), asc(lessonFiles.id));
    return { lessonId: lesson.id, files: rows.map((r) => view(r.file, r.hostname)) };
  }

  async download(ctx: RequestContext, fileId: string) {
    const actor = this.access.actor(ctx);
    const [file] = isUuid(fileId)
      ? await this.db
          .select()
          .from(lessonFiles)
          .where(
            and(
              eq(lessonFiles.id, fileId),
              eq(lessonFiles.organizationId, actor.organizationId),
              eq(lessonFiles.status, 'ready'),
            ),
          )
      : [];
    if (!file) return this.access.deny(ctx, 'command.issue', { targetType: 'lesson_file', targetId: fileId });
    await this.#owned(ctx, file.lessonId);
    return this.#open(file);
  }

  // Qurilma: faqat o'zi qatnashayotgan faol darsning materiali.
  async deviceDownload(device: AuthenticatedDevice, fileId: string) {
    const lessonId = await this.#activeLesson(device.id);
    const [file] =
      lessonId && isUuid(fileId)
        ? await this.db
            .select()
            .from(lessonFiles)
            .where(
              and(eq(lessonFiles.id, fileId), eq(lessonFiles.lessonId, lessonId), eq(lessonFiles.kind, 'material')),
            )
        : [];
    if (!file) throw new ApiError('scope_denied');
    return this.#open(file);
  }

  async declare(device: AuthenticatedDevice, input: DeclareFileRequest): Promise<{ id: string }> {
    const { maxBytes } = this.#store();
    if (input.size > maxBytes) throw new ApiError('validation_failed', 'File is too large');
    const lessonId = await this.#activeLesson(device.id);
    if (!lessonId) throw new ApiError('scope_denied');
    const [lesson] = await this.db.select().from(lessons).where(eq(lessons.id, lessonId));
    if (!lesson) throw new ApiError('scope_denied');
    const row = await this.db.transaction((tx) =>
      this.#insert(tx, lesson, {
        id: randomUUID(),
        kind: 'submission',
        deviceId: device.id,
        status: 'pending',
        ...input,
      }),
    );
    return { id: row.id };
  }

  async receive(device: AuthenticatedDevice, fileId: string, length: number, body: Readable): Promise<void> {
    const { dir } = this.#store();
    const [file] = isUuid(fileId)
      ? await this.db
          .select()
          .from(lessonFiles)
          .where(
            and(eq(lessonFiles.id, fileId), eq(lessonFiles.deviceId, device.id), eq(lessonFiles.status, 'pending')),
          )
      : [];
    if (!file) throw new ApiError('scope_denied');
    // Uzunlik oldindan aniq bo'lishi shart (chunked rad etiladi).
    if (length !== file.size) throw new ApiError('validation_failed', 'Size does not match the declaration');
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `.upload-${randomUUID()}`);
    try {
      const got = await receiveFile(body, temp, file.size);
      if (got.tooLarge || got.size !== file.size || got.sha256 !== file.sha256) {
        throw new ApiError('validation_failed', 'Content does not match the declaration');
      }
      await this.db.transaction(async (tx) => {
        const [done] = await tx
          .update(lessonFiles)
          .set({ status: 'ready' })
          .where(and(eq(lessonFiles.id, file.id), eq(lessonFiles.status, 'pending')))
          .returning();
        if (!done) return;
        await this.audit.write(
          tx,
          {
            organizationId: file.organizationId,
            siteId: file.siteId,
            actorUserId: null,
            action: 'lesson.file_submit',
            targetType: 'lesson',
            targetId: file.lessonId,
            result: 'succeeded',
            details: { fileId: file.id, deviceId: device.id, name: file.name, size: file.size },
          },
          `device-${randomUUID()}`,
        );
        await rename(temp, join(dir, file.id));
      });
    } finally {
      await rm(temp, { force: true });
    }
  }

  // Muddati o'tgan fayllar va baytlari kelmagan e'lonlar.
  async purge(now: number): Promise<number> {
    if (!this.config.files) return 0;
    const { dir, retentionDays } = this.config.files;
    const removed = await this.db
      .delete(lessonFiles)
      .where(
        or(
          lt(lessonFiles.createdAt, new Date(now - retentionDays * 86_400_000)),
          and(eq(lessonFiles.status, 'pending'), lt(lessonFiles.createdAt, new Date(now - PENDING_TTL_MS))),
        ),
      )
      .returning({ id: lessonFiles.id });
    for (const { id } of removed) await rm(join(dir, id), { force: true });
    return removed.length;
  }

  // Kvota tashkilot qatori qulflangan holda tekshiriladi: parallel yuklashlar uni oshirib yubormaydi.
  async #insert(
    tx: Db,
    lesson: LessonRow,
    values: Pick<FileRow, 'id' | 'kind' | 'name' | 'size' | 'sha256' | 'status'> & { deviceId?: string },
  ): Promise<FileRow> {
    const { quotaBytes } = this.#store();
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, lesson.organizationId))
      .for('update');
    const [used] = await tx
      .select({
        bytes: sum(lessonFiles.size),
        count: sql<number>`count(*) filter (where ${lessonFiles.lessonId} = ${lesson.id})::int`,
      })
      .from(lessonFiles)
      .where(eq(lessonFiles.organizationId, lesson.organizationId));
    if (Number(used?.bytes ?? 0) + values.size > quotaBytes || (used?.count ?? 0) >= MAX_FILES_PER_LESSON) {
      throw new ApiError('conflict', 'File storage quota exceeded', 'quota_exceeded');
    }
    const [row] = await tx
      .insert(lessonFiles)
      .values({
        ...values,
        organizationId: lesson.organizationId,
        siteId: lesson.siteId,
        lessonId: lesson.id,
        createdAt: new Date(this.now()),
      })
      .returning();
    if (!row) throw new Error('lesson file insert failed');
    return row;
  }

  async #activeLesson(deviceId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: lessonDevices.lessonId })
      .from(lessonDevices)
      .innerJoin(lessons, eq(lessons.id, lessonDevices.lessonId))
      .where(and(eq(lessonDevices.deviceId, deviceId), isNull(lessonDevices.releasedAt), eq(lessons.status, 'active')));
    return row?.id ?? null;
  }

  // Dars egasi yoki shu bino admini (buyruq yuborish bilan bir xil doira).
  #allowed(ctx: RequestContext, lesson: LessonRow): boolean {
    return authorize(this.access.actor(ctx), 'command.issue', this.#target(lesson)).allowed;
  }

  #target(lesson: LessonRow) {
    return {
      organizationId: lesson.organizationId,
      siteId: lesson.siteId,
      roomId: lesson.roomId,
      ownerUserId: lesson.teacherUserId,
    };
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
    await this.access.require(ctx, 'command.issue', this.#target(lesson), {
      targetType: 'lesson',
      targetId: lesson.id,
    });
    return lesson;
  }

  #store() {
    if (!this.config.files) throw new ApiError('capability_unavailable', 'File storage is not configured');
    return this.config.files;
  }

  #open(file: FileRow) {
    return { name: file.name, size: file.size, stream: createReadStream(join(this.#store().dir, file.id)) };
  }
}
