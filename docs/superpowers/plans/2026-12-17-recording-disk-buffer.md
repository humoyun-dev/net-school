# Dars ekran yozuvi — diskka yozadigan bufer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Yozuv bo'laklarini o'quvchi kompyuterida diskka spool qilib, dars tugashi/logoff/qayta ishga tushishdan omon qoldirish va keyin yuklash; hub bo'lakni qurilma qatnashgan har qanday darsга (tugagan bo'lsa ham) qabul qiladi.

**Architecture:** Companion'da `ScreenRecorder` faqat capture'ni boshqaradi; bo'laklar sink orqali doimiy spool papkaga fayl bo'lib yoziladi; yangi `SpoolUploader` (Companion umri davomida) spool'ni eng eskisidan yuklaydi, ack'da o'chiradi, disk chegarasida eng eskisini tashlaydi, ishga tushganda tiklaydi. Hub `declare` endi `lessonId` oladi va qurilmaning a'zoligini (status muhim emas) tekshiradi.

**Tech Stack:** TypeScript (Companion core — platformadan mustaqil, unit-test; main — Electron/fs), NestJS + Drizzle (hub), zod contracts.

**Spec:** `docs/superpowers/specs/2026-12-17-recording-disk-buffer-design.md`

## Global Constraints

- Media faqat diskka (PC spool + hub fayl); DB/outbox/auditga hech qachon yozilmaydi.
- Capture faqat faol darsda (yo'riqnoma); yuklash darsdan mustaqil.
- Qurilma faqat **o'zi qatnashgan** darsга yuklay oladi (a'zolik tekshiruvi); dars holati (active/ended) muhim emas.
- `recording.ts` platformadan mustaqil: Electron/`node:fs` import qilmaydi (fayl ishlari port orqali).
- Idempotentlik `(lessonId, deviceId, seq)` o'zgarmaydi; doimiy 4xx — bo'lak tashlanadi, vaqtinchalik (5xx/tarmoq) — qayta urinadi.
- Spool disk chegarasi 1 GiB (oshsa eng eski fayllar o'chadi).
- Companion: faqat Windows (`app.isPackaged` + win32). Hujjat/izoh Uzbek; commit English conventional.

## Review Focus

- A'zo bo'lmagan darsга yuklash → `scope_denied` (permanent drop), boshqa qurilma/dars aralashmaydi — Task 1 test.
- Ishga tushishda spool'dagi eski (oldingi sessiya/dars) fayllar yuklanadi — Task 2/3 (recover) test.
- `stop()` (dars tugadi) spool'ni tozalamaydi — yuborilmagan bo'laklar qoladi — Task 2 test.
- Buzuq/chala spool fayli (0 bayt, nom formati noto'g'ri) startup'da tashlanadi, drainer'ni to'xtatmaydi — Task 3.
- Disk chegarasidan oshganda eng eski fayl(lar) o'chadi, yangi saqlanadi — Task 2 test.

---

### Task 1: Hub — `declare` qurilma a'zo bo'lgan darsга (tugagan bo'lsa ham)

**Files:**
- Modify: `packages/contracts/src/api/v1/recordings.ts` (`declareRecordingRequestSchema` + `lessonId`)
- Modify: `apps/api/src/modules/recordings/recordings.service.ts` (`declare`), yangi membership helper (shu faylda yoki `active-lesson.ts` yonida)
- Test: `apps/api/test/recordings-device.test.ts`

**Interfaces:**
- Produces: `declareRecordingRequestSchema` ga `lessonId: z.uuid()` qo'shiladi (strict object). `declare(device, input)` endi `input.lessonId` uchun yozadi, agar `lessonMembershipOf(db, device.id, input.lessonId)` null bo'lmasa (qurilmaning `lesson_devices` qatori bor — `releasedAt` va `lessons.status` filtri YO'Q — dars org/site'ini qaytaradi), aks holda `scope_denied`. `size > maxSegmentBytes` tekshiruvi qoladi. Idempotentlik, evict-oldest, `receive` o'zgarmaydi (lekin `receive` ham endi faol-dars o'rniga a'zolik bo'yicha qatorni topadi — qator allaqachon `(id, deviceId, status='pending')` bo'yicha topiladi, shuning uchun o'zgarmasligi mumkin; tekshiring).

- [ ] **Step 1: Failing contract test** — `declareRecordingRequestSchema` `lessonId` siz rad etadi; yaroqli uuid bilan qabul qiladi.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit packages/contracts/test/recordings.test.ts`
- [ ] **Step 3: Implement** contract `lessonId`.
- [ ] **Step 4: Failing service tests** (PGlite): (a) qurilma a'zo bo'lgan **tugagan** (`status='ended'`) darsга declare+receive muvaffaqiyatli; (b) qurilma a'zo bo'lmagan darsга declare → `scope_denied`; (c) faol darsда oldingidek ishlaydi; (d) `lesson_devices` qatori o'chirilgan (dars o'chirilgan) → `scope_denied`.
- [ ] **Step 5: Run, fail.** `pnpm vitest run --project unit apps/api/test/recordings-device.test.ts`
- [ ] **Step 6: Implement** `lessonMembershipOf` va `declare` (faol-dars sharti → a'zolik). `receive`ni ham tekshiring: faol-darsga bog'liq bo'lsa, a'zolikka o'tkazing.
- [ ] **Step 7: Run, pass. Commit.** `git add packages/contracts apps/api/src/modules/recordings apps/api/test/recordings-device.test.ts packages/contracts/test/recordings.test.ts`

---

### Task 2: Companion core — capture-only `ScreenRecorder` + `SpoolUploader`

**Files:**
- Modify: `apps/companion/src/core/recording.ts`
- Modify: `apps/companion/src/core/agent.ts` (status + uploader lifecycle)
- Test: `apps/companion/test/recording.test.ts`, `apps/companion/test/agent.test.ts`

**Interfaces:**
- Consumes: Task 1 contract (declare `lessonId`) — faqat Task 3 uploader'i ishlatadi.
- Produces:
  - `RecordingSink.start(opts: { lessonId: string; fps; maxWidth; bitrateKbps; segmentSeconds }): Promise<void>` (opts ga `lessonId` qo'shildi). Sink bo'lakni spool'ga yozadi (main impl); core sink'dan segment EMITTED EMAS — endi sink faqat yozadi. `onSegment` olib tashlanadi.
  - `ScreenRecorder` (capture-only): `start(opts)`, `stop()` (capture'ni to'xtatadi, spool'ga TEGMAYDI), `state(): 'off'|'on'|'unsupported'`, capture-death → `unsupported`. `#queue`/`#bytes`/upload mantig'i olib tashlanadi.
  - `interface SpoolStore { list(): Promise<SpoolEntry[]>; read(key: string): Promise<Buffer>; remove(key: string): Promise<void>; totalBytes(): Promise<number>; }` — `SpoolEntry = { key: string; lessonId: string; seq: number; startedAt: number; durationMs: number; size: number }`; `list()` eng eskidan (startedAt, seq) tartiblangan.
  - `interface RecordingUploader { upload(seg: { lessonId; seq; startedAt; durationMs; bytes: Buffer }): Promise<void> }` (`lessonId` qo'shildi).
  - `class SpoolUploader` (ctor `{ store: SpoolStore; uploader: RecordingUploader; maxSpoolBytes: number; backoffMinMs?; backoffMaxMs? }`): `start()` (drain loop boshlaydi, avval `#evict()` disk chegarasi uchun), `stop(): Promise<void>`, `state(): 'idle'|'uploading'|'buffering'`. Drain: `store.list()` eng eskidan, birma-bir `uploader.upload`, ack'da `store.remove`; doimiy 4xx — `store.remove` (tashlab ketish); vaqtinchalik — backoff, qayta. `#evict`: `store.totalBytes() > maxSpoolBytes` bo'lsa eng eski fayllarni `store.remove` bilan chegaradan pastga tushadi.
  - Agent: `AgentDeps.recording` (capture controller) + yangi `AgentDeps.recordingUploader: { start(): void; stop(): Promise<void>; state(): 'idle'|'uploading'|'buffering' } | null`. Uploader agent `start()`da ishga tushadi, `stop()`da to'xtaydi. `status.recording` = capture va uploader holatidan: capture `unsupported` → `unsupported`; capture `on` va uploader `uploading`/`buffering` → o'sha; capture `on`, uploader `idle` → `on`; capture `off`, uploader `uploading`/`buffering` → `uploading`/`buffering` (backlog yuklanmoqda); ikkalasi bo'sh → `off`.

- [ ] **Step 1: Failing tests** (fakes): (a) spool'da 3 ta entry (store fake) → eng eskidan birma-bir yuklanadi, ack'da remove chaqiriladi; (b) doimiy xato (permanent) → o'sha entry remove qilinadi (tashlanadi), keyingisi yuklanadi; (c) vaqtinchalik xato → retry, remove chaqirilmaydi; (d) `totalBytes > maxSpoolBytes` → `start()`da eng eski entry(lar) remove qilinadi; (e) `ScreenRecorder.stop()` store'ga tegmaydi (store.remove chaqirilmaydi); (f) capture-death → `ScreenRecorder.state()` `unsupported`; (g) agent status: capture off + uploader buffering → `status.recording==='buffering'`.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/companion/test/recording.test.ts apps/companion/test/agent.test.ts`
- [ ] **Step 3: Implement** the reshape + agent wiring. Permanent-vs-transient: `uploader.upload` doimiy xatoda (status 4xx, 408/429 bundan mustasno) maxsus belgili xato tashlaydi (Task 3 uploader beradi); `SpoolUploader` shu belgiga qarab remove qiladi — core'da belgini tekshirish uchun xato shaklini aniqlang (masalan `err.permanent === true`).
- [ ] **Step 4: Run, pass. Commit.**

---

### Task 3: Companion main — disk spool sink, store, uploader, wiring

**Files:**
- Modify: `apps/companion/src/main/recorder-capture.ts` (sink spool'ga yozadi, `lessonId`)
- Create: `apps/companion/src/main/recording-spool.ts` (`FileSpoolStore`)
- Modify: `apps/companion/src/main/recording-upload.ts` (`HubRecordingUploader`: `lessonId`, spool fayldan PUT, permanent-belgi)
- Modify: `apps/companion/src/main/main.ts` (SpoolUploader doim, ScreenRecorder per-dars, startup recover, 1 GiB cap)
- Test: `apps/companion/test/recording-spool.test.ts` (fs, temp dir) — iloji bo'lsa.

**Interfaces:**
- Consumes: Task 2 ports (`SpoolStore`, `RecordingUploader`, `ScreenRecorder`, `SpoolUploader`), Task 1 declare `lessonId`.
- Produces:
  - Spool papka: `app.getPath('userData')/recordings-spool/`. Fayl nomi: `<startedAt>_<seq>_<durationMs>_<lessonId>.webm` (declare maydonlari nomdan; `_` ajratuvchi, UUID ichida yo'q; `size` fayldan). Sink shu papkaga yozadi.
  - `FileSpoolStore implements SpoolStore`: `list()` papkani o'qiydi, nomni parse qiladi (noto'g'ri nom / 0 bayt fayl → o'tkazib yuboradi yoki o'chiradi), startedAt/seq bo'yicha tartiblaydi; `read` faylni o'qiydi; `remove` faylni o'chiradi (ENOENT yutiladi); `totalBytes` yig'indi.
  - `HubRecordingUploader.upload(seg)`: `POST /api/v1/device/recordings` body ga `lessonId` qo'shadi; PUT spool bytes'ni (vaqtinchalik faylga yozmasdan — yoki to'g'ridan-to'g'ri bytes'dan; `hub.upload` fayl yo'lini oladi, shuning uchun spool faylning o'zini PUT qiladi). Doimiy xato (4xx, 408/429 mustasno) `err.permanent = true` bilan tashlanadi.
  - `main.ts`: `const spool = new FileSpoolStore(dir)`, `const uploader = new SpoolUploader({ store: spool, uploader: new HubRecordingUploader({ hub }), maxSpoolBytes: 1024*1024*1024 })` — `app.isPackaged && win32` bo'lsa; agent `recordingUploader` ga beriladi; `recording` (capture) ScreenRecorder sink bilan. Startup: SpoolUploader.start() avval eski fayllarni oladi.

- [ ] **Step 1 (iloji bo'lsa): failing fs test** — `FileSpoolStore` temp papkada: ikki fayl yozib, `list()` startedAt bo'yicha tartiblangan entry beradi; noto'g'ri nomli fayl o'tkazib yuboriladi; `remove` o'chiradi; `totalBytes` to'g'ri.
- [ ] **Step 2: Implement** sink (spool'ga yozadi, lessonId), `FileSpoolStore`, uploader (lessonId + permanent-belgi), main.ts wiring.
- [ ] **Step 3: Verify** `pnpm typecheck && pnpm lint` toza; build'da spool/renderer kiradi (`build.test`). Agar fs test yozilgan bo'lsa — yashil.
- [ ] **Step 4: Commit.**

---

### Task 4: Hujjatlar — ADR/spec/README yangilash

**Files:**
- Modify: `docs/adr/0030-screen-recording.md` (bufer endi diskka; dars oxiri/logoff saqlanadi; xavfsizlik qoidasi: qurilma a'zo bo'lgan darsга yuklaydi; spool PC'da)
- Modify: `docs/superpowers/specs/2026-12-17-screen-recording-design.md` (v1 cheklovlar bo'limi: RAM/tail/logoff bandlari yangilanadi — endi saqlanadi; qoldiq: disk chegarasidan uzoq oflayn)
- Modify: `infra/compose/README.md` (bir jumla: yuklash endi tugagan dars uchun ham bo'ladi; hub tomonda yangi env yo'q)

- [ ] **Step 1: Update** ADR 0030 + spec limitations + README. Havolalar to'g'ri.
- [ ] **Step 2: Commit.**
