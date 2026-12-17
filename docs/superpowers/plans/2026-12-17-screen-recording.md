# Dars ekran yozuvi — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dars davomida har bir o'quvchi kompyuteri ekranini video qilib yozib, bo'laklab hubga yuboradi; admin keyin panel orqali ko'radi.

**Architecture:** Companion ekranni 60s WebM bo'laklarga yozadi va `lesson-files` naqshi (declare → PUT, `receiveFile`, `DeviceUploadGuard`) bilan hubga yuklaydi. Hub bo'laklarni `RECORDINGS_DIR`ga fayl qilib saqlaydi, DB'da faqat metadata. Admin maktab-admin huquqi bilan panelda ko'radi. Hub yo'riqnomani heartbeat'da miniatura (`thumbnails`) kabi beradi.

**Tech Stack:** NestJS + Drizzle (API), Electron `desktopCapturer` + `MediaRecorder` (Companion), React + Vite (web), zod contracts.

**Spec:** `docs/superpowers/specs/2026-12-17-screen-recording-design.md`

## Global Constraints

- Media baytlari **hech qachon** DB, outbox yoki auditga yozilmaydi — faqat diskka fayl; DB'da metadata.
- Standart holda o'chiq: `RECORDINGS_DIR` sozlanmasa yo'riqnoma, yuklash yo'li va panel ma'lumoti yo'q.
- Faqat Windows (`app.isPackaged` + `win32`); boshqa OS'da yozuv `unsupported`.
- Kamera/mikrofon **yo'q** — faqat ekran.
- TLS tekshiruvi almashtirilmaydi (`rejectUnauthorized: false` taqiqlangan); yuklash Companion'ning hozirgi hub kanali orqali.
- Admin ko'rish huquqi: maktab admini, `{organizationId, siteId}` doirasi (remote-sessions admin bilan bir xil).
- Standart qiymatlar: `segmentSeconds` 60, `fps` 2, `maxWidth` 1280, `bitrateKbps` 250; `RECORDINGS_RETENTION_DAYS` 14, `RECORDINGS_QUOTA_BYTES` 1 TiB (2**40), `RECORDINGS_MAX_SEGMENT_BYTES` 32 MiB.
- Hujjat va izohlar o'zbekcha; commit English conventional.
- Yangi jadval `apps/api/test/support/db.ts` `TABLES` ro'yxatiga qo'shiladi.
- Migratsiya `drizzle-kit generate` bilan yaratiladi, qo'lda tahrir qilinmaydi.

## Review Focus

- **Bo'laklar tartibsiz yoki takror kelsa** (qayta urinish): admin pleer seq bo'yicha tartiblaydi, dublikat seq bir marta saqlanadi — Task 2 (`declare` bir seq'ga bitta `ready`).
- **E'lon qilingan, baytlari kelmagan bo'lak** (PC uzildi): TTL'dan keyin `pending` o'chadi — Task 2 purge.
- **Kvota to'lgan hub** (eng eski o'chishi kerak, yangi dars yozilaversin): Task 2 purge kvota eviction.
- **Dars tugagach kelgan bo'lak** (kech yuklash): dars `active` emas → `scope_denied`, saqlanmaydi — Task 2 `#activeLesson`.
- **Ekran capture ruxsati yo'q yoki bo'sh kadr**: recorder `unsupported`/`buffering`, Companion yiqilmaydi — Task 5.

---

### Task 1: Contracts, schema, migration, config

**Files:**
- Create: `packages/contracts/src/api/v1/recordings.ts`
- Modify: `packages/contracts/src/api/v1/devices.ts` (heartbeat `recording`), `packages/contracts/src/index.ts` (export)
- Modify: `apps/api/src/db/schema.ts` (`lessonRecordings`), `apps/api/test/support/db.ts` (`TABLES`)
- Create (generated): `apps/api/drizzle/00NN_*.sql` via drizzle-kit
- Modify: `apps/api/src/config/config.ts` (`recordings`), `apps/api/src/config/*` ApiConfig type
- Test: `packages/contracts/test/recordings.test.ts`, `apps/api/test/config.test.ts` (yoki mavjud config testiga qo'shish)

**Interfaces:**
- Produces:
  - `recordingDirectiveSchema` = `z.object({ segmentSeconds: z.int().positive().max(600), fps: z.int().min(1).max(10), maxWidth: z.int().min(320).max(1920), bitrateKbps: z.int().min(50).max(4000) })`; `heartbeatLessonSchema.recording: recordingDirectiveSchema.nullable().optional()` (spec: eski hub maydonni yubormaydi — `show`/`thumbnails` kabi `.optional()`). Iste'molchilar `recording ?? null` deb o'qiydi.
  - `declareRecordingRequestSchema` = `z.strictObject({ seq: z.int().nonnegative(), startedAt: timestamp, durationMs: z.int().positive(), size: z.int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })`; type `DeclareRecordingRequest`.
  - `recordingSegmentSchema` (admin view): `{ id, seq, startedAt, durationMs, size }`; `lessonRecordingsSchema` = `{ lessonId, title, startedAt, endedAt, devices: Array<{ deviceId, hostname, segments: RecordingSegment[] }> }`.
  - DB `lessonRecordings` (schema.ts §design); columns: id, organizationId, siteId, lessonId, deviceId, seq int, startedAt tz, durationMs int, size int, sha256 text, status text ('pending'|'ready'), createdAt tz. **Unique** `(lessonId, deviceId, seq)` (idempotent declare), index `(organizationId)`, `(createdAt)`. FK `(organizationId, lessonId) → lessons`.
  - `ApiConfig.recordings: { dir: string; quotaBytes: number; retentionDays: number; maxSegmentBytes: number } | null`.

- [ ] **Step 1: Write failing contract test** — `recordings.test.ts`: `recordingDirectiveSchema` qabul qiladi `{segmentSeconds:60,fps:2,maxWidth:1280,bitrateKbps:250}`, rad etadi `fps:0` va `maxWidth:100`; `declareRecordingRequestSchema` rad etadi noto'g'ri sha256 (63 belgi) va qo'shimcha maydon (strict).
- [ ] **Step 2: Run, verify fail.** `pnpm vitest run --project unit packages/contracts/test/recordings.test.ts`
- [ ] **Step 3: Implement** the schemas in `recordings.ts`, add `recording` to `heartbeatLessonSchema` in `devices.ts`, export from `index.ts`. `timestamp` helperni mavjud contract fayllaridan oling (`devices.ts` import qiladi).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Add `lessonRecordings`** to `schema.ts` (lesson-files naqshi), add to `TABLES` in `db.ts`, then `cd apps/api && pnpm exec drizzle-kit generate`. Commit the generated SQL unedited.
- [ ] **Step 6: Write failing config test** — `recordings` null bo'ladi `RECORDINGS_DIR` yo'q bo'lsa; sozlanganda default `retentionDays:14, quotaBytes:2**40, maxSegmentBytes:32*1024**2`; `RECORDINGS_RETENTION_DAYS=0` xato beradi.
- [ ] **Step 7: Implement** `recordings` in `config.ts` (reuse the `number()` validator helper near `files`; quota `Number.MAX_SAFE_INTEGER` max, maxSegmentBytes `2**31-1` max, retentionDays `3650` max).
- [ ] **Step 8: Run config + contract tests, verify pass. Commit.** `git add packages/contracts apps/api/src/db apps/api/drizzle apps/api/src/config apps/api/test/support/db.ts packages/contracts/test apps/api/test`

---

### Task 2: Device upload service + controller + purge + worker

**Files:**
- Create: `apps/api/src/modules/recordings/recordings.service.ts`, `recordings.controller.ts`, `recordings.module.ts`
- Modify: `apps/api/src/app.ts` (register `RecordingsModule`), `apps/api/src/modules/workers/maintenance.worker.ts:91` (call `recordings.purge`)
- Test: `apps/api/test/recordings-device.test.ts`

**Interfaces:**
- Consumes: Task 1 contracts & config; `receiveFile` (`common/receive-file.ts`), `DeviceUploadGuard`/`DeviceAuthGuard`/`authenticatedDevice` (`modules/devices/device-auth.guard.ts`), `binary(req)` pattern (lesson-files controller).
- Produces (service methods):
  - `declare(device: AuthenticatedDevice, input: DeclareRecordingRequest): Promise<{ id: string }>` — faol darsni topadi (`lesson-files` `#activeLesson` naqshi), `size > maxSegmentBytes` → `validation_failed`. **Idempotent:** `(lessonId, deviceId, seq)` qatori bor bo'lsa (pending yoki ready) o'shaning id'sini qaytaradi, aks holda yangi `pending` yozadi (ack yo'qolib qayta urinish takror qator yaratmasin).
  - `receive(device, id: string, length: number, body: Readable): Promise<void>` — shu qurilma qatori; allaqachon `ready` bo'lsa no-op (204); `length !== size` → `validation_failed`; `receiveFile` sha256/size tekshiradi; `rename` `RECORDINGS_DIR/<id>`ga; `status='ready'`. **Audit yozilmaydi.**
  - `purge(now: number): Promise<number>` — `files.purge` naqshi: retentionDays'dan eski + TTL'dan eski `pending` o'chadi (qator + fayl); so'ng kvota oshsa eng eski `ready` qatorlar kvotadan pastga tushguncha o'chadi.
- Controller: `@Controller('api/v1/device/recordings')` `@DeviceRoute()` — `POST` (declare, `DeviceAuthGuard`), `PUT :id/content` (`DeviceUploadGuard`, 204, `binary(req)`).

- [ ] **Step 1: Write failing tests** (PGlite, lesson-files testidan naqsh): (a) `declare` + `receive` mos sha256 bilan `ready` qiladi va fayl diskda; (b) o'sha `(lesson,device,seq)` uchun ikkinchi `declare` **o'sha id**ni qaytaradi (idempotent, takror qator yo'q); (c) dars `active` emas → `declare` `scope_denied`; (d) `size > maxSegmentBytes` → `validation_failed`; (e) `purge` retentionDays'dan eski faylni o'chiradi; (f) `purge` kvota oshsa eng eski `ready`ni o'chiradi, eng yangisini qoldiradi; (g) **auditda yozuv yo'q** (recordings upload audit qatori yaratmaydi).
- [ ] **Step 2: Run, verify fail.** `pnpm vitest run --project unit apps/api/test/recordings-device.test.ts`
- [ ] **Step 3: Implement** service, controller, module (lesson-files'dan nusxa olib moslashtiring; media qoidasi: auditga yozmang). `app.ts`ga `RecordingsModule` qo'shing; `maintenance.worker.ts`da `purged += await this.recordings.purge(now)` (faqat `config.recordings` bo'lsa).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit.** `git add apps/api/src/modules/recordings apps/api/src/app.ts apps/api/src/modules/workers/maintenance.worker.ts apps/api/test/recordings-device.test.ts`

---

### Task 3: Admin read + audit

**Files:**
- Modify: `apps/api/src/modules/recordings/recordings.service.ts` (`ofRoom`, `view`), `recordings.controller.ts` (admin controller)
- Test: `apps/api/test/recordings-admin.test.ts`

**Interfaces:**
- Consumes: Task 2 service; `Access`/`authorize` (admin doirasi, remote-sessions admin bilan bir xil), `AuditWriter`, `requestContext`, `attachment` helper (lesson-files controller naqshi).
- Produces:
  - `ofRoom(ctx: RequestContext, roomId: string): Promise<LessonRecordings[]>` — shu binodagi darslar, kompyuter bo'yicha `ready` bo'laklar (seq bo'yicha), hostname bilan. Huquq: maktab admini.
  - `view(ctx, id): Promise<{ name: string; size: number; stream }>` — `ready` yozuv; huquq tekshiradi; **`recording.view` auditga yozadi** (`{recordingId, lessonId, deviceId, seq}`, media baytisiz); fayl nomi `<hostname>-<lessonTitle>-<seq>.webm`.
- Controller (admin, panel sessiyasi): `GET api/v1/rooms/:roomId/recordings`, `GET api/v1/recordings/:id/content` → `attachment(...)`.

- [ ] **Step 1: Write failing tests**: (a) maktab admini xona yozuvlarini ko'radi, seq bo'yicha tartiblangan, "uzilgan" oraliq seq bo'shlig'idan ko'rinadi (test seq 1,3 beradi, 2 yo'q); (b) it_support/o'qituvchi `ofRoom`da `scope_denied`; (c) `view` `recording.view` audit qatori yozadi; (d) boshqa binodagi yozuvni ko'ra olmaydi.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** `ofRoom`, `view`, admin controller.
- [ ] **Step 4: Run, verify pass. Commit.**

---

### Task 4: Hub heartbeat directive

**Files:**
- Modify: `apps/api/src/modules/devices/presence.service.ts:104-135` (`heartbeat` javobidagi `lesson`ga `recording`)
- Test: `apps/api/test/presence*.test.ts` (mavjud heartbeat testiga qo'shish yoki yangi)

**Interfaces:**
- Consumes: `API_CONFIG` (`config.recordings`), Task 1 directive shape.
- Produces: faol darsda va `config.recordings` mavjud bo'lsa `lesson.recording = { segmentSeconds:60, fps:2, maxWidth:1280, bitrateKbps:250 }`; aks holda `recording: null`. Darssiz yo'riqnoma **yo'q** (yozuv faqat darsda).

- [ ] **Step 1: Write failing test**: `config.recordings` bor + faol dars → `hb.lesson.recording` berilgan qiymatlar bilan; `config.recordings` yo'q → `recording: null`; dars yo'q → `lesson: null` (recording umuman yo'q).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** `heartbeat`da `recording` qo'shish (config'ga qarab).
- [ ] **Step 4: Run, verify pass. Commit.**

---

### Task 5: Companion core recorder + agent wiring

**Files:**
- Create: `apps/companion/src/core/recording.ts`
- Modify: `apps/companion/src/core/agent.ts` (yo'riqnomani iste'mol qilish, status)
- Test: `apps/companion/test/recording.test.ts`

**Interfaces:**
- Consumes: Task 1 `recordingDirectiveSchema` shakli (`hb.lesson?.recording`).
- Produces:
  - `interface RecordingSink { start(opts: { fps: number; maxWidth: number; bitrateKbps: number }): Promise<void>; onSegment(cb: (seg: { seq: number; startedAt: number; durationMs: number; bytes: Buffer }) => void): void; stop(): Promise<void>; }`
  - `interface RecordingUploader { upload(seg: { seq: number; startedAt: number; durationMs: number; bytes: Buffer }): Promise<void>; }` (declare→PUT; xato tashlaydi → qayta urinish).
  - `class ScreenRecorder` — `start(directive)`, `stop()`; sink'dan kelgan bo'lakni navbatga qo'yadi, bittalab yuklaydi (bir vaqtda bitta), ack'dan keyin bufer'dan o'chiradi, xatoda backoff bilan qayta urinadi; jami buferlangan bayt chegarasi (`maxBufferBytes`, main'dan ~2 soatlik) oshsa eng eski bo'lak tashlanadi; `state(): 'off'|'on'|'uploading'|'buffering'|'unsupported'`.
  - Agent: `hb.lesson?.recording` → `recorder.start/stop`; `status.recording = recorder.state()`.

- [ ] **Step 1: Write failing tests** (fake sink + fake uploader): (a) ketma-ket bo'laklar seq tartibida yuklanadi; (b) yuklash xatosi → qayta urinadi, bo'lak yo'qolmaydi; (c) uploader uzoq xato bersa va bufer `maxBufferBytes`dan oshsa eng eski bo'lak tashlanadi; (d) `stop()` keyin yangi bo'lak yuklanmaydi; (e) `recording: null` → `stop()`, state `off`.
- [ ] **Step 2: Run, verify fail.** `pnpm vitest run --project unit apps/companion/test/recording.test.ts`
- [ ] **Step 3: Implement** `recording.ts` va agent wiring. Status maydonini `agent.ts` `#status`ga qo'shing (contracts status tipini kengaytiring agar Companion status contract'da bo'lsa — `thumbnails` yonida).
- [ ] **Step 4: Run, verify pass. Commit.**

---

### Task 6: Companion Electron capture + uploader

**Files:**
- Create: `apps/companion/src/main/recorder-capture.ts` (ElectronRecorderSink), `apps/companion/src/main/recording-upload.ts` (HubRecordingUploader)
- Modify: `apps/companion/src/main/main.ts` (wiring: `app.isPackaged` && `win32`)
- Test: yo'q (Electron/OS-ga bog'liq; e2e kelajakda). Qurilish tekshiruvi: `pnpm typecheck`.

**Interfaces:**
- Consumes: Task 5 `RecordingSink`/`RecordingUploader`, Task 1 declare endpoint, `HubClient`+`RequestSigner` (`thumbnails.ts` naqshi), `present.ts` capture usuli.
- Produces: `ElectronRecorderSink` — `desktopCapturer.getSources({types:['screen']})` → `getUserMedia({video:{mandatory:{chromeMediaSource:'desktop', chromeMediaSourceId, maxFrameRate: fps}}})` → `MediaRecorder(stream, { mimeType:'video/webm;codecs=vp8', videoBitsPerSecond: bitrateKbps*1000 })`; `segmentSeconds`da `stop()`→yangi recorder bilan bo'lak chegarasi; `HubRecordingUploader` — `POST /api/v1/device/recordings` (imzolangan JSON) → `PUT :id/content` (octet-stream, imzo bo'sh tana ustida, `thumbnails.ts` kabi agent/signer).

- [ ] **Step 1: Implement** `recorder-capture.ts`, `recording-upload.ts`, main.ts wiring (faqat packaged + win32, aks holda `unsupported`). Capture ruxsati/manba yo'q bo'lsa sink `unsupported` signal beradi.
- [ ] **Step 2: Verify** `pnpm typecheck` toza; `pnpm lint` toza.
- [ ] **Step 3: Commit.**

---

### Task 7: Web admin page

**Files:**
- Create: `apps/web/src/admin/recordings-page.tsx` (yoki `devices`/`room` ichida bo'lim — builder tanlaydi)
- Modify: web router, `apps/web/src/i18n/strings.ts` (uz/ru/en)
- Test: `apps/web/test/recordings-page.test.tsx`

**Interfaces:**
- Consumes: Task 3 `GET rooms/:roomId/recordings`, `GET recordings/:id/content`; `canManageSite` gating (devices-page naqshi).
- Produces: xona → dars → kompyuter tanlab bo'laklarni `<video>`da ketma-ket qo'yadigan sahifa; kelmagan seq "uzilgan" ko'rinadi; faqat `canManageSite` ko'radi.

- [ ] **Step 1: Write failing test**: admin yozuvlar ro'yxatini va "uzilgan" oraliqni ko'radi; it_support'da sahifa/tugma yo'q.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** page + i18n + routing.
- [ ] **Step 4: Run, verify pass. Commit.**

---

### Task 8: Docs, ADR, spec, install

**Files:**
- Create: `docs/adr/0030-screen-recording.md`
- Modify: `docs/architecture/NETSCHOOL_ARCHITECTURE_v1.md` (~354: "ko'rinadigan holat" → korparativ monitoring, yozma qoida asosi), `docs/superpowers/plans/2026-10-27-netschool-roadmap.md` (yangi qator), `docs/install/windows.md` (yangi env'lar + alohida disk/kvota tavsiyasi)

- [ ] **Step 1: Write** ADR 0030 (qaror, yondashuvlar, media qoidasi, "ko'rinadigan belgi" chetlashuvi, qoldiq risklar); spec qatorini yangilang; roadmapga qator; install hujjatiga `RECORDINGS_DIR`, `RECORDINGS_RETENTION_DAYS`, `RECORDINGS_QUOTA_BYTES`, `RECORDINGS_MAX_SEGMENT_BYTES` va alohida disk/shifrlash tavsiyasi.
- [ ] **Step 2: Verify** havolalar to'g'ri (`node scripts/... ` yo'q bo'lsa qo'lda). Commit.
