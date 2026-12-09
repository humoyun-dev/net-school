# P3c Kampus sinxronlash (1-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kampus hub'i markaziy hub'ga holat snapshot'i va audit tarixini imzolangan HTTPS bilan yuboradi; markaz ularni faqat o'qish uchun "Kampuslar" sahifasida eskirish belgisi bilan ko'rsatadi.

**Architecture:** Markazda yangi `campus` moduli: juftlash tokeni, kampus `claim`i (Ed25519 kalit), imzolangan `sync` (snapshot jsonb + audit nusxasi), ro'yxat/tafsilot/audit o'qish, bekor qilish. Kampusda `CENTRAL_URL`/`CENTRAL_CA_FILE`/`CAMPUS_KEY_FILE` sozlamasi, `netschool-admin campus-join` CLI va 60 s'lik sinxronlash worker'i. Markazning mavjud jadvallari va yozish yo'llariga tegilmaydi (spec §4 B).

**Tech Stack:** NestJS + Drizzle (PGlite/PostgreSQL), zod contracts, React panel, vitest.

**Spec:** [2026-12-09-p3c-campus-sync-design.md](../specs/2026-12-09-p3c-campus-sync-design.md)

## Global Constraints

- Hujjat va kod izohlari o'zbekcha; commit xabarlari inglizcha conventional commits, oxirida `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- CLAUDE.md: har yozuvda `organization_id` (markazda — markazning o'z tashkiloti); TLS fail-closed, `rejectUnauthorized: false` taqiqlangan; media (miniatura, ekran) DB/outbox/audit/snapshot'ga tushmaydi; repo'da maxfiy kalit yo'q.
- `standalone` hub (kampus sozlamasi yo'q) xatti-harakati o'zgarmaydi; mavjud testlar o'zgarishsiz o'tadi.
- Markazda kampus ma'lumoti uchun yozish yo'li yo'q (faqat `sync`); markazdan hech qanday amal yoki dars buyrug'i kampusga ketmaydi (1-bo'lak).
- Ulanish faqat kampus → markaz.
- Qat'iy qiymatlar: juftlash tokeni 24 soat, bir martalik; sinxronlash har 60 s va ishga tushganda; `STALE_MS = 180_000`; audit partiyasi ≤ 500 yozuv; audit kursori `(at, id)`, kampus faqat `at < now - 5 s` (`SETTLE_MS = 5_000`) yozuvlarni oladi; snapshot ≤ 5000 kompyuter, `sync` tanasi chegarasi 8 MiB (boshqa yo'llar o'zgarmaydi); imzo oynasi mavjud `SIGNATURE_WINDOW_MS` (30 s) va monoton timestamp.
- Ruxsat: kampus endpointlari (juftlash, ro'yxat, tafsilot, audit, bekor qilish) faqat butun tashkilot IT admini — `authorize` bilan tashkilot ko'lamida `site.create`; site IT admin, o'qituvchi, talaba — 403 `scope_denied`.
- Panel matnlari uz/ru/en (`apps/web/src/i18n/strings.ts`).
- Migratsiya: `schema.ts` → `cd apps/api && pnpm exec drizzle-kit generate`; yangi jadvallar `apps/api/test/support/db.ts` `TABLES`ga.

## Review Focus

1. Bekor qilingan hub yoki qayta yuborilgan (replay) imzoli so'rov → 401, hech narsa yozilmaydi (2-vazifa testi).
2. Audit yozuvlari kursor atrofida tartibsiz commit bo'ladi → hech biri yo'qolmaydi (`SETTLE_MS`, 3-vazifa testi).
3. Kampus uzoq oflayn bo'lib qaytadi, 500 dan ko'p audit → ketma-ket tick'larda partiyalab, takrorsiz yetadi (3-vazifa testi).
4. Ikki kampus bir xil site ID'ni da'vo qiladi yoki kampus site'i markazning o'z site'i bilan to'qnashadi → 409 `site_conflict`, oldingi ma'lumot buzilmaydi (2-vazifa testi).
5. Markaz CA'si noto'g'ri yoki sertifikat almashgan → sinxronlash yiqiladi, `central: stale`, ishonchsiz rejimga o'tilmaydi (3-vazifa testi).

---

### Task 1: Markaz — contracts, jadvallar, juftlash, claim, ro'yxat va bekor qilish

**Files:**
- Create: `packages/contracts/src/api/v1/campus.ts` (+ `index` eksporti), `apps/api/src/modules/campus/{campus.module,campus-admin.controller,campus-hub.controller,campus.service}.ts`, `apps/api/test/campus-pairing.test.ts`
- Modify: `apps/api/src/db/schema.ts` (+ migratsiya), `apps/api/test/support/db.ts` (`TABLES`), `apps/api/src/app.ts` (modul)

**Interfaces — Produces:**

```ts
// contracts/campus.ts
createCampusPairingSchema = z.strictObject({ name: z.string().trim().min(1).max(100) })
campusPairingSchema = { id, name, token /* faqat yaratishda */, expiresAt }
campusClaimSchema = z.strictObject({ token: z.string().min(20).max(200), publicKey: z.string() /* spki base64url, Ed25519 */ })
campusClaimResultSchema = { hubId: z.uuid(), organizationName: z.string() }
campusHubSchema = { id, name, claimedAt: ts | null, revokedAt: ts | null, lastSyncAt: ts | null, stale: boolean,
  devices: { total: int, online: int }, policyFailed: int }
// Jadvallar
campus_pairings(id, organization_id, name, token_hash, created_by, created_at, expires_at, used_at, hub_id)
campus_hubs(id, organization_id, name, public_key, last_signed_ts, created_by, claimed_at, revoked_at, revoked_by,
  last_sync_at, snapshot jsonb null, snapshot_at)
// Yo'llar
POST /api/v1/campus-hubs/pairings      → 201 campusPairing (audit campus.pairing_created)
POST /api/v1/campus/claim               → 201 campusClaimResult (PUBLIC_ROUTE; mavjud CLAIM_THROTTLE naqshi; audit campus.claimed)
GET  /api/v1/campus-hubs                → campusHub[]
POST /api/v1/campus-hubs/:id/revoke     → 200 campusHub (audit campus.revoked)
```

- [ ] **Step 1: Testlar** (`campus-pairing.test.ts`):

```ts
test('org-wide IT admin creates a pairing token shown once')    // 201, token bor; GET ro'yxatda token yo'q
test('site IT admin and teacher cannot manage campus hubs')       // pairings, list, revoke → 403 scope_denied
test('claim with a valid token returns the hub id once')          // 201 {hubId, organizationName}; ikkinchi claim shu token bilan → 401
test('expired token is rejected')                                 // now + 24 h + 1 s → 401
test('claim rejects a non-Ed25519 or malformed key')              // 400
test('revoked hub is listed with revokedAt')                      // revoke → 200, ro'yxatda revokedAt
test('stale is true before the first sync')                       // lastSyncAt null → stale true
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-pairing.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** Token: tasodifiy ≥ 32 bayt base64url, DB'da faqat SHA-256 hash; `used_at` shartli update bilan bir martalik (parallel claim'dan bittasi o'tadi). Kalit `parseDevicePublicKey` bilan. `stale = lastSyncAt == null || now - lastSyncAt > STALE_MS`. `devices`/`policyFailed` snapshot'dan (snapshot yo'q — 0).
- [ ] **Step 4:** shu buyruq + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): pair campus hubs with the central hub`.

---

### Task 2: Markaz — imzolangan sinxronlash qabuli, tafsilot va audit o'qish

**Files:**
- Create: `apps/api/src/modules/campus/{campus-sync.controller,campus-verifier}.ts`, `apps/api/test/campus-sync.test.ts`
- Modify: `contracts/campus.ts`, `schema.ts` (+ migratsiya), `test/support/db.ts`, `campus.module.ts`, `campus-admin.controller.ts`

**Interfaces — Consumes:** Task 1 jadvallari va `campusHubSchema`. **Produces:**

```ts
campusSnapshotSchema = z.strictObject({
  hubVersion: z.string().max(100), takenAt: ts,
  sites: z.array(z.strictObject({ id: z.uuid(), name })).max(100),
  rooms: z.array(z.strictObject({ id: z.uuid(), siteId: z.uuid(), name })).max(2000),
  devices: z.array(z.strictObject({ id: z.uuid(), siteId: z.uuid(), roomId: z.uuid().nullable(), hostname, os: z.string().nullable(),
    online: z.boolean(), lastSeenAt: ts.nullable(), helperVersion: z.string().nullable(),
    policy: z.strictObject({ applied: int, failed: int, unsupported: int, pending: int }).nullable() })).max(5000),
  activeLessons: z.int().min(0) })
campusAuditEventSchema = z.strictObject({ id: z.uuid(), siteId: z.uuid().nullable(), actorUserId: z.uuid().nullable(),
  action: z.string().max(100), targetType: z.string().max(100).nullable(), targetId: z.string().max(200).nullable(),
  result: z.enum(['allowed', 'denied', 'failed', 'succeeded']), correlationId: z.string().max(200),
  details: z.record(z.string(), z.unknown()), at: ts })
campusSyncSchema = z.strictObject({ snapshot: campusSnapshotSchema, audit: z.array(campusAuditEventSchema).max(500) })
campusSyncResultSchema = { auditCursor: z.strictObject({ at: ts, id: z.uuid() }).nullable() }
campusHubDetailSchema = campusHubSchema & { snapshot: campusSnapshotSchema | null, snapshotAt: ts | null }
// Jadvallar
campus_sites(site_id PK, hub_id, organization_id)                       // bitta writer: site bitta hub'niki
campus_audit_events(hub_id, id, organization_id, site_id, actor_user_id, action, target_type, target_id, result,
  correlation_id, details, at, received_at; PK (hub_id, id))
// Yo'llar
POST /api/v1/campus/sync          — sarlavhalar x-ns-hub-id, x-ns-timestamp, x-ns-signature; imzo kiritmasi mavjud
                                    deviceSigningInput(method, path, timestamp, rawBody) bilan bir xil; tana ≤ 8 MiB
GET  /api/v1/campus-hubs/:id      → campusHubDetail
GET  /api/v1/campus-hubs/:id/audit?before=<at>,<id>&limit=<1..200>  → { events: [...], next: cursor | null } (yangidan eskiga)
```

- [ ] **Step 1: Testlar** (`campus-sync.test.ts`; imzolash yordamchisi testda kampus kaliti bilan):

```ts
test('signed sync stores the snapshot and audit and returns the cursor')   // detail.snapshot == yuborilgan; cursor = partiyaning eng kattasi
test('a second sync replaces the snapshot')
test('the same audit batch twice is stored once')                          // campus_audit_events soni o'zgarmaydi
test('unsigned, stale-timestamp and replayed requests are rejected')       // 401; snapshot o'zgarmaydi
test('a revoked hub cannot sync')                                          // 401, hech narsa yozilmaydi
test('a site claimed by another hub is a conflict')                        // 409 site_conflict; birinchi hub ma'lumoti joyida
test('a campus site id equal to a central site is a conflict')             // 409 site_conflict
test('unknown fields in the snapshot are rejected')                        // masalan device.thumbnail → 400
test('a snapshot of 5000 devices is accepted')
test('audit is listed newest first with paging and needs org-wide admin')  // site IT admin → 403
test('stale turns true 180 s after the last sync')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-sync.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** `CampusVerifier` `DeviceVerifier` naqshi bo'yicha (bir xil `unauthenticated` xato, monoton `last_signed_ts` shartli update, bekor qilingan hub yo'q). Sinxronlash bitta tranzaksiya: `campus_sites` (boshqa hub'niki yoki markazning `sites`ida bor → `site_conflict`, hech narsa yozilmaydi), snapshot almashinadi, audit `on conflict do nothing`, `last_sync_at = now`. Audit nusxasi markazning `organization_id`si bilan. 8 MiB chegarasi faqat shu yo'lda.
- [ ] **Step 4:** shu buyruq + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): accept signed campus sync with snapshot and audit`.

---

### Task 3: Kampus — sozlama, `campus-join` CLI va sinxronlash worker'i

**Files:**
- Create: `apps/api/src/modules/campus/{campus-link.service,campus-sync.worker,central-client}.ts`, `apps/api/src/cli/campus-join.ts`, `apps/api/test/campus-link.test.ts`
- Modify: `apps/api/src/config/config.ts` (`campus?: { centralUrl: string; centralCa: string; keyFile: string } | null`; env `CENTRAL_URL`, `CENTRAL_CA_FILE`, `CAMPUS_KEY_FILE`), `apps/api/src/cli/run.ts` (+ USAGE), `schema.ts` (+ migratsiya), `test/support/db.ts`, health controller, `test/support/app.ts` (`campus` opsiyasi)

**Interfaces — Consumes:** Task 1 `POST /campus/claim`, Task 2 `POST /campus/sync` va schema'lar. **Produces:**

```ts
central_link(id = 1 /* yagona qator */, hub_id, joined_at, audit_cursor_at, audit_cursor_id, last_sync_at, last_error)
joinCentral(env, { token }): Promise<ExitCode>      // CLI: kalit yaratadi (keyFile, 0600), claim, central_link yozadi; qayta join → 1
class CampusSyncWorker { tick(now: number): Promise<'ok' | 'failed' | 'disabled'> }   // 60 s interval, xato boshqa workerlarni to'xtatmaydi
buildSnapshot(db, now): Promise<CampusSnapshot>     // 5000 tadan ko'p kompyuter — eng oxirgi faol 5000 ta, qolgani tashlanadi va last_error'ga yoziladi
// healthz: central: 'ok' | 'stale' | 'disabled'
```

- [ ] **Step 1: Testlar** (`campus-link.test.ts`; ikki `startTestApp`: markaz va `campus: { centralUrl: markaz.origin, centralCa: markaz.ca, keyFile: tmp }` bilan kampus, har biri o'z PGlite'i):

```ts
test('campus-join claims the hub and writes the key file with mode 0600')   // markaz ro'yxatida hub; ikkinchi join → exit 1
test('a sync tick pushes sites, rooms and devices to the central hub')     // markaz detail.snapshot.devices kampusdagi kompyuterlar
test('online and policy summary come from the campus state')               // heartbeat'li qurilma online true; receipt failed → policy.failed 1
test('audit reaches the central hub once and the cursor advances')
test('audit newer than 5 s is left for the next tick')                     // SETTLE_MS
test('more than 500 audit rows drain over several ticks without duplicates')
test('a wrong central CA fails the sync and health shows stale')           // boshqa CA → tick 'failed', healthz central 'stale', markazda hech narsa
test('a standalone hub reports central disabled and never syncs')
test('the snapshot never contains thumbnails or session data')            // kalitlar ro'yxati schema bilan aniq teng
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/campus-link.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** HTTPS mijozi faqat `centralCa` bilan (mavjud CA-pin naqshi, masalan MeshCentral yoki media mijozi), `rejectUnauthorized` o'zgartirilmaydi. Online qoidasi va siyosat xulosasi panel ishlatadigan mavjud xizmatlardan (qayta yozilmaydi). Kursor faqat markaz 200 qaytargandan keyin siljiydi. Maxfiy kalit faqat `keyFile`da; log'ga chiqmaydi.
- [ ] **Step 4:** shu buyruq + `pnpm vitest run --project unit apps/api` + `pnpm typecheck` → PASS (mavjud testlar o'zgarishsiz).
- [ ] **Step 5: Commit** `feat(api): campus hubs join and sync to the central hub`.

---

### Task 4: Panel — "Kampuslar" sahifasi (markaz)

**Files:**
- Create: `apps/web/src/admin/campuses-page.tsx`, `apps/web/test/campuses-page.test.tsx`
- Modify: `apps/web/src/app.tsx` (`/admin/campuses`), navigatsiya (sites sahifasi kabi faqat butun tashkilot IT admini), `apps/web/src/i18n/strings.ts`

**Interfaces — Consumes:** Task 1–2 yo'llari va schema'lari.

- [ ] **Step 1: Testlar:**

```ts
test('lists campuses with last sync time, stale badge and device counts')
test('creating a pairing shows the token once')                 // mavjud secret-once naqshi
test('campus detail shows sites, rooms and devices read-only')  // hech qanday amal tugmasi yo'q
test('campus audit pages to older entries')
test('revoke asks for confirmation')
test('the page is hidden for site IT admins')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/web/test/campuses-page.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring** (mavjud admin sahifalari komponentlari; eskirgan kampusda "holat HH:MM dagi" ko'rinadi; audit aktori markazda yo'q — "kampus foydalanuvchisi", `details`da ism bo'lsa o'sha).
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web && pnpm typecheck && pnpm lint && pnpm build:web` → PASS.
- [ ] **Step 5: Commit** `feat(web): campuses page for the central hub`.

---

### Task 5: Hujjatlar va to'liq tekshiruv

**Files:** Create `docs/adr/0023-campus-hubs.md`; modify `infra/compose/README.md` (kampus env va `CAMPUS_KEY_FILE` secret, `campus-join` qadami), roadmap (P3c holati: 1-bo'lak bajarildi, 2-bo'lak — markazdan amal), `docs/architecture/NETSCHOOL_ARCHITECTURE_v1.md` 3-bosqich bandiga havola.

- [ ] **Step 1: ADR 0023** (ADR 0007ni kengaytiradi): spec qarorlari, B yondashuvi sababi, ishonch modeli, nima ko'chadi/ko'chmaydi, 2-bo'lak rejasi (kampus markazdan imzolangan so'rovni tortadi va o'zi tekshiradi), qoldiq risklar (markazda kampus foydalanuvchi ismlari yo'q; snapshot 5000 kompyuter chegarasi; hub kaliti o'g'irlansa — revoke).
- [ ] **Step 2: Compose README** — ikki hub (markaz va kampus) o'rnatish ketma-ketligi.
- [ ] **Step 3: To'liq tekshiruv:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e && pnpm test:e2e:web && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 4: Commit** `docs(adr): record campus hubs syncing to the central hub`.
