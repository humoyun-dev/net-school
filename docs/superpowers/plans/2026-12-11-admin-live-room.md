# Admin uchun doimiy jonli xona — bajarish rejasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** school_admin xona sahifasida darssiz ham jonli miniaturalarni ko'radi va istalgan xona kompyuteriga view/control sessiya ochadi.

**Architecture:** Miniatura va remote sessiya "faol dars YOKI admin" qoidasiga o'tadi: admin xona WS oqimi qurilmalarni "kuzatilmoqda" qiladi (jarayon xotirasi), heartbeat darssiz qurilmaga yuqori darajadagi `thumbnails` yo'riqnomasini beradi; `POST /devices/{id}/remote-sessions` `lesson_id = null` sessiya ochadi. Teacher yo'llari o'zgarmaydi.

**Tech Stack:** NestJS + drizzle (PostgreSQL/PGlite), ws, zod contracts, React (apps/web), Electron core (apps/companion), vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-admin-live-room-design.md`

## Global Constraints

- Kadrlar DB, outbox, audit yoki logga yozilmaydi.
- TLS tekshiruvi o'chirilmaydi; WS Origin aynan `config.publicOrigin`.
- Teacher, it_support, student huquqlari o'zgarmaydi; darssiz yo'llar `authorize` bilan ownerUserId'siz target'da tekshiriladi (amalda faqat school_admin).
- Begona/noma'lum ID — mavjud naqshdagi audit qilingan 403 (`access.deny`).
- Migratsiya faqat `cd apps/api && pnpm exec drizzle-kit generate` bilan; SQL qo'lda tahrirlanmaydi.
- Izohlar o'zbekcha; commit'lar inglizcha conventional, oxirida `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `AGENTS.md` hech qachon stage qilinmaydi; fayllar nomi bilan qo'shiladi.
- Har task oxirida: `pnpm typecheck && pnpm lint` va task testlari yashil.

## Review Focus

- Teacher xona oqimiga yoki darssiz qurilma sessiyasiga kira olmasligi (403) — Task 1, Task 2 testlari.
- Dars boshlanganda kuzatuvdagi qurilma soketi dars doirasiga o'tishi; teacher dars oqimi darsdan tashqari kadrni olmasligi — Task 2.
- Oxirgi admin oqimi yopilgach heartbeat yo'riqnomani bermasligi (Companion to'xtaydi) — Task 2.
- Dars tugashi admin qurilma sessiyasini yopmasligi; qurilma retire/unbind uni yopishi — Task 1.
- Eski Companion/eski hub bilan moslik: `thumbnails` optional, `lessonId` nullable — Task 1, Task 2 contract testlari.

---

### Task 1: Darssiz remote sessiya (admin)

**Files:**
- Modify: `packages/contracts/src/api/v1/remote-sessions.ts` (`remoteSessionSchema.lessonId` → `z.uuid().nullable()`; yangi `openDeviceRemoteSessionRequestSchema = z.strictObject({ mode: remoteModeSchema })` — mavjud mode sxemasidan foydalaning)
- Modify: `apps/api/src/db/schema.ts` (`remoteSessions.lessonId` nullable) + drizzle generate migratsiyasi
- Modify: `apps/api/src/modules/remote-sessions/remote-sessions.service.ts`, `remote-sessions.controller.ts`
- Modify: `packages/remote-viewer/src/session-controller.ts` (`openSession(lessonId: string | null, …)`, `open(lessonId: string | null, …)`)
- Test: `apps/api/test/remote-sessions-device.test.ts` (yangi), `packages/contracts/test/remote-sessions.test.ts`

**Interfaces:**
- Produces: `POST /api/v1/devices/:deviceId/remote-sessions` (body `{ mode }`, `Idempotency-Key` majburiy) → `RemoteSession` (201, `lessonId: null`). `RemoteSessionsService.openForDevice(ctx, deviceId, input, key)`.
- Produces: `RemoteSession.lessonId: string | null`; `ViewerApi.openSession(lessonId: string | null, deviceId, mode, key)`.

- [ ] **Step 1: Failing testlar** (`remote-sessions-device.test.ts`, mavjud `remote-sessions.test.ts` seeder/fake'laridan foydalaning):
  - `an admin opens a control session on a room device without a lesson` → 201, `lessonId === null`, `lease` bor, audit `remote_session.open`.
  - `a teacher cannot open a device session even in their own lesson room` → 403 `scope_denied` (teacher'ning shu xonada faol darsi bo'lsa ham).
  - `it_support cannot open a device session` → 403.
  - `a device outside any room is refused` → 409 `conflict`.
  - `an unknown or foreign device gets the same audited 403`.
  - `ending a lesson does not close an admin device session` (qurilma darsga a'zo bo'lsa ham) — sessiya `active` qoladi.
  - `renew, ticket and close work for a session without a lesson` (egasi admin).
  - `control is busy while a teacher controls the device in a lesson` → 409 `control_busy`.
  - `unbinding a device closes its admin session as device_left`.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/remote-sessions-device.test.ts` — FAIL (route yo'q).
- [ ] **Step 3:** Schema `lessonId` nullable; `cd apps/api && pnpm exec drizzle-kit generate`; contracts o'zgarishi.
- [ ] **Step 4:** Service: `openForDevice` — qurilmani tashkilot doirasida topish (retire emas), `access.require(ctx, remoteAction(mode), { organizationId, siteId, roomId })` (ownerUserId'siz), xona yo'q → 409; qolgan darvozalar (`#reachableDevice`, capability, `#stillBound`, lease, `#activation`, idempotency scope `POST /devices/{id}/remote-sessions`) `open` bilan umumiy yordamchiga ajratiladi — takrorlanmasin. `#find`: `leftJoin(lessons)`, `teacherUserId` null bo'lsa target'da `ownerUserId` yo'q. Dars a'zoligi qayta tekshiruvi faqat dars sessiyasida. `toRemoteSession` null'ni o'tkazadi. Controller: yangi route.
- [ ] **Step 5:** `remote-viewer` turi `string | null`; uning testlari yashil.
- [ ] **Step 6:** Task testlari + `apps/api/test/remote-sessions*.test.ts` + `pnpm --filter @netschool/contracts test` (yoki unit project) yashil; `pnpm typecheck && pnpm lint`.
- [ ] **Step 7:** Commit `feat(api): let admins open remote sessions without a lesson`.

### Task 2: Admin xona miniaturalari (API + Companion)

**Files:**
- Create: `apps/api/src/modules/thumbnails/thumbnail-watch.ts` — `ThumbnailWatch` (injectable): `watch(deviceIds: Iterable<string>): () => void` (hisoblagich bilan, qaytgan funksiya bir marta ishlaydi), `isWatched(deviceId): boolean`.
- Modify: `thumbnail-store.ts` (`lessonId: string | null`; `latest(deviceId, scope: { lessonId: string } | 'any')`), `active-lesson.ts` (yangi `thumbnailScopeOf(db, watch, deviceId): Promise<{ lessonId: string | null } | null>` — dars bo'lsa dars, bo'lmasa kuzatilsa `{ lessonId: null }`, aks holda null), `thumbnail-ingest.ts`, `device-thumbnail.controller.ts`, `thumbnail-stream.ts` (xona yo'li), `thumbnails.module.ts` (export `ThumbnailWatch`)
- Modify: `apps/api/src/modules/devices/presence.service.ts` (+ `devices.module.ts` import), `packages/contracts/src/api/v1/devices.ts` (`heartbeatResponseSchema.thumbnails: thumbnailDirectiveSchema.optional()` — `heartbeatLessonSchema` ichidagi sxemani qayta ishlating)
- Modify: `apps/companion/src/core/agent.ts` (`hb.lesson?.thumbnails ?? hb.thumbnails ?? null`)
- Test: `apps/api/test/thumbnail-stream.test.ts`, `thumbnails.test.ts`, `device-presence.test.ts`, `device-thumbnail-post.test.ts`, `apps/companion/test/agent.test.ts`

**Interfaces:**
- Consumes: Task 1 yo'q (mustaqil).
- Produces: WS `GET /api/v1/rooms/:roomId/thumbnails/stream` — binary xabar formati dars oqimi bilan bir xil (`pushFrame`: 16 bayt UUID + JPEG). Heartbeat: `thumbnails?: { intervalMs, maxWidth }` (faqat darssiz va kuzatilgan qurilmaga).

- [ ] **Step 1: Failing testlar:**
  - `an admin room stream receives frames from room devices without a lesson`.
  - `a teacher cannot open the room stream` → upgrade 403; `it_support` ham 403; begona Origin 403; sessiyasiz 401.
  - `heartbeat asks a watched device for thumbnails and stops after the last viewer leaves` (`thumbnails` bor → oqim yopilgach yo'q; darsdagi qurilmada `thumbnails` yo'q, `lesson.thumbnails` bor).
  - `device ingest is refused when neither in a lesson nor watched` (WS 409, HTTP POST 409) va `accepted while watched`.
  - `a lesson stream never gets a frame captured outside the lesson` (kuzatuvda olingan kadr dars boshlangach teacher oqimiga bermaydi).
  - `a watched ingest socket closes 4409 when a lesson starts on the device` (va dars tugaganda, kuzatuv tugaganda).
  - `the room stream drops when the admin loses access` (recheck: rol olinadi → 4401).
  - Companion: `starts thumbnails on a top-level directive without a lesson`.
- [ ] **Step 2:** Testlar FAIL.
- [ ] **Step 3:** `ThumbnailWatch` + store scope + `thumbnailScopeOf`; ingest (accept va 5 s recheck: scope `lessonId` o'zgarsa yoki null bo'lsa `4409`), HTTP POST xuddi shu qoida.
- [ ] **Step 4:** `ThumbnailStream`: ikkinchi route `^/api/v1/rooms/([^/]+)/thumbnails/stream$`. Xona tashkilotda topiladi (`rooms` + `siteId`), `access.require(ctx, 'remote.view', { organizationId, siteId, roomId })`; a'zolar — `devices.roomId = roomId AND retiredAt IS NULL`; viewer `watch(members)` qiladi, a'zolar yangilanganda va yopilganda release; kadr `latest(deviceId, 'any')`. Recheck: sessiya, ruxsat (`authorize` ownerUserId'siz), xona mavjud. Dars viewer'i `latest(deviceId, { lessonId })`.
- [ ] **Step 5:** Presence heartbeat: darssiz va `watch.isWatched(device.id)` bo'lsa `thumbnails: { intervalMs: THUMBNAIL_INTERVAL_MS, maxWidth: THUMBNAIL_MAX_WIDTH }`. Modul sikli bo'lmasin (DevicesModule → ThumbnailsModule import; teskarisi yo'q — tekshiring).
- [ ] **Step 6:** Companion bir qator + test.
- [ ] **Step 7:** Barcha thumbnail/presence/companion agent testlari, `pnpm typecheck && pnpm lint` yashil.
- [ ] **Step 8:** Commit `feat(api,companion): stream room thumbnails to admins without a lesson`.

### Task 3: Panel — admin xona sahifasi

**Files:**
- Modify: `apps/web/src/classroom/room-page.tsx`, `remote-panel.tsx` (`viewerApi.openSession`: `lessonId === null` → `/api/v1/devices/${deviceId}/remote-sessions`; `actions(deviceId, lessonId: string | null, label)`), i18n fayllari kerak bo'lsa
- Test: `apps/web/test/room-page.test.tsx`, `apps/web/test/remote-panel.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`POST /devices/{id}/remote-sessions`, `lessonId` nullable), Task 2 (WS `/api/v1/rooms/{roomId}/thumbnails/stream`).

- [ ] **Step 1: Failing testlar:**
  - `an admin sees live tiles and remote buttons without a lesson` (feed xona URL'i bilan yaratiladi; setka xira emas; `renderActions` `lessonId = null` bilan chaqiriladi; start formasi baribir ko'rinadi).
  - `an admin keeps the room feed during a lesson` (dars bo'lsa ham admin feed'i xona URL'i).
  - `a teacher without a lesson sees dimmed tiles and no feed` (avvalgidek).
  - `viewerApi opens a device session when there is no lesson` (URL tekshiruvi).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** `isAdmin` = `me.assignments.some(a => a.role === 'school_admin' && (a.siteId === null || a.siteId === roomSiteId))` (`roomSiteId` `useRooms()` ma'lumotidan). `FeedFactory` birinchi argumenti to'liq stream URL yo'li bo'lsin yoki `{ lessonId } | { roomId }` — testlar bilan mos. Admin: feed doim xona oqimi, `accept` = xonadagi qurilmalar; tile actions doim (`renderActions(d.id, null, d.hostname)`); `!lesson && !isAdmin` bo'lsagina `opacity-55`. Teacher yo'li o'zgarmaydi.
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web/test/room-page.test.tsx apps/web/test/remote-panel.test.tsx`, `pnpm typecheck && pnpm lint`, `pnpm build:web` yashil.
- [ ] **Step 5:** Commit `feat(web): live room tiles and remote control for admins without a lesson`.

### Task 4: Hujjatlar

- [ ] ADR 0008 (darssiz admin sessiyasi, `lesson_id` nullable, yopilish qoidalari), ADR 0009 (kuzatuv, heartbeat `thumbnails`, ingest qoidasi), ADR 0011 (admin xona sahifasi) — qisqa bo'limlar; ADR 0008 "keyinroq" ro'yxatidagi "it_support uchun darsdan tashqari sessiya" qatori o'zgarmaydi.
- [ ] Commit `docs(adr): admin live room without a lesson`.

---

## Davomi (2026-12-12, egasi: "kod tomonlarini davom et. reja bo'yicha")

Yakuniy review'dagi ochiq qolgan kod bandlari va egasiga taklif qilingan 60 daqiqa chegarasi.

### Task 5: Darssiz sessiya umri, tezroq qayta ulanish, ChromeOS

**Files:**
- Modify: `packages/domain/src/remote-sessions.ts` (`LESSONLESS_SESSION_MAX_MS = 60 * 60_000`), `apps/api/src/modules/remote-sessions/remote-sessions.service.ts` (`renew`)
- Modify: `apps/companion/src/core/agent.ts` (dars id o'zgarsa miniatura oqimini qayta ulash)
- Modify: `extensions/chromeos/src/loop.ts` (`lesson?.thumbnails ?? hb.thumbnails ?? null`)
- Modify: `docs/adr/0008-remote-sessions.md` (Ma'lum cheklov → qaror), `docs/superpowers/plans/2026-10-27-netschool-roadmap.md` (P1d/P1f qatoriga qisqa holat)
- Test: `apps/api/test/remote-sessions-device.test.ts`, `apps/companion/test/agent.test.ts`, ChromeOS loop testi

- [ ] **Step 1: Failing testlar:**
  - `a lessonless session cannot be renewed after sixty minutes` — soat `openedAt + 60 min` ga surilsa renew 409 `conflict`, lease uzaymaydi; sweep uni `lease_expired` bilan yopadi; 59 daqiqada renew ishlaydi. Dars sessiyasi bu chegaraga bo'ysunmaydi (`a lesson session renews past sixty minutes`).
  - `restarts the thumbnail stream when the lesson changes` — directive bor holda `hb.lesson.id` null → id (yoki id → boshqa id / null) o'zgarsa uploader `stop()` keyin `start()` chaqiriladi; id o'zgarmasa qayta ulanmaydi.
  - ChromeOS: `uploads thumbnails on a top-level directive without a lesson`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** `renew`: `session.lessonId === null && now - openedAt >= LESSONLESS_SESSION_MAX_MS` → `ApiError('conflict', 'Remote session reached its time limit')` (tranzaksiyadan oldin). Companion: oldingi heartbeat'dagi `lessonId` bilan solishtirib, o'zgarsa va directive bor bo'lsa `uploader.stop(); uploader.start(directive)`. ChromeOS: bir qator.
- [ ] **Step 4:** Testlar, `pnpm typecheck && pnpm lint` yashil.
- [ ] **Step 5:** Commit `feat(api,companion,chromeos): cap lessonless sessions and reconnect thumbnails on lesson change`.
