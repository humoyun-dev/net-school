# P3b ChromeOS kengaytmasi (2-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chromebook kengaytmasiga darsdagi faol tab miniaturasi, hub'dan web siyosati (DNR) va o'qituvchi xabari.

**Architecture:** Mavjud Companion qurilma yo'llari (heartbeat miniatura direktivasi, `/api/v1/device/thumbnails`, `/api/v1/device/policy` + receipt, `message.show` buyrug'i) `extensions/chromeos`ning imzolangan mijozi orqali; DNR qoidalari P2c `toDnrRules` bilan.

**Tech Stack:** TypeScript MV3, WebCrypto, OffscreenCanvas, DNR, vitest, Playwright.

**Spec:** [2026-12-10-p3b-chromeos-slice2-design.md](../specs/2026-12-10-p3b-chromeos-slice2-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, Co-Authored-By bilan.
- TLS o'chirilmaydi; sozlama faqat managed storage (1-bo'lak); hamma hub chaqiruvlari worker'ning imzolangan `Hub` mijozi orqali (popup imzolamaydi).
- Miniatura: faqat hub direktivasi bo'lganda, interval ≥ `THUMBNAIL_CLIENT_MIN_INTERVAL_MS`, kadr ≤ `THUMBNAIL_MAX_BYTES`, kenglik ≤ direktiva `maxWidth`; capability `classroom.thumbnails` = `degraded`/`active_tab_only`.
- Web siyosati: P2c `extensions/browser/src/rules.ts` import qilinadi (o'zgartirilmaydi, `extensions/browser` xatti-harakati o'zgarmaydi); DNR dynamic qoidalar blok redirect session qoidasidan alohida ID diapazonida; `browser.*` va `os.*` bandlari `unsupported`; `applied` faqat qoidalar yozilib qayta o'qilgandan keyin.
- Manifest'ga faqat `notifications` qo'shiladi.
- Windows Companion o'zgarmaydi. Matnlar uz/ru/en.

## Review Focus
1. Dars tugadi yoki direktiva olindi → miniatura darhol to'xtaydi (1-vazifa).
2. Faol tab `chrome://` yoki capture ruxsati yo'q → xato sikli emas, kadr o'tkaziladi (1-vazifa).
3. Siyosat 200+ domen bilan → DNR qoida chegarasidan oshmaydi yoki halol `failed` (2-vazifa).
4. Siyosat o'zgaradi blok aktiv paytida → blok redirect qoidasi buzilmaydi (2-vazifa).
5. Worker qayta tug'iladi → DNR dynamic qoidalar saqlanadi, revision bo'yicha qayta yozilmaydi (2-vazifa).

---

### Task 1: Faol tab miniaturasi
**Files:** Create `extensions/chromeos/src/thumbnails.ts`, test; modify `loop.ts` (direktiva), `capabilities.ts`, `manifest.json` (faqat kerak bo'lsa)
- [ ] **Step 1: Testlar:** `streams thumbnails at the hub interval only while directed`; `scales the frame to maxWidth and drops frames over the byte limit`; `skips uncapturable pages without failing the loop`; `capability says degraded active_tab_only`.
- [ ] **Step 2:** `pnpm vitest run --project unit extensions/chromeos` → FAIL. **Step 3:** amalga oshiring (Companion `thumbnails.ts` direktiva semantikasini o'qing, nusxalamang). **Step 4:** PASS + `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(chromeos): active-tab thumbnails during lessons`.

### Task 2: Hub'dan web siyosati
**Files:** Create `extensions/chromeos/src/policy.ts`, `src/blocked.html` (+ ts), test; modify `loop.ts`, `i18n.ts`
- [ ] **Step 1: Testlar:** `applies hub web rules as dynamic DNR rules and reports applied after reading them back`; `browser and os items are reported unsupported`; `rule ids never collide with the lock redirect`; `a worker restart keeps the rules and does not rewrite them for the same revision`; `too many patterns is a failed receipt, not a crash`.
- [ ] **Step 2:** FAIL. **Step 3:** amalga oshiring (P2c `toDnrRules`, `blocked.html` naqshi). **Step 4:** PASS + typecheck.
- [ ] **Step 5: Commit** `feat(chromeos): enforce the school web policy with DNR`.

### Task 3: O'qituvchi xabari
**Files:** Modify `loop.ts` (buyruq), `popup.ts`, `manifest.json` (`notifications`), `i18n.ts`, test
- [ ] **Step 1: Testlar:** `message.show shows a notification and succeeds`; `a bad message payload fails without breaking the loop`; `popup shows the last message`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS.
- [ ] **Step 5: Commit** `feat(chromeos): show teacher messages`.

### Task 4: Qabul testi va hujjatlar
**Files:** Modify `extensions/chromeos/e2e/chromeos.e2e.ts`, ADR 0026 (2-bo'lak bo'limi), runbook, roadmap, README
- [ ] **Step 1:** e2e: darsda miniatura hub'ga yetadi; bloklangan sayt `blocked.html`ga tushadi; xabar receipt `succeeded`.
- [ ] **Step 2:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e:chromeos && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 3: Commit** `docs(adr): record ChromeOS thumbnails, web policy and messages`.
