# Saytlarni brauzer siyosati bilan bloklash va bitta oboi — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kengaytmasiz sayt bloklash (Chrome/Edge `URLBlocklist`/`URLAllowlist`, bazaviy va dars) va paneldan hamma kompyuterga bitta oboi rasmi.

**Architecture:** Hub helper siyosatiga dars qatlamini qo'shadi; helper brauzer rejasi URL ro'yxatlarini yozadi va `web.*` receipt'larini beradi. Oboi rasmi bazaviy hujjatda sha256 bilan, fayl `FILES_DIR`da; Companion yuklab olib qo'yadi, mavjud qo'riqchi qulflaydi.

**Tech Stack:** zod, NestJS, drizzle, React, Go 1.26, Electron/koffi, vitest.

**Spec:** [2026-12-11-web-block-and-wallpaper-image-design.md](../specs/2026-12-11-web-block-and-wallpaper-image-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, `Co-Authored-By`; `AGENTS.md` stage qilinmaydi.
- TLS o'chirilmaydi; media (rasm) DB/outbox/audit'ga yozilmaydi (audit'da faqat sha256); o'qituvchiga yangi huquq yo'q.
- Bajarilmagan narsa `applied` emas; yangi panel matni uz/ru/en.
- Go: `docker run --rm -v <repo>:/src -w /src/native/helper golang:1.26 sh -c 'gofmt -l . ; go test ./... && for o in windows linux darwin; do GOOS=$o go vet ./... || exit 1; done'`; ishlayotgan compose (`netschool`) ga tegilmaydi.
- Migratsiya kerak bo'lsa `drizzle-kit generate`; zod sxemalari eski helper/Companion bilan mos (yangi maydonlar ixtiyoriy yoki `.default`).

## Review Focus
1. Dars tugaganda yoki hub uzilib lease tugaganda dars qoidalari brauzerdan olib tashlanadi; bazaviy blok qoladi.
2. "Faqat ruxsat etilganlar" darsida bazaviy bloklangan sayt ochilmaydi (Chrome'da teng aniqlikda allowlist yutadi).
3. Begona qurilma yoki eski sha256 bilan oboi rasmi yuklab olinmaydi; buzilgan/yarim fayl oboi qilib qo'yilmaydi.

---

### Task 1: Hub — helper'ga dars qatlami va `web.*` receipt'lari helper'dan
**Files:** `packages/contracts/src/api/v1/policy.ts` (`helperPolicySchema.lesson` — `deviceLessonPolicySchema.nullable().default(null)`), `packages/contracts/src/api/v1/helper.ts` (`helperLockStateSchema.lesson: {lessonId, version} | null`, default null), `packages/domain/src/policy/merge.ts` (`activeRules`: `web.blocked`, `web.lesson` reporter `helper`), `apps/api/src/modules/policy/policy-delivery.service.ts` (`helperPolicy` dars qatlami; `expectedRules` helper'siz qurilmada dars qatlami Companion'dan), lock-state builder (helper ishorasi), testlar.
- [ ] **Step 1: Testlar:** `helper policy carries the active lesson web layer`; `helper lock-state carries the lesson revision and null without a lesson`; `web rules are expected from the helper`; `a helperless device still expects web rules from the companion` (baseline va lesson); `a lesson receipt from the helper applies the lesson layer`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (`pnpm vitest run --project unit` tegishli, `pnpm typecheck`).
- [ ] **Step 5: Commit** `feat(api,contracts,domain): send the lesson web layer to the helper and expect web rules from it`.

### Task 2: Helper — Chrome/Edge URL ro'yxatlari va dars lease'i
**Files:** `native/helper/internal/hub` (siyosatda `lesson`, lock-state'da `lesson`), `native/helper/internal/browser/plan.go` (+ `unix.go`: `URLBlocklist`, `URLAllowlist` to'liq egalik), `native/helper/internal/service/policy.go` (dars lease'i, monoton; dars receipt'i `layer: lesson`), testlar.
- [ ] **Step 1: Testlar:** `TestURLPatternToChromeFilter` (`host`→`.host`, `*.host`→`host`, yo'l saqlanadi); `TestPlanBlocklistFromBaseline`; `TestPlanAllowOnlyBlocksEverythingElse` (`*` + allowlist, bazaviy bloklangani allowlist'dan chiqadi); `TestForeignURLListValuesAreRemoved`; `TestLessonLeaseRenewsOnSameHintAndDropsOnNullOrExpiry`; `TestWebReceiptsAppliedOnlyAfterReadBack` (baseline `web.blocked`, lesson `web.lesson`); Unix: JSON/plist'da ikki massiv.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker, uchala GOOS vet).
- [ ] **Step 5: Commit** `feat(helper): block sites with Chrome and Edge URL policies`.

### Task 3: Hub va panel — oboi rasmi
**Files:** contracts (`os.wallpaperImage` bazaviy hujjatda ixtiyoriy, samarali hujjatda `null` default; yuklash javobi), `packages/domain/src/policy/merge.ts` (sayt > tashkilot), `apps/api/src/modules/policy` (yuklash endpoint'i, qurilma yuklab olishi `api/v1/device/wallpaper/:sha256`), `apps/web/src/policies` (yuklash/ko'rinish/olib tashlash, uz/ru/en), testlar.
- [ ] **Step 1: Testlar:** `uploading a png returns its sha256 and stores the file`; `a non-image or over 10 MB upload is rejected`; `only policy.manage may upload`; `a device downloads only the image of its effective baseline` (begona sha256 — 404); `site image wins over the organisation image`; panel: `uploading an image puts its sha256 into the baseline document`, `removing the image clears it`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS.
- [ ] **Step 5: Commit** `feat(api,web,contracts): set one wallpaper image for every computer`.

### Task 4: Companion — rasmni qo'yish va qulflash
**Files:** `apps/companion/src/core/policy-sync.ts` (`wallpaperImage()`), `apps/companion/src/core/wallpaper-guard.ts` (maqsad rasm: qulf yoqilgan — qulflanadi; o'chiq — har yangi sha256'da bir marta), `apps/companion/src/core/hub-client.ts` (imzoli yuklab olish), `apps/companion/src/main/main.ts`, `win-wallpaper.ts`, testlar.
- [ ] **Step 1: Testlar:** `an image with a matching sha256 is saved and set`; `a mismatching download is not set`; `with the lock on the image is enforced`; `with the lock off the image is set once per new sha256`; `removing the image keeps the current wallpaper`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (`pnpm vitest run --project unit apps/companion`, typecheck, lint).
- [ ] **Step 5: Commit** `feat(companion): set and lock the school wallpaper image`.

### Task 5: Hujjatlar
**Files:** ADR 0015 (web brauzer siyosati bilan, kengaytma ixtiyoriy), ADR 0022 (oboi rasmi), runbook qatorlari (`pending`), `docs/install/windows.md` kerak bo'lsa.
- [ ] **Step 1:** `pnpm test && pnpm typecheck && pnpm lint && node scripts/poc/matrix.mjs` + Go Docker → PASS.
- [ ] **Step 2: Commit** `docs(adr): record browser-policy site blocking and the wallpaper image`.
