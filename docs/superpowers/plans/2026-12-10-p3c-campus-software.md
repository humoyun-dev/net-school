# P3c Kampusga dastur tarqatish (3-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Markaziy IT admin markaz katalogidagi paketni kampus kompyuterlariga o'rnatadi/yangilaydi/o'chiradi; kampus paketni markazdan o'zi yuklab, o'z qoidalari bilan tekshirib, mavjud rollout bilan tarqatadi.

**Architecture:** 2-bo'lak amal kanaliga `software` turi. Markazda imzolangan `GET /api/v1/campus/packages/:sha256`. Kampusda executor amalni `running` qilib qabul qiladi, yuklash+importni tick'dan tashqarida bajaradi (`CatalogService.upload`), keyin `RolloutService.create`, natijani sinxronlash bilan qaytaradi. Panelda "Dastur" dialogi.

**Tech Stack:** NestJS + Drizzle, zod contracts, React, vitest.

**Spec:** [2026-12-10-p3c-campus-software-design.md](../specs/2026-12-10-p3c-campus-software-design.md)

## Global Constraints

- Hujjat/izoh o'zbekcha; commit inglizcha conventional, Co-Authored-By bilan.
- CLAUDE.md: `organization_id` har yozuvda; TLS fail-closed (kampus markaz CA'sini pin qiladi); erkin buyruq yo'q; media yozilmaydi.
- Amal turlari yopiq: `power`, `baseline`, `software`. `netschool` paket faqat `update`. Ruxsat: `software` — tashkilot ko'lamida `software.deploy`.
- Paket yuklash faqat shu hub'ga yuborilgan `software` amalidagi SHA-256 uchun (`pending | delivered` yoki oxirgi 24 soat); boshqa holat 403.
- Kampus yuklangan fayl SHA-256 va hajmini amaldagi qiymat bilan solishtiradi; mos kelmasa `failed/hash_mismatch`, katalogga tushmaydi.
- Katalogga qo'shish faqat mavjud `CatalogService.upload` orqali (kampus qoidalari), tarqatish faqat `RolloutService.create` orqali, idempotency kaliti = markaz amal ID'si.
- Yuklash `sync` tick'ini bloklamaydi; qayta ishga tushishda davom etadi/qaytadan boshlanadi.
- 1- va 2-bo'lak xatti-harakati va `standalone` o'zgarmaydi. Panel matnlari uz/ru/en.

## Review Focus

1. Yuklash paytida markaz uziladi yoki fayl yarim keladi → vaqtinchalik fayl qoladi, katalogga yarim paket tushmaydi; keyingi tick'da qayta urinadi (2-vazifa).
2. Kampus `SOFTWARE_PUBLISHERS`/reliz kalitisiz yoki boshqa reliz kaliti bilan sozlangan → `.nsu` `rejected`, kompyuterlarga hech narsa ketmaydi (2-vazifa).
3. Markaz paketni amal yaratilgandan keyin "retire" qiladi → kampus yuklay oladi (amal tugaguncha), yangi amal yaratib bo'lmaydi (1-vazifa).
4. Bir xil paket ikki amalda → kampus bir marta yuklaydi (2-vazifa).
5. Katta fayl (≥ 100 MB) yuklanayotganda sinxronlash (holat, audit) to'xtamaydi (2-vazifa).

---

### Task 1: Markaz — `software` amal turi va paket yuklash yo'li

**Files:** Modify `packages/contracts/src/api/v1/campus.ts`, `apps/api/src/modules/campus/{campus-actions.service,campus-sync.controller,campus.service}.ts`, `apps/api/src/db/schema.ts` (kind CHECK + migratsiya); Create `apps/api/test/campus-software.test.ts`

**Interfaces — Produces:**

```ts
campusSoftwarePayloadSchema = z.strictObject({ type: softwareTypeSchema,
  package: z.strictObject({ id: z.uuid(), kind: z.enum(['msi','netschool']), name, version, fileName, size: z.int().positive(), sha256: /^[0-9a-f]{64}$/ }),
  scope /* sites|rooms|devices */, batchSize: z.int().min(1).max(500), confirmDeviceCount: z.int().min(0) })
createCampusActionSchema += { kind: 'software', payload: { type, packageId: z.uuid(), scope, batchSize, confirmDeviceCount } }  // markaz package'ni o'zi to'ldiradi
GET /api/v1/campus/packages/:sha256   // hub imzosi (CampusAuthGuard), oqim; Content-Length = size
```

- [ ] **Step 1: Testlar:**

```ts
test('org-wide admin queues a software action for a catalog package')          // payload.package = katalog qatori
test('a retired or missing package cannot be queued')                           // 400
test('a netschool bundle only goes with update')                                // install → 400
test('software needs software.deploy at organization scope')                    // site IT admin 403
test('a hub downloads a package of its own software action')                    // 200, baytlar teng, Content-Length
test('a hub cannot download a package not in its actions or of another hub')    // 403
test('a package retired after queuing can still be downloaded for that action')
test('an unsigned or replayed download request is rejected')                    // 401
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-software.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring** — yuklash tekshiruvi P2g `RolloutService.download` naqshi bilan; imzo `CampusVerifier` (GET, bo'sh tana); 8 MiB darvozasi GET'ga ta'sir qilmaydi.
- [ ] **Step 4:** shu buyruq + `pnpm vitest run --project unit apps/api/test/campus-actions.test.ts apps/api/test/campus-sync.test.ts` + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): queue software actions for campuses and let campus hubs download their packages`.

---

### Task 2: Kampus — yuklash, import va rollout

**Files:** Modify `apps/api/src/modules/campus/{campus-executor.service,central-client,campus-sync.worker}.ts`; Create `apps/api/src/modules/campus/campus-package.fetcher.ts`, `apps/api/test/campus-software-executor.test.ts`

**Interfaces — Produces:** `class CampusPackageFetcher { ensure(action): Promise<{ packageId } | { status: 'failed' | 'rejected'; code }> }` (tick'dan tashqarida; bitta SHA-256 uchun bitta parallel yuklash).

- [ ] **Step 1: Testlar** (ikki app; MSI — OLE sarlavhali sinov fayli; `.nsu` — test reliz kaliti):

```ts
test('a software action downloads the package, adds it to the campus catalog and starts a rollout')   // markaz natija done, summary.total
test('a package already in the campus catalog is not downloaded again')
test('a hash mismatch fails the action and keeps the catalog clean')                                    // failed/hash_mismatch
test('a bundle the campus release key rejects is rejected')                                             // rejected, rollout yo'q
test('the same action delivered twice creates one rollout')
test('sync keeps running while a large package downloads')                                             // sekin oqim; tick 'ok', audit yetadi
test('an interrupted download restarts after a campus restart')
test('an expired software action is rejected before downloading')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-software-executor.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring** — yuklash CA-pin qilingan mijoz bilan (`central-client` naqshi), vaqtinchalik fayl katalog papkasida; `CatalogService.upload(serviceCtx, meta, stream)`; `RolloutService.create(serviceCtx, …, key = action.id)`; `summary` rollout targetlaridan.
- [ ] **Step 4:** shu buyruq + `pnpm vitest run --project unit apps/api` + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): campus hubs fetch packages from the central hub and roll them out`.

---

### Task 3: Panel — "Dastur" amali

**Files:** Modify `apps/web/src/admin/campus-actions.tsx`, `apps/web/test/campus-actions.test.tsx`, `apps/web/src/i18n/strings.ts`

- [ ] **Step 1: Testlar:** `software action picks a central catalog package, type, scope and batch size and confirms the count`; `netschool bundle offers only update`; `software result shows stage and counts`.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/web/test/campus-actions.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring** (markaz katalogi `GET /api/v1/software/packages`; mavjud dastur sahifasi tasdiq naqshi).
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web && pnpm typecheck && pnpm lint && pnpm build:web` → PASS.
- [ ] **Step 5: Commit** `feat(web): send software actions to a campus`.

---

### Task 4: Hujjatlar va to'liq tekshiruv

**Files:** Create `docs/adr/0025-campus-software.md`; modify ADR 0024 (havola), roadmap (P3c 3-bo'lak bajarildi), `infra/compose/README.md` (kampusda `PACKAGES_DIR`, `SOFTWARE_PUBLISHERS`, `UPDATE_PUBLIC_KEY` kerakligi).

- [ ] **Step 1: ADR 0025:** A yondashuvi, yuklash ruxsati, SHA-256 va kampus qoidalari, tick'dan tashqari yuklash, qoldiq risklar (katta fayl WAN'da sekin; kampus diski; markaz paketni o'chirsa yangi amal yo'q).
- [ ] **Step 2:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e && pnpm test:e2e:web && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 3: Commit** `docs(adr): record software distribution to campus hubs`.
