import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { DeclareRecordingRequest, DeviceRecordings, LessonRecordings } from '@netschool/contracts';
import { and, asc, desc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { Access } from '../../common/access.ts';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import type { RequestContext } from '../../common/request-context.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { devices, lessonDevices, lessonRecordings, lessons, rooms } from '../../db/schema.ts';
import { AuditWriter } from '../audit/audit.writer.ts';
import type { AuthenticatedDevice } from '../devices/device-auth.guard.ts';

// E'lon qilingan, lekin baytlari kelmagan segment.
const PENDING_TTL_MS = 60 * 60_000;

// Ekran yozuvi segmentlari. Media baytlari faqat diskda; DB'da metadata. Audit yozilmaydi (yuklash — heartbeat
// darajasidagi shovqin); faqat admin ko'rishi auditga tushadi (metadata, baytsiz).
// Saqlash muddati ichidagi darslar ko'rsatiladi; bu — xonaga bitta so'rovda qaytadigan darslarning yuqori chegarasi.
const MAX_LESSONS = 200;

// A'zolik: qurilma shu darsda bo'lgan (lesson_devices qatori bor). Dars holati (faol/tugagan) va releasedAt hisobga olinmaydi:
// disk buferidagi yozuv dars tugagach yoki o'quvchi chiqqach ham yuklanadi. Org/sayt dars qatoridan olinadi.
export async function lessonMembershipOf(
  db: Db,
  deviceId: string,
  lessonId: string,
): Promise<{ organizationId: string; siteId: string; lessonId: string } | null> {
  const [row] = await db
    .select({ organizationId: lessons.organizationId, siteId: lessons.siteId, lessonId: lessons.id })
    .from(lessonDevices)
    .innerJoin(lessons, eq(lessons.id, lessonDevices.lessonId))
    .where(and(eq(lessonDevices.deviceId, deviceId), eq(lessonDevices.lessonId, lessonId)));
  return row ?? null;
}

@Injectable()
export class RecordingsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(Access) private readonly access: Access,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  // Takroriy e'lon (ack yo'qolganda) o'sha qatorning id'sini qaytaradi.
  async declare(device: AuthenticatedDevice, input: DeclareRecordingRequest): Promise<{ id: string }> {
    const { maxSegmentBytes } = this.#store();
    if (input.size > maxSegmentBytes) throw new ApiError('validation_failed', 'Segment is too large');
    // Darssiz (doimiy) yozuv: bo'lak qurilmaning o'z tashkiloti va saytiga yoziladi (imzo bilan tasdiqlangan).
    const lesson =
      input.lessonId === undefined
        ? { organizationId: device.organizationId, siteId: device.siteId, lessonId: null }
        : await lessonMembershipOf(this.db, device.id, input.lessonId);
    if (!lesson) throw new ApiError('scope_denied');
    await this.db
      .insert(lessonRecordings)
      .values({
        id: randomUUID(),
        organizationId: lesson.organizationId,
        siteId: lesson.siteId,
        lessonId: lesson.lessonId,
        deviceId: device.id,
        seq: input.seq,
        startedAt: new Date(input.startedAt),
        durationMs: input.durationMs,
        size: input.size,
        sha256: input.sha256,
        status: 'pending',
        createdAt: new Date(this.now()),
      })
      .onConflictDoNothing();
    const [row] = await this.db
      .select({ id: lessonRecordings.id })
      .from(lessonRecordings)
      .where(
        and(
          lesson.lessonId === null ? isNull(lessonRecordings.lessonId) : eq(lessonRecordings.lessonId, lesson.lessonId),
          eq(lessonRecordings.deviceId, device.id),
          eq(lessonRecordings.seq, input.seq),
        ),
      );
    if (!row) throw new Error('recording insert failed');
    return { id: row.id };
  }

  async receive(device: AuthenticatedDevice, id: string, length: number, body: Readable): Promise<void> {
    const { dir, quotaBytes } = this.#store();
    const [row] = isUuid(id)
      ? await this.db
          .select()
          .from(lessonRecordings)
          .where(and(eq(lessonRecordings.id, id), eq(lessonRecordings.deviceId, device.id)))
      : [];
    if (!row) throw new ApiError('scope_denied');
    if (row.status === 'ready') return;
    // Uzunlik oldindan aniq bo'lishi shart (chunked rad etiladi).
    if (length !== row.size) throw new ApiError('validation_failed', 'Size does not match the declaration');
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `.upload-${randomUUID()}`);
    try {
      const got = await receiveFile(body, temp, row.size);
      if (got.tooLarge || got.size !== row.size || got.sha256 !== row.sha256) {
        throw new ApiError('validation_failed', 'Content does not match the declaration');
      }
      // Disk yozish paytida cheklanadi: sig'im bo'lmasa eng eski `ready` yozuvlar o'chadi, yangisi (joriy dars) saqlanadi.
      // shortcut: parallel qabul qilishda kvotadan yo'ldagi bo'laklar qadar oshishi mumkin (purge kabi); bitta bo'lak
      // kvotadan katta bo'lsa (amalda maxSegmentBytes buni to'sadi) qolgan hammasi o'chib, u qabul qilinadi.
      await this.#evictOldest(Math.max(0, quotaBytes - row.size));
      // rename oxirgi: u xato bersa status ham qaytadi (qator `ready`, fayl yo'q bo'lib qolmaydi).
      await this.db.transaction(async (tx) => {
        const [done] = await tx
          .update(lessonRecordings)
          .set({ status: 'ready' })
          .where(and(eq(lessonRecordings.id, row.id), eq(lessonRecordings.status, 'pending')))
          .returning({ id: lessonRecordings.id });
        // Qator purge tomonidan o'chirilgan: 204 qaytarsak mijoz segmentni tashlab yuboradi; qayta e'lon + yuklash kerak.
        if (!done) throw new ApiError('upstream_unavailable', 'Recording declaration expired, retry');
        await rename(temp, join(dir, row.id));
      });
    } finally {
      await rm(temp, { force: true });
    }
  }

  // Xonaning oxirgi darslari yozuvlari: kompyuter bo'yicha, seq tartibida (seq bo'shlig'i — uzilgan oraliq). Faqat admin.
  async ofRoom(ctx: RequestContext, roomId: string): Promise<LessonRecordings[]> {
    const actor = this.access.actor(ctx);
    const on = { targetType: 'room', targetId: roomId };
    const [room] = isUuid(roomId)
      ? await this.db
          .select({ siteId: rooms.siteId })
          .from(rooms)
          .where(and(eq(rooms.id, roomId), eq(rooms.organizationId, actor.organizationId)))
      : [];
    if (!room) return this.access.deny(ctx, 'recording.view', on);
    await this.access.require(ctx, 'recording.view', { organizationId: actor.organizationId, siteId: room.siteId }, on);
    // Yozuv o'chirilgan (RECORDINGS_DIR yo'q): eski qatorlar ko'rsatilmaydi (standart — o'chiq).
    if (!this.config.recordings) return [];
    const since = new Date(this.now() - this.config.recordings.retentionDays * 86_400_000);
    const recent = await this.db
      .select()
      .from(lessons)
      .where(
        and(
          eq(lessons.roomId, roomId),
          eq(lessons.organizationId, actor.organizationId),
          gte(lessons.startedAt, since),
        ),
      )
      .orderBy(desc(lessons.startedAt))
      .limit(MAX_LESSONS);
    if (recent.length === 0) return [];
    const rows = await this.db
      .select({ rec: lessonRecordings, hostname: devices.hostname })
      .from(lessonRecordings)
      .leftJoin(devices, eq(devices.id, lessonRecordings.deviceId))
      .where(
        and(
          inArray(
            lessonRecordings.lessonId,
            recent.map((l) => l.id),
          ),
          eq(lessonRecordings.status, 'ready'),
        ),
      )
      .orderBy(asc(lessonRecordings.seq));
    const out: LessonRecordings[] = [];
    for (const l of recent) {
      const devs = new Map<string, LessonRecordings['devices'][number]>();
      for (const { rec, hostname } of rows) {
        if (rec.lessonId !== l.id) continue;
        const d = devs.get(rec.deviceId) ?? { deviceId: rec.deviceId, hostname, segments: [] };
        devs.set(rec.deviceId, d);
        d.segments.push({
          id: rec.id,
          seq: rec.seq,
          startedAt: rec.startedAt.toISOString(),
          durationMs: rec.durationMs,
          size: rec.size,
        });
      }
      if (devs.size === 0) continue;
      out.push({
        lessonId: l.id,
        title: l.title,
        startedAt: l.startedAt.toISOString(),
        endedAt: l.endedAt?.toISOString() ?? null,
        devices: [...devs.values()].sort((a, b) => (a.hostname ?? a.deviceId).localeCompare(b.hostname ?? b.deviceId)),
      });
    }
    return out;
  }

  // Bitta kompyuterning [from, to) oralig'idagi tayyor bo'laklari (darsdagi va darssiz), vaqt tartibida. Faqat admin.
  async ofDevice(ctx: RequestContext, deviceId: string, from: Date, to: Date): Promise<DeviceRecordings> {
    const actor = this.access.actor(ctx);
    const on = { targetType: 'device', targetId: deviceId };
    const [device] = isUuid(deviceId)
      ? await this.db
          .select({ siteId: devices.siteId, hostname: devices.hostname })
          .from(devices)
          .where(and(eq(devices.id, deviceId), eq(devices.organizationId, actor.organizationId)))
      : [];
    if (!device) return this.access.deny(ctx, 'recording.view', on);
    await this.access.require(
      ctx,
      'recording.view',
      { organizationId: actor.organizationId, siteId: device.siteId },
      on,
    );
    const out: DeviceRecordings = { deviceId, hostname: device.hostname, segments: [] };
    if (!this.config.recordings) return out;
    const rows = await this.db
      .select()
      .from(lessonRecordings)
      .where(
        and(
          eq(lessonRecordings.deviceId, deviceId),
          eq(lessonRecordings.organizationId, actor.organizationId),
          eq(lessonRecordings.status, 'ready'),
          gte(lessonRecordings.startedAt, from),
          lt(lessonRecordings.startedAt, to),
        ),
      )
      .orderBy(asc(lessonRecordings.startedAt), asc(lessonRecordings.seq));
    for (const r of rows) {
      out.segments.push({
        id: r.id,
        seq: r.seq,
        startedAt: r.startedAt.toISOString(),
        durationMs: r.durationMs,
        size: r.size,
        lessonId: r.lessonId,
      });
    }
    return out;
  }

  // Admin ko'rishi/yuklab olishi: audit (metadata, baytsiz) va oqim.
  async view(ctx: RequestContext, id: string) {
    const actor = this.access.actor(ctx);
    const on = { targetType: 'recording', targetId: id };
    const [found] = isUuid(id)
      ? await this.db
          .select({ rec: lessonRecordings, hostname: devices.hostname, title: lessons.title })
          .from(lessonRecordings)
          .leftJoin(devices, eq(devices.id, lessonRecordings.deviceId))
          // Darssiz bo'lak ham ko'riladi.
          .leftJoin(lessons, eq(lessons.id, lessonRecordings.lessonId))
          .where(
            and(
              eq(lessonRecordings.id, id),
              eq(lessonRecordings.organizationId, actor.organizationId),
              eq(lessonRecordings.status, 'ready'),
            ),
          )
      : [];
    if (!found) return this.access.deny(ctx, 'recording.view', on);
    const { rec } = found;
    await this.access.require(ctx, 'recording.view', { organizationId: rec.organizationId, siteId: rec.siteId }, on);
    // Audit faqat haqiqiy oqim berilsa yoziladi; fayl yo'q bo'lsa yo'l oshkor qilinmaydi.
    const path = join(this.#store().dir, rec.id);
    await stat(path).catch(() => {
      throw new ApiError('not_found');
    });
    await this.audit.write(
      this.db,
      {
        organizationId: rec.organizationId,
        siteId: rec.siteId,
        actorUserId: actor.userId,
        action: 'recording.view',
        targetType: 'recording',
        targetId: rec.id,
        result: 'succeeded',
        details: { recordingId: rec.id, lessonId: rec.lessonId, deviceId: rec.deviceId, seq: rec.seq },
      },
      ctx.correlationId,
    );
    return {
      name: `${[found.hostname ?? rec.deviceId, found.title ?? rec.lessonId, rec.seq].filter((p) => p !== null).join('-')}.webm`,
      size: rec.size,
      stream: createReadStream(path),
    };
  }

  // Saqlash muddati o'tganlar, baytlari kelmagan e'lonlar, so'ng kvotadan oshgan eng eski segmentlar.
  async purge(now: number): Promise<number> {
    if (!this.config.recordings) return 0;
    const { dir, retentionDays, quotaBytes } = this.config.recordings;
    const expired = await this.db
      .delete(lessonRecordings)
      .where(
        or(
          lt(lessonRecordings.createdAt, new Date(now - retentionDays * 86_400_000)),
          and(eq(lessonRecordings.status, 'pending'), lt(lessonRecordings.createdAt, new Date(now - PENDING_TTL_MS))),
        ),
      )
      .returning({ id: lessonRecordings.id });
    const over = await this.#evictOldest(quotaBytes);
    const removed = [...expired.map((r) => r.id), ...over];
    // Bitta fayl xatosi qolganlarini yetim qoldirmasin.
    for (const id of expired.map((r) => r.id)) await rm(join(dir, id), { force: true }).catch(() => undefined);
    return removed.length;
  }

  // `ready` jami hajm `limit`dan oshmaguncha eng eski (createdAt, id) yozuvlarni qator va fayl bilan o'chiradi.
  async #evictOldest(limit: number): Promise<string[]> {
    const { dir } = this.#store();
    const ready = await this.db
      .select({ id: lessonRecordings.id, size: lessonRecordings.size })
      .from(lessonRecordings)
      .where(eq(lessonRecordings.status, 'ready'))
      .orderBy(asc(lessonRecordings.createdAt), asc(lessonRecordings.id));
    let total = ready.reduce((sum, r) => sum + r.size, 0);
    const over: string[] = [];
    for (const r of ready) {
      if (total <= limit) break;
      over.push(r.id);
      total -= r.size;
    }
    for (const id of over) await this.db.delete(lessonRecordings).where(eq(lessonRecordings.id, id));
    for (const id of over) await rm(join(dir, id), { force: true }).catch(() => undefined);
    return over;
  }

  #store() {
    if (!this.config.recordings) throw new ApiError('capability_unavailable', 'Recording storage is not configured');
    return this.config.recordings;
  }
}
