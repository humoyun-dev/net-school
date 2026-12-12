import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { lessonDevices, lessons } from '../../db/schema.ts';
import type { ThumbnailWatch } from './thumbnail-watch.ts';

// A'zolik: qurilmaning bo'shatilmagan lesson_devices qatori va `active` dars (PresenceService.heartbeat bilan bir xil).
// Miniatura WS'i ham, HTTP POST'i ham shu bitta qoidadan o'tadi.
export async function activeLessonOf(db: Db, deviceId: string): Promise<string | null> {
  const [row] = await db
    .select({ lessonId: lessonDevices.lessonId })
    .from(lessonDevices)
    .innerJoin(lessons, eq(lessons.id, lessonDevices.lessonId))
    .where(and(eq(lessonDevices.deviceId, deviceId), isNull(lessonDevices.releasedAt), eq(lessons.status, 'active')));
  return row?.lessonId ?? null;
}

// Qabul doirasi: dars bo'lsa dars, bo'lmasa kuzatilsa `{ lessonId: null }`, aks holda null (kadr qabul qilinmaydi).
export async function thumbnailScopeOf(
  db: Db,
  watch: ThumbnailWatch,
  deviceId: string,
): Promise<{ lessonId: string | null } | null> {
  const lessonId = await activeLessonOf(db, deviceId);
  if (lessonId) return { lessonId };
  return watch.isWatched(deviceId) ? { lessonId: null } : null;
}
