# P3c Kampus amallari (2-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Markaziy IT admin kampus kompyuterlariga quvvat amali va kampus binosiga bazaviy siyosat yuboradi; kampus ularni sinxronlashda tortib oladi, o'zi tekshiradi, mavjud xizmatlari bilan bajaradi va natijani qaytaradi.

**Architecture:** Markazda `campus_actions` navbati va yaratish/ro'yxat/bekor qilish yo'llari; `POST /api/v1/campus/sync` javobi kutayotgan amallarni beradi, so'rovi esa `actionResults` olib keladi. Kampusda xizmat foydalanuvchisi, `campus_action_receipts` va executor (yopiq tur ro'yxati, tekshiruv, `PowerService`/`PolicyService` orqali bajarish). Panelda kampus tafsilotiga "Amallar".

**Tech Stack:** NestJS + Drizzle, zod contracts, React panel, vitest.

**Spec:** [2026-12-10-p3c-campus-actions-design.md](../specs/2026-12-10-p3c-campus-actions-design.md)

## Global Constraints

- Hujjat va kod izohlari o'zbekcha; commit xabarlari inglizcha conventional commits, Co-Authored-By qatori bilan.
- CLAUDE.md: har yozuvda `organization_id`; TLS fail-closed; erkin buyruq API'da yo'q; media hech qayerga yozilmaydi.
- Amal turlari yopiq: `power` (`shutdown | reboot | sleep | wake`), `baseline`. Dars buyruqlari va boshqa tur — hech qachon (kampus `rejected/unsupported_action`).
- Qat'iy qiymatlar: amal muddati `created_at + 10 min`; kampus muddat tekshiruvida 30 s tolerantlik; `sync` javobida ko'pi bilan 20 amal; eskirgan kampus = oxirgi sinxronlash `STALE_MS` (180 s) dan eski — unga amal yaratib bo'lmaydi (409 `campus_stale`), bekor qilingan kampusga ham (409 `campus_revoked`).
- Ruxsat (markaz): `power` — tashkilot ko'lamida `power.manage`, `baseline` — `policy.manage`, ro'yxat/bekor qilish — `site.create`; site IT admin, o'qituvchi — 403. Bir nechta qurilmada `confirmDeviceCount` majburiy (`requireConfirmation`, 409 `confirmation_required`). `Idempotency-Key`.
- Bitta amal kampusda bir marta bajariladi (`campus_action_receipts` PK = markaz amal ID'si).
- `standalone` hub o'zgarmaydi; 1-bo'lakdagi xatti-harakat (sinxronlash, eskirish, imzo, 8 MiB darvozasi) buzilmaydi.
- Migratsiya drizzle-kit bilan; yangi jadvallar `TABLES`ga. Panel matnlari uz/ru/en.

## Review Focus

1. Kampus aloqasi 30 daqiqa uzilib qaytadi, navbatda 15 daqiqalik "o'chirish" amali bor → amal markazda `expired`, kampusga yetmaydi; yetsa ham kampus rad etadi (1- va 2-vazifa testlari).
2. Natija markazga yetmay qoladi va amal yana keladi → kampus qayta bajarmaydi, saqlangan natijani yuboradi (2-vazifa testi).
3. Markaz boshqa kampus yoki markazning o'z kompyuteri ID'sini ko'lamga qo'yadi → yaratishda 400, kampusga yetsa ham `rejected/scope_denied` (1- va 2-vazifa).
4. Kampus admini siyosatni o'zgartirgan, markaz eski versiyaga asoslangan siyosat yuboradi → `rejected/conflict`, kampus siyosati o'zgarmaydi (3-vazifa).
5. Kampus natijasi boshqa hub'ning amal ID'siga tegishli → markaz uni e'tiborsiz qoldiradi (1-vazifa).

---

### Task 1: Markaz — amal navbati, yaratish, yetkazish va natija qabuli

**Files:**
- Modify: `packages/contracts/src/api/v1/campus.ts`, `apps/api/src/db/schema.ts` (+ migratsiya), `apps/api/test/support/db.ts`, `apps/api/src/modules/campus/{campus.service,campus-admin.controller,campus-sync.controller}.ts`, maintenance worker (muddat)
- Create: `apps/api/src/modules/campus/campus-actions.service.ts`, `apps/api/test/campus-actions.test.ts`

**Interfaces — Produces:**

```ts
campusPowerPayloadSchema = z.strictObject({ type: powerActionTypeSchema, scope: /* powerScopeSchema faqat sites|rooms|devices */, confirmDeviceCount: z.int().min(0) })
campusBaselinePayloadSchema = z.strictObject({ siteId: z.uuid(), expectedVersion: z.int().min(1).nullable(), document: baselineDocumentSchema })
createCampusActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('power'), payload: campusPowerPayloadSchema }),
  z.strictObject({ kind: z.literal('baseline'), payload: campusBaselinePayloadSchema }) ])
campusActionSchema = { id, hubId, kind, payload, requestedBy: { id, name }, createdAt, expiresAt, deliveredAt, status: 'pending'|'delivered'|'done'|'failed'|'rejected'|'expired'|'cancelled', result: { code: string|null, summary: Record<string, unknown> } | null, updatedAt }
campusDeliveredActionSchema = { id, kind, payload, requestedBy: { id, name }, expiresAt }      // sync javobida
campusActionResultSchema = z.strictObject({ id: z.uuid(), status: z.enum(['done','failed','rejected','running']), code: z.string().max(100).nullable(), summary: z.record(z.string(), z.unknown()) })
campusSyncSchema += actionResults: z.array(campusActionResultSchema).max(100).default([])
campusSyncResultSchema += actions: z.array(campusDeliveredActionSchema).max(20)
campusSnapshotSchema.sites[] += baseline: z.strictObject({ version: int, document: baselineDocumentSchema }).nullable()
// Jadval: campus_actions (spec 4.2 ustunlari)
POST /api/v1/campus-hubs/:id/actions          → 201 campusAction (Idempotency-Key; audit campus.action_created)
GET  /api/v1/campus-hubs/:id/actions?limit=   → { actions: campusAction[] } (yangidan eskiga)
POST /api/v1/campus-hubs/:id/actions/:actionId/cancel → 200 (faqat pending; audit campus.action_cancelled)
```

- [ ] **Step 1: Testlar** (`campus-actions.test.ts`, markaz bitta app, kampus so'rovlari imzolash yordamchisi bilan):

```ts
test('org-wide IT admin queues a power action for devices in the campus snapshot')  // 201 pending, expiresAt = +10 min
test('scope ids outside the campus snapshot are rejected')                           // 400 validation_failed
test('several devices need the confirmed count from the snapshot')                   // 409 confirmation_required, keyin 201
test('stale or revoked campus cannot get actions')                                   // 409 campus_stale / campus_revoked
test('site IT admin and teacher cannot queue campus actions')                        // 403
test('sync response delivers pending actions once and marks them delivered')          // ikkinchi sync: natija yo'q → yana keladi
test('cancelled and expired actions are never delivered')                            // cancel → yo'q; now+10min+1s → expired, audit
test('action results update status and ignore other hubs’ action ids')
test('running results keep the action delivered until a terminal status')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-actions.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** Yetkazish va natija yozish `sync` tranzaksiyasi ichida; natija faqat `hub_id = so'rovchi hub` qatorlariga. Muddat maintenance tick'ida (`pending` → `expired`, audit bir marta, shartli update).
- [ ] **Step 4:** shu buyruq + `pnpm vitest run --project unit apps/api/test/campus-sync.test.ts apps/api/test/campus-pairing.test.ts` + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): queue campus actions on the central hub and deliver them through sync`.

---

### Task 2: Kampus — xizmat foydalanuvchisi, executor va quvvat amali

**Files:**
- Create: `apps/api/src/modules/campus/campus-executor.service.ts`, `apps/api/test/campus-executor.test.ts`
- Modify: `apps/api/src/cli/campus-join.ts`, `campus-link.service.ts` (snapshot `baseline`, natijalar), `campus-sync.worker.ts`, `schema.ts` (+ migratsiya: `campus_action_receipts`, `central_link.service_user_id`), `test/support/db.ts`

**Interfaces — Consumes:** Task 1 schema'lari. **Produces:**

```ts
class CampusExecutor { run(action: CampusDeliveredAction, now: number): Promise<CampusActionResult> }   // idempotent receipt orqali
ensureServiceUser(db, orgId): Promise<string>   // join'da va birinchi tick'da; parolsiz, kampus tashkiloti IT admini
// campus_action_receipts(id PK, received_at, status, code, summary jsonb, local_ref, reported_at)
```

- [ ] **Step 1: Testlar** (`campus-executor.test.ts`, ikki app: markaz + kampus, kampusda soxta DeviceManagement):

```ts
test('a power action from the central hub runs on the campus as the service user')   // kampusda power_actions qatori; audit details.centralActor
test('the result reaches the central hub and the action ends done')
test('the same action delivered twice runs once')
test('an expired action is rejected without running')                                 // expires_at < now - 30 s → rejected/expired
test('a scope id that is not on this campus is rejected')                              // rejected/scope_denied
test('a wrong confirmDeviceCount is rejected')                                         // rejected/confirmation_required
test('an unknown action kind is rejected')                                             // masalan kind 'lesson.command' → rejected/unsupported_action
test('the service user cannot log in')
test('a campus joined before this change gets the service user on its first tick')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-executor.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** Executor tekshiruvlari spec 4.3 tartibida; bajarish mavjud `PowerService.create` orqali xizmat foydalanuvchisining `RequestContext`i bilan (yangi quvvat yo'li yozilmaydi). Natija `running` bilan yuboriladi va quvvat amali tugaguncha `summary` yangilanadi, keyin `done`/`failed`. Kursor singari: natija faqat markaz `200` qaytargach `reported_at`.
- [ ] **Step 4:** shu buyruq + `pnpm vitest run --project unit apps/api` + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): campus hubs run power actions from the central hub`.

---

### Task 3: Bazaviy siyosat amali

**Files:** Modify `campus-executor.service.ts`, `campus-actions.service.ts` (yaratishda `siteId` snapshot'da va `expectedVersion` snapshot bilan mos), `apps/api/test/campus-executor.test.ts`, `apps/api/test/campus-actions.test.ts`

- [ ] **Step 1: Testlar:**

```ts
test('a baseline action replaces the campus site baseline with the central document')   // kampusda yangi versiya, audit details.centralActor
test('a stale expectedVersion is rejected and the campus baseline is unchanged')         // rejected/conflict
test('enabling app blocking needs the campus device count')                              // noto'g'ri son → rejected/confirmation_required
test('a baseline action for a site of another campus is rejected on creation')           // 400
test('the snapshot carries each site baseline version and document')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-executor.test.ts apps/api/test/campus-actions.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring** — mavjud `PolicyService.putBaseline(ctx, siteId, ifMatch, document, confirmDeviceCount)` orqali; `expectedVersion: null` faqat joriy versiya yo'q bo'lsa.
- [ ] **Step 4:** shu buyruq + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): campus hubs apply site baselines from the central hub`.

---

### Task 4: Panel — kampus amallari

**Files:** Create `apps/web/src/admin/campus-actions.tsx`, `apps/web/test/campus-actions.test.tsx`; modify `apps/web/src/admin/campuses-page.tsx`, `apps/web/src/i18n/strings.ts`

- [ ] **Step 1: Testlar:**

```ts
test('power action picks scope from the campus snapshot and confirms the device count')
test('baseline editor starts from the campus site document and sends expectedVersion')
test('actions list shows status and result summary and cancels a pending action')
test('actions are disabled for a stale or revoked campus with the reason shown')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/web/test/campus-actions.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring** (mavjud quvvat sahifasi tasdiq naqshi va bazaviy siyosat tahriri komponentlarini qayta ishlatib).
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web && pnpm typecheck && pnpm lint && pnpm build:web` → PASS.
- [ ] **Step 5: Commit** `feat(web): send power and baseline actions to a campus`.

---

### Task 5: Hujjatlar va to'liq tekshiruv

**Files:** Create `docs/adr/0024-campus-actions.md`; modify `infra/compose/README.md` (kampus amallari, clock-skew eslatmasiga 413 holati), roadmap (P3c 2-bo'lak bajarildi; 3-bo'lak — dastur tarqatish), `docs/adr/0023-campus-hubs.md` (havola).

- [ ] **Step 1: ADR 0024:** spec qarorlari, A yondashuvi, xizmat foydalanuvchisi va uning huquqlari, tekshiruv tartibi, muddat, qoldiq risklar (markaz CA kaliti o'g'irlansa kampus amallarni bajaradi; amal ≤ 60 s kechikadi; quvvat natijasi kampus quvvat moduli kabi `unknown` bo'lishi mumkin).
- [ ] **Step 2: To'liq tekshiruv:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e && pnpm test:e2e:web && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 3: Commit** `docs(adr): record central actions on campus hubs`.
