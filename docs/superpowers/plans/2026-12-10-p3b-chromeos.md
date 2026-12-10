# P3b ChromeOS kengaytmasi (1-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Majburan o'rnatilgan MV3 kengaytma Chromebook'ni NetSchool qurilmasi qiladi: ro'yxatdan o'tish, presence, halol capability, yumshoq dars bloki, yordam so'rash.

**Architecture:** Hub'da ko'p martalik ChromeOS enrollment tokenlari va `machineId` bo'yicha kalit almashtirish. Yangi `extensions/chromeos` paketi: managed storage sozlamasi, WebCrypto Ed25519 kimlik (IndexedDB), imzolangan `fetch` mijozi, heartbeat sikli (alarms bilan tiklanadi), blok sahifasi + DNR, popup. Qabul testi Playwright persistent Chromium'da.

**Tech Stack:** TypeScript, MV3, esbuild (P2c `extensions/browser` naqshi), WebCrypto, NestJS + Drizzle, vitest, Playwright.

**Spec:** [2026-12-10-p3b-chromeos-design.md](../specs/2026-12-10-p3b-chromeos-design.md)

## Global Constraints

- Hujjat/izoh o'zbekcha; commit inglizcha conventional, Co-Authored-By bilan.
- CLAUDE.md: TLS tekshiruvi hech qayerda o'chirilmaydi (testda faqat test CA SPKI pin — web-e2e naqshi); har yozuvda `organization_id`/`site_id`; erkin buyruq yo'q; media yozilmaydi.
- Kengaytma sozlamasi faqat `chrome.storage.managed` (`hubOrigin`, `enrollmentToken`); test sozlamasi faqat `NETSCHOOL_TEST_BUILD` build bayrog'i bilan bundle'ga; runtime'da boshqa manbaga qaytilmaydi.
- Maxfiy kalit eksport qilinmaydigan WebCrypto Ed25519 `CryptoKey`, IndexedDB'da; imzo ADR 0005 (`deviceSigningInput`, `x-ns-*` sarlavhalari, monoton timestamp).
- ChromeOS tokeni: site'ga bog'liq, ko'p martalik, muddat ≤ 365 kun, bekor qilinadi, faqat `device.enroll`; DB'da hash; claim `machineId` talab qiladi; shu site'da shu `machineId`li faol qurilma bo'lsa kalit almashtiriladi (audit `device.rekeyed`), yangi qurilma yaratilmaydi.
- Heartbeat 10 s; capability `os: 'chromeos'`, overlay `enforcement: 'soft'`, qo'llanmaydigan imkoniyatlar halol holat bilan.
- Windows Companion (`apps/companion`) va P2c `extensions/browser` xatti-harakati o'zgarmaydi; P2c'dan faqat import qilinadi.
- Panel matnlari uz/ru/en; kengaytma matnlari uz/ru/en (P2c `i18n.ts` naqshi).

## Review Focus

1. O'quvchi managed storage'ni o'zgartira olmaydi va kengaytma uni boshqa joydan o'qimaydi → hub manzili faqat admin qiymati (2-vazifa).
2. Service worker o'ldirilib qayta tug'iladi → kalit, monoton timestamp va blok lease saqlanadi, blok qayta qo'llanadi (2- va 3-vazifa).
3. Hub yo'qoladi, blok aktiv → lease tugagach blok ochiladi (3-vazifa).
4. Bekor qilingan yoki muddati o'tgan token, boshqa site'ning tokeni, `machineId`siz claim → rad (1-vazifa).
5. Bir Chromebook'da ikkinchi profil claim qiladi → qurilma bitta qoladi, kalit almashadi, eski profil imzosi 401 (1-vazifa).

---

### Task 1: Hub — ChromeOS enrollment tokenlari va claim

**Files:** Modify `apps/api/src/db/schema.ts` (+ migratsiya), `test/support/db.ts`, enrollments moduli (controller/service), `packages/contracts/src/api/v1/*` (enrollment), `apps/web/src/admin/enrollments-page.tsx` + test, `strings.ts`; Create `apps/api/test/chromeos-enrollment.test.ts`

**Interfaces — Produces:** `POST /api/v1/enrollments/chromeos` `{ siteId, roomId?, expiresInDays: 1..365 }` → 201 `{ id, token, expiresAt }` (token bir marta); `GET` ro'yxat (tokensiz); `POST …/:id/revoke`; claim: mavjud claim endpoint'i `{ token, publicKey, machineId, hostname, platform: 'chromeos' }` — ChromeOS tokeni bilan; javob mavjud claim javobi bilan bir xil shaklda.

- [ ] **Step 1: Testlar:**

```ts
test('IT admin creates a multi-use ChromeOS token shown once')
test('the same token enrolls two different Chromebooks')                 // ikki machineId → ikki qurilma
test('a second claim for the same machineId re-keys the device')         // qurilma soni 1; eski kalit imzosi 401; audit device.rekeyed
test('claim without machineId, with a revoked or expired token is rejected')
test('a ChromeOS token cannot enroll a Windows companion and vice versa')
test('teacher cannot create ChromeOS tokens')                             // 403
test('panel creates a ChromeOS token and shows it once')                   // web test
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/chromeos-enrollment.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring** (mavjud bir martalik enrollment naqshi, throttle va audit qayta ishlatiladi).
- [ ] **Step 4:** shu + `pnpm vitest run --project unit apps/web` + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api,web): multi-use ChromeOS enrollment tokens with device re-key by machine id`.

---

### Task 2: Kengaytma — paket, sozlama, kimlik, imzolangan mijoz, ro'yxatdan o'tish

**Files:** Create `extensions/chromeos/{package.json,manifest.json,build.mjs,tsconfig.json,README.md}`, `extensions/chromeos/src/{config,identity,hub,enroll,state}.ts`, `extensions/chromeos/test/*.test.ts`; Modify root vitest/workspace/CI faqat zarur bo'lsa

**Interfaces — Produces:** `loadConfig(): Promise<{ hubOrigin; enrollmentToken } | null>`; `class DeviceIdentity { static load/create(); sign(method, path, ts, body): Promise<string>; publicKeySpki(): string }`; `class Hub { json(method, path, body?) }` (imzolangan, monoton ts); `ensureEnrolled(): Promise<{ deviceId } | { error }>`.

- [ ] **Step 1: Testlar** (soxta `chrome.storage.managed`, `chrome.enterprise.deviceAttributes`, IndexedDB — `fake-indexeddb` agar o'rnatilgan bo'lsa, aks holda o'z soxtasi):

```ts
test('config comes only from managed storage and requires an https hub origin')
test('the private key is generated once, kept non-extractable and survives a reload')
test('signatures verify with the hub device verifier input')               // deviceSigningInput bilan bir xil bayt
test('timestamps stay strictly increasing across service worker restarts')
test('enrollment claims with machineId and stores the device id')
test('no machineId means the extension does not enroll and reports why')
```

- [ ] **Step 2:** `pnpm vitest run --project unit extensions/chromeos` → FAIL.
- [ ] **Step 3: Amalga oshiring** — manifest: `storage`, `alarms`, `declarativeNetRequest`, `enterprise.deviceAttributes`, `tabs`; `managed_schema`; `minimum_chrome_version: "137"`.
- [ ] **Step 4:** shu + `pnpm typecheck` + kengaytma build → PASS.
- [ ] **Step 5: Commit** `feat(chromeos): managed extension identity, signed hub client and enrollment`.

---

### Task 3: Kengaytma — heartbeat, capability, yumshoq blok, yordam

**Files:** Create `extensions/chromeos/src/{background,loop,lock,capabilities,popup}.ts`, `src/{lock.html,popup.html}`, `src/i18n.ts`, testlar

- [ ] **Step 1: Testlar:**

```ts
test('heartbeat runs every 10 s and an alarm restarts the loop after the worker dies')
test('capability report says chromeos, soft overlay and unsupported remote, power, software, os rules')
test('a lesson lock opens the lock page in every window and redirects navigation')
test('unlock restores tabs and removes the redirect rule')
test('the lock lease ends by itself when the hub is gone')
test('lock state survives a worker restart')
test('help request from the popup reaches the hub')
```

- [ ] **Step 2:** `pnpm vitest run --project unit extensions/chromeos` → FAIL.
- [ ] **Step 3: Amalga oshiring** (DNR qoidalari P2c `rules.ts` uslubida; heartbeat javob sxemasi `@netschool/contracts`dan; lease muddati `chrome.storage.local`da).
- [ ] **Step 4:** shu + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(chromeos): presence, soft lesson lock and help requests`.

---

### Task 4: Qabul testi — Playwright'da haqiqiy Chromium

**Files:** Create `extensions/chromeos/e2e/chromeos.e2e.ts` (yoki web-e2e harness'ga yonma-yon), `package.json` skripti `test:e2e:chromeos`; Modify CI (web-e2e job naqshida, ixtiyoriy)

- [ ] **Step 1: Test:** test build kengaytmasi persistent kontekstda (`--load-extension`, `--ignore-certificate-errors-spki-list=<test CA>`), `startTestApp`ga qarshi: `enrolls, shows online in the room grid, follows a lesson lock and unlock, and sends a help request`.
- [ ] **Step 2:** `pnpm test:e2e:chromeos` → avval FAIL (harness yo'q), keyin PASS.
- [ ] **Step 3: Commit** `test(chromeos): acceptance run of the extension in Chromium against a real hub`.

---

### Task 5: Hujjatlar va to'liq tekshiruv

**Files:** Create `docs/adr/0026-chromeos-extension.md`, `docs/poc/results/chromeos-manual.md` (Google Admin runbook: majburan o'rnatish, managed policy JSON, hub CA'ni tarqatish, OU; hamma qator `pending`); modify capability matrix (ChromeOS `not_tested`), roadmap (P3b 1-bo'lak), `extensions/chromeos/README.md`.

- [ ] **Step 1: ADR 0026:** A yondashuvi, ko'p martalik token va `machineId` rekey qarori, yumshoq blok, SW hayot sikli, qoldiq risklar (token sizishi, SW oraliqlari, `chrome.enterprise` faqat haqiqiy qurilmada, do'konga chiqarish egasida).
- [ ] **Step 2:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e && pnpm test:e2e:web && pnpm test:e2e:chromeos && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 3: Commit** `docs(adr): record the ChromeOS managed extension`.
