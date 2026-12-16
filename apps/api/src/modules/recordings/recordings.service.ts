import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import type { DeclareRecordingRequest } from '@netschool/contracts';
import { and, asc, eq, isNull, lt, or } from 'drizzle-orm';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { isUuid } from '../../common/db-errors.ts';
import { ApiError } from '../../common/errors.ts';
import { receiveFile } from '../../common/receive-file.ts';
import { API_CONFIG, type ApiConfig } from '../../config/config.ts';
import { DB, type Db } from '../../db/client.ts';
import { lessonDevices, lessonRecordings, lessons } from '../../db/schema.ts';
import type { AuthenticatedDevice } from '../devices/device-auth.guard.ts';

// E'lon qilingan, lekin baytlari kelmagan segment.
const PENDING_TTL_MS = 60 * 60_000;

// Ekran yozuvi segmentlari. Media baytlari faqat diskda; DB'da metadata. Audit yozilmaydi (yuklash — heartbeat
// darajasidagi shovqin); faqat admin ko'rishi auditga tushadi.
@Injectable()
export class RecordingsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  // Takroriy e'lon (ack yo'qolganda) o'sha qatorning id'sini qaytaradi.
  async declare(device: AuthenticatedDevice, input: DeclareRecordingRequest): Promise<{ id: string }> {
    const { maxSegmentBytes } = this.#store();
    if (input.size > maxSegmentBytes) throw new ApiError('validation_failed', 'Segment is too large');
    const [active] = await this.db
      .select({ lesson: lessons })
      .from(lessonDevices)
      .innerJoin(lessons, eq(lessons.id, lessonDevices.lessonId))
      .where(
        and(eq(lessonDevices.deviceId, device.id), isNull(lessonDevices.releasedAt), eq(lessons.status, 'active')),
      );
    if (!active) throw new ApiError('scope_denied');
    const { lesson } = active;
    await this.db
      .insert(lessonRecordings)
      .values({
        id: randomUUID(),
        organizationId: lesson.organizationId,
        siteId: lesson.siteId,
        lessonId: lesson.id,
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
          eq(lessonRecordings.lessonId, lesson.id),
          eq(lessonRecordings.deviceId, device.id),
          eq(lessonRecordings.seq, input.seq),
        ),
      );
    if (!row) throw new Error('recording insert failed');
    return { id: row.id };
  }

  async receive(device: AuthenticatedDevice, id: string, length: number, body: Readable): Promise<void> {
    const { dir } = this.#store();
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
      // rename oxirgi: u xato bersa status ham qaytadi (qator `ready`, fayl yo'q bo'lib qolmaydi).
      await this.db.transaction(async (tx) => {
        const [done] = await tx
          .update(lessonRecordings)
          .set({ status: 'ready' })
          .where(and(eq(lessonRecordings.id, row.id), eq(lessonRecordings.status, 'pending')))
          .returning({ id: lessonRecordings.id });
        if (done) await rename(temp, join(dir, row.id));
      });
    } finally {
      await rm(temp, { force: true });
    }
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
    const ready = await this.db
      .select({ id: lessonRecordings.id, size: lessonRecordings.size })
      .from(lessonRecordings)
      .where(eq(lessonRecordings.status, 'ready'))
      .orderBy(asc(lessonRecordings.createdAt), asc(lessonRecordings.id));
    let total = ready.reduce((sum, r) => sum + r.size, 0);
    const over: string[] = [];
    for (const r of ready) {
      if (total <= quotaBytes) break;
      over.push(r.id);
      total -= r.size;
    }
    for (const id of over) await this.db.delete(lessonRecordings).where(eq(lessonRecordings.id, id));
    const removed = [...expired.map((r) => r.id), ...over];
    // Bitta fayl xatosi qolganlarini yetim qoldirmasin.
    for (const id of removed) await rm(join(dir, id), { force: true }).catch(() => undefined);
    return removed.length;
  }

  #store() {
    if (!this.config.recordings) throw new ApiError('capability_unavailable', 'Recording storage is not configured');
    return this.config.recordings;
  }
}
