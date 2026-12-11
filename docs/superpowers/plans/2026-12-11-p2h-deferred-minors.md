# P2h kechiktirilgan mayda topilmalar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** P2h review'laridan qolgan 12 ta haqiqiy mayda nuqsonni tuzatish.

**Architecture:** Mavjud kodga nuqtaviy tuzatishlar: API texnik xizmat tsikli, panel matni va so'rovlari, helper AppLocker keshi va Event Log cheklovchisi, risk hujjatlari.

**Tech Stack:** NestJS, React, vitest, Go 1.26 (Docker).

**Spec:** [2026-12-11-p2h-deferred-minors-design.md](../specs/2026-12-11-p2h-deferred-minors-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, `Co-Authored-By`; `AGENTS.md` stage qilinmaydi.
- Windows xatti-harakati faqat spec §3 dagicha o'zgaradi; Go: `docker run --rm -v <repo>:/src -w /src/native/helper golang:1.26 sh -c 'gofmt -l . ; go test ./... && for o in windows linux darwin; do GOOS=$o go vet ./... || exit 1; done'`; ishlayotgan compose (`netschool`) ga tegilmaydi.
- Yangi panel matni uz/ru/en; capability matrix o'zgarmaydi.

## Review Focus
1. Texnik xizmat tsiklida bitta qadam doim xato bersa ham dars avtomatik tugaydi va xato yashirinmaydi (log + tsikl xatosi).
2. Event Log cheklovchisi turli xabarlarni yutmaydi; muvaffaqiyat xabarlari yo'qolmaydi.
3. `AccountDetail` tarmoq xatosi yoki 5xx'da so'rashni davom ettiradi, faqat 4xx'da to'xtaydi.

---

### Task 1: API va panel (spec 195, 186, 114, 117)
**Files:** `apps/api/src/modules/workers/maintenance.worker.ts`, `apps/api/test/maintenance.test.ts`, `apps/api/test/policy-baseline.test.ts`, `apps/web/src/classroom/use-policy-status.ts`, `apps/web/src/i18n/strings.ts`, `apps/web/src/accounts/accounts-page.tsx`, `apps/web/src/accounts/account-results.tsx`, tegishli web testlar (`apps/web/test/accounts-page.test.tsx`, `policies-page.test.tsx`, policy status testi).
- [ ] **Step 1: Testlar:** `a failing auxiliary expiry does not stop lesson auto-end` (yordamchi qadam stub bilan otadi → kechikkan dars tugaydi, tick xatoni baribir bildiradi); `confirmDeviceCount that is not a number is 400 validation_failed`; `saving with the block already enabled sends no confirmation`; `restoring a version that enables the block asks for confirmation`; `an unsupported rule without a code shows a translated reason`; `account detail stops polling after a 404` (4xx'dan keyin taymer ilgarilasa yangi so'rov yo'q; 5xx/tarmoq xatosida bor).
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (`pnpm vitest run --project unit` tegishli fayllar, `pnpm typecheck`).
- [ ] **Step 5: Commit** `fix(api,web): isolate maintenance steps and tidy policy and account panels`.

### Task 2: Helper (spec 170, 72, 102, 106, 130, 172)
**Files:** `native/helper/internal/applocker/block.go` (+ `block_test.go`), cheklovchi — platformadan mustaqil fayl (masalan `native/helper/internal/service/loglimit.go` + test), `native/helper/internal/service/run_windows.go` (ulash), `native/helper/internal/accounts/enabled.go`, `accounts/actions.go`.
- [ ] **Step 1: Testlar:** `TestRestoreClearsCachedVerdict` (begona instance → `existing_policy`; instance olib tashlanadi, `Restore()`, soat siljimasdan `Apply` → `applied`; `Suspend` uchun ham); cheklovchi: bir xil xabar oyna ichida bir marta, boshqa xabar darhol, oyna o'tgach yana (oyna 10 daqiqa, soxta soat).
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker, uchala GOOS vet). Izohlar spec §3 bo'yicha.
- [ ] **Step 5: Commit** `fix(helper): clear the cached AppLocker verdict and rate-limit repeated event log warnings`.

### Task 3: Risk hujjatlari (spec 218, 231)
**Files:** `docs/poc/risks.md`, `docs/adr/0022-os-restrictions.md`.
- [ ] **Step 1:** #17–#19 bajarilgan deb, ADR 0022 havolasi; yangi #26 (KB5024351), #27 (muzlatilgan StoreApps snapshot) ADR 0022 8–9 bandlariga havola bilan; #25 va ADR "Kechikishli applied" — receipt `pending` holatida yuborilmaydi. `pnpm lint && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 2: Commit** `docs(risks): bring P2h risks up to date`.
