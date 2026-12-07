import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { commands, commandTargets, lessons, powerActions } from '../../db/schema.ts';

const MINUTE = 60_000;

type LessonRow = typeof lessons.$inferSelect;

// Ogohlantirish yopilgan dars qurilmalariga ham yetadi: hub yopilgan dars uchun faqat `message.show` yetkazadi.
export async function warnRestart(
  tx: Db,
  lesson: LessonRow,
  deviceIds: string[],
  now: number,
  delayMinutes: 1 | 10,
  issuedBy: string,
): Promise<void> {
  const at = new Date(now);
  const [command] = await tx
    .insert(commands)
    .values({
      organizationId: lesson.organizationId,
      siteId: lesson.siteId,
      lessonId: lesson.id,
      issuedBy,
      type: 'message.show',
      payload: { text: `Dars tugadi. Ishingizni saqlang: kompyuter ${delayMinutes} daqiqadan keyin qayta yuklanadi.` },
      issuedAt: at,
      expiresAt: new Date(now + delayMinutes * MINUTE),
    })
    .returning({ id: commands.id });
  if (!command) throw new Error('command insert failed');
  await tx.insert(commandTargets).values(
    deviceIds.map((deviceId) => ({
      commandId: command.id,
      deviceId,
      organizationId: lesson.organizationId,
      status: 'pending',
      updatedAt: at,
    })),
  );
}

// Qayta yuklash — oddiy rejalashtirilgan quvvat amali (ADR 0010): PowerWorker bajaradi, majburiy bosqich ham o'shada.
export async function scheduleRestart(
  tx: Db,
  lesson: LessonRow,
  deviceIds: string[],
  now: number,
  delayMinutes: 1 | 10,
  requestedBy: string,
): Promise<void> {
  if (deviceIds.length === 0) return;
  await tx.insert(powerActions).values({
    organizationId: lesson.organizationId,
    lessonId: lesson.id,
    type: 'reboot',
    scope: { kind: 'devices', deviceIds },
    siteIds: [lesson.siteId],
    status: 'scheduled',
    runAt: new Date(now + delayMinutes * MINUTE),
    requestedBy,
    createdAt: new Date(now),
  });
  await warnRestart(tx, lesson, deviceIds, now, delayMinutes, requestedBy);
}

// Faqat hali boshlanmagan amallar: PowerWorker olib ketgani `scheduled` emas va "bekor" deb belgilanmaydi.
export async function cancelRoomRestarts(tx: Db, roomId: string, now: number): Promise<void> {
  await tx
    .update(powerActions)
    .set({ status: 'cancelled', completedAt: new Date(now) })
    .where(
      and(
        eq(powerActions.status, 'scheduled'),
        inArray(powerActions.lessonId, tx.select({ id: lessons.id }).from(lessons).where(eq(lessons.roomId, roomId))),
      ),
    );
}
