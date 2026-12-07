# Dars tugaganda qayta yuklash — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dars tugaganda o'qituvchi tanlovi bilan (yoki vaqt tugab 10 daqiqada qaror bo'lmasa avtomatik) dars kompyuterlari qayta yuklanadi.

**Architecture:** Yangi qayta yuklash mexanizmi yo'q: `power_actions`ga `runAt`li `reboot` yoziladi (scope `devices`), `lesson_id` ustuni bilan darsga bog'lanadi; mavjud `PowerWorker` bajaradi. Ogohlantirish — dars yopilgandan keyin qo'shiladigan `message.show` buyrug'i; hub yopilgan dars uchun faqat shu turdagi buyruqni yetkazadi. Companion o'zgarmaydi.

**Tech Stack:** NestJS + Drizzle (`apps/api`), zod (`packages/contracts`), React (`apps/web`), vitest.

**Spec:** [docs/superpowers/specs/2026-12-07-lesson-end-restart-design.md](../specs/2026-12-07-lesson-end-restart-design.md)

## Global Constraints

- O'qituvchi tanlagan qayta yuklash: 1 daqiqadan keyin. Vaqt tugaganda: 10 daqiqadan keyin.
- Ogohlantirish matni aynan: `Dars tugadi. Ishingizni saqlang: kompyuter {n} daqiqadan keyin qayta yuklanadi.`
- Shu xonada yangi dars boshlansa rejalashtirilgan qayta yuklash bekor bo'ladi.
- `lesson.restart`: dars egasi yoki shu ko'lam admini; `power.manage` o'zgarmaydi.
- Har yozuvda `organization_id`. Migratsiya `drizzle-kit generate` bilan, qo'lda tahrirlanmaydi.
- Izohlar va hujjat o'zbekcha, commit xabarlari inglizcha conventional.

## Review Focus

- Worker rejalashtirilgan amalni boshlayotgan paytda bekor qilish/yangi dars: ishga tushgan amal "bekor" deb ko'rsatilmasin (`status = 'scheduled'` sharti bilan yangilash).
- `end` takrori (bir xil Idempotency-Key): ikkinchi amal va ikkinchi xabar yaratilmaydi.
- Dars ichida yuborilgan, yetib bormagan xabarlar dars tugagach yetkazilmaydi (faqat yangi ogohlantirish).
- Qurilmasiz dars: amal ham, buyruq ham yaratilmaydi, `end` xato bermaydi.
- Vaqt tugab yopilgan dars (aktyor yo'q): amal va xabar muallifi — dars o'qituvchisi.

---

### Task 1: Hub — dars yopilishida rejalashtirish, ogohlantirish, yangi darsda bekor qilish

**Files:**
- Modify: `apps/api/src/db/schema.ts` (`powerActions.lessonId` nullable + FK `(organization_id, lesson_id)` → `lessons`), generated `apps/api/drizzle/*`
- Create: `apps/api/src/modules/lessons/lesson-restart.ts`
- Modify: `apps/api/src/modules/lessons/lessons.service.ts`, `lessons.controller.ts`, `apps/api/src/modules/commands/device-commands.service.ts`
- Modify: `packages/contracts/src/api/v1/lessons.ts`, `packages/domain/src/access/authorize.ts`
- Test: `apps/api/test/lesson-restart.test.ts`

**Interfaces — Produces:**
- `endLessonRequestSchema = z.strictObject({ restart: z.boolean().optional() })`
- Action `'lesson.restart'` (`TEACHER_OWNER_ACTIONS` va `SITE_ADMIN_ACTIONS`)
- `scheduleRestart(tx, lesson: LessonRow, deviceIds: string[], now: number, delayMinutes: 1 | 10, requestedBy: string): Promise<void>` — `power_actions` (`reboot`, `scheduled`, `runAt = now + delay`, `lessonId`) + `commands`/`command_targets` (`message.show`, `expiresAt = runAt`)
- `cancelRoomRestarts(tx, roomId: string, now: number): Promise<number>`
- `endLesson(tx, lessonId, reason, endedBy, correlationId, restart = false)`; `reason === 'timeout'` → 10 daqiqa, `restart` → 1 daqiqa

- [ ] **Step 1: Failing tests** (`lessons.test.ts` tayyorgarlik uslubida)
  - `end without restart schedules nothing`
  - `end with restart schedules a reboot in 1 minute and warns the devices`: `power_actions` bitta qator `{type:'reboot', status:'scheduled', lessonId, runAt: now+60_000, requestedBy: teacherId}`, scope dars qurilmalari; qurilma `GET /api/v1/device/commands` javobida bitta `message.show`, `payload.text` = Global Constraints matni `{n}=1`
  - `an overdue lesson schedules a reboot in 10 minutes` (maintenance worker; `runAt: now+600_000`, `{n}=10`)
  - `replaying end creates one action and one warning`
  - `a message sent during the lesson is not delivered after it ends`
  - `a lesson without devices ends without a reboot`
  - `starting a lesson in the room cancels the pending reboot` (`status: 'cancelled'`)
- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/lesson-restart.test.ts` → FAIL
- [ ] **Step 3:** Schema + `cd apps/api && pnpm exec drizzle-kit generate`
- [ ] **Step 4:** Implement. `end` `restart=true` bo'lsa `lesson.restart` ham talab qiladi; idempotency input — tana. Yetkazish filtri: `or(eq(lessons.status,'active'), eq(commands.type,'message.show'))`.
- [ ] **Step 5:** Yangi test PASS; `pnpm test` (butun unit) PASS
- [ ] **Step 6:** `git commit -m "feat(api): schedule a reboot of lesson computers when a lesson ends"`

### Task 2: Hub — holat, "hozir" va bekor qilish

**Files:**
- Modify: `apps/api/src/modules/lessons/lessons.controller.ts`, `lessons.service.ts`, `lesson-restart.ts`, `packages/contracts/src/api/v1/lessons.ts`
- Test: `apps/api/test/lesson-restart.test.ts`

**Interfaces — Produces:**
- `roomRestartSchema = z.object({ restart: z.object({ lessonId: z.uuid(), runAt: timestamp, deviceCount: z.int().min(0) }).nullable() })`
- `GET /api/v1/rooms/:roomId/restart` → `roomRestartSchema` (huquq `lesson.read`; faqat `scheduled`)
- `POST /api/v1/lessons/:lessonId/restart` (Idempotency-Key) → `runAt = now+60s`, yangi ogohlantirish `{n}=1`; scheduled amal yo'q → 409 `conflict`
- `DELETE /api/v1/lessons/:lessonId/restart` → 204; scheduled amal yo'q → 409
- Ikkalasi `lesson.restart` huquqi va `audit` (`lesson.restart` / `lesson.restart_cancel`)

- [ ] **Step 1: Failing tests:** owner "now" → `runAt` o'zgaradi; owner cancel → `cancelled`, `GET` → `null`; boshqa o'qituvchi → 403 `scope_denied`; amal boshlangandan keyin (worker tick) POST va DELETE → 409
- [ ] **Step 2:** FAIL ko'rilsin
- [ ] **Step 3:** Implement
- [ ] **Step 4:** PASS
- [ ] **Step 5:** `git commit -m "feat(api): let the teacher run or cancel a pending lesson reboot"`

### Task 3: Panel

**Files:**
- Modify: `apps/web/src/classroom/room-page.tsx`, `apps/web/src/i18n/strings.ts` (uz, ru, en)
- Create: `apps/web/src/classroom/restart-banner.tsx`
- Test: mavjud web room-page testlari uslubida

**Interfaces — Consumes:** Task 1–2 endpointlari.

- [ ] **Step 1: Failing tests:** "End lesson" bosilganda uch tugma: `Tugatish va qayta yuklash` (tana `{restart:true}`), `Faqat tugatish` (`{restart:false}`), bekor; yopilgan darsda kutilayotgan restart bo'lsa banner vaqt va ikki tugmani (`Hozir qayta yuklash` → POST, `Qayta yuklanmasin` → DELETE) ko'rsatadi; restart yo'q bo'lsa banner yo'q
- [ ] **Step 2:** FAIL
- [ ] **Step 3:** Implement (`RestartBanner({ roomId, lessonStatus })`: mount va dars holati o'zgarganda `GET`)
- [ ] **Step 4:** PASS; `pnpm typecheck && pnpm lint && pnpm test`
- [ ] **Step 5:** `git commit -m "feat(web): restart choice when ending a lesson"`
