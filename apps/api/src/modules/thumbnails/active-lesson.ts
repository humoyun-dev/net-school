import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { lessonDevices, lessons } from '../../db/schema.ts';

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
