# P2h Majburiy OS cheklovlari Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows kompyuterda `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` bazaviy qoidalari haqiqatan amal qiladi, IT admin lokal adminni standartga o'tkaza va dastur taqiqini vaqtincha olib tura oladi.

**Architecture:** Helper (Go, SYSTEM) P2c `PolicyAgent` ichida yangi `osrules.Engine`ni chaqiradi; hisob amallari va vaqtincha olib turish hub'da yangi jadvallar, `/device/helper/*` yo'llari va `lock-state` ishorasi orqali yetkaziladi. Panel mavjud preview/tasdiq naqshini qayta ishlatadi.

**Tech Stack:** Go (golang.org/x/sys), NestJS + Drizzle, zod, React, vitest.

**Spec:** [2026-12-04-p2h-os-restrictions-design.md](../specs/2026-12-04-p2h-os-restrictions-design.md) (egasi tasdiqlagan, 2026-12-04). Ikkalasini o'qing.

## Global Constraints

- Hujjat va kod izohlari o'zbekcha; commit xabarlari inglizcha conventional commits. Har commit oxirida `Co-Authored-By` qatori.
- CLAUDE.md qattiq qoidalari: har yozuvda `organization_id`/`site_id`; TLS tekshiruvi o'chirilmaydi; erkin skript/buyruq API'da yo'q; capability matrix'da dalilsiz `passed` yo'q.
- Helper kaliti faqat `/api/v1/device/helper/*` yo'llarida (ADR 0014).
- Huquq: yangi amallar mavjud `policy.manage` bilan; o'qituvchi va talaba — yo'q.
- Qoida amal qilmayotganda hech qachon `applied` yuborilmaydi.
- Receipt kodlari: `user_is_admin`, `no_user_yet`, `detect_failed`, `apply_failed`, `os_version`, `applocker_unavailable`, `existing_policy`, `domain_policy_conflict`, `suspended`.
- Hisob natija kodlari: `relogon_required`, `already_standard`, `not_local`, `builtin_account`, `no_other_admin`, `account_not_found`, `not_journaled`, `system_error`.
- Hisob amali muddati 24 soat. Vaqtincha olib turish 1–720 daqiqa. Ta'sir ≤30 s.
- Bir nechta qurilmali amalda `confirmDeviceCount` majburiy (`requireConfirmation`), 409 `confirmation_required`.
- Panel matnlari uz/ru/en (`apps/web/src/i18n/strings.ts`).
- Migratsiya: `schema.ts` → `pnpm exec drizzle-kit generate`; yangi jadval `apps/api/test/support/db.ts` `TABLES`ga qo'shiladi.
- Go: Windows'ga bog'liq bo'lmagan mantiq build tag'siz va soxta portlar bilan test qilinadi; `GOOS=windows GOARCH=amd64 go vet ./...` o'tadi.

## Review Focus

1. Admin hisob nomlari ro'yxati qolgan hamma lokal adminni o'z ichiga oladi → hech biri o'tkazilmaydi, hammasi `no_other_admin` (5-vazifa).
2. Helper amalni bajardi, natija hub'ga yetmadi, keyin o'sha `id` yana keldi → qayta bajarilmaydi, saqlangan natija yuboriladi (5-vazifa).
3. Laboratoriyada oldindan lokal AppLocker siyosati bor → unga tegilmaydi, `existing_policy` (7-vazifa).
4. IT admin kompyuterga kiradi → uning registry'siga oboi qulfi yozilmaydi, o'quvchining qulfi o'z hive'ida qoladi (3-vazifa).
5. Istisno paytida kompyuter oflayn reboot bo'ladi → keshdagi istisno tiklanmaydi, taqiq amalda (10-vazifa).

---

## Tartib va to'siq

1-vazifa (Home sinovi) **egasining mashinasida** bajariladi. 2–6-vazifalar unga bog'liq emas va parallel yurishi mumkin. **7–11-vazifalar 1-vazifa natijasi `ishlaydi` bo'lmaguncha boshlanmaydi** (spec §7); natija salbiy bo'lsa egasiga qaytiladi.

---

### Task 1: AppLocker sinovi (spike)

**Files:**
- Create: `scripts/poc/applocker/apply.ps1`, `scripts/poc/applocker/verify.ps1`, `scripts/poc/applocker/restore.ps1`, `scripts/poc/applocker/rules.xml`
- Create: `docs/poc/results/windows-x64-applocker-spike.md` (runbook va natija jadvali, barcha qator `pending`)

**Interfaces:**
- Produces: `rules.xml` — 7-vazifa shu qoidalarni qo'llaydi; natija hujjatida tanlangan qo'llash usuli.

- [ ] **Step 1: `rules.xml` yozing.** Kolleksiyalar `Exe`, `Msi`, `Script`, `Appx` — hammasi `EnforcementMode="Enabled"`, `Dll` sozlanmaydi.
  - `Exe`, `Script`: `S-1-1-0` ruxsat `%WINDIR%\*`, `%PROGRAMFILES%\*`; `S-1-5-32-544` ruxsat `*`.
  - `%WINDIR%` qoidasi istisnolari: `%WINDIR%\Temp\*`, `%WINDIR%\Tasks\*`, `%WINDIR%\tracing\*`, `%WINDIR%\Registration\CRMLog\*`, `%SYSTEM32%\Tasks\*`, `%SYSTEM32%\spool\drivers\color\*`, `%SYSTEM32%\spool\PRINTERS\*`, `%SYSTEM32%\spool\SERVERS\*`, `%SYSTEM32%\Microsoft\Crypto\RSA\MachineKeys\*`.
  - `Msi`: `S-1-1-0` ruxsat faqat `%WINDIR%\Installer\*`; adminlar `*`. Imzoga asoslangan standart ruxsat **yo'q**.
  - `Appx`: adminlar `*`; `S-1-1-0` uchun o'rnatilgan paketlarning publisher+name qoidalari (`apply.ps1` `Get-AppxPackage -AllUsers`dan yasaydi, versiya `*`).
- [ ] **Step 2: Skriptlar.** `apply.ps1` (admin): nashr va build'ni yozadi, effective siyosatni zaxiralaydi, bo'sh bo'lmasa to'xtaydi; qoidalarni `Set-AppLockerPolicy` bilan qo'llaydi (cmdlet yo'q bo'lsa xatoni to'liq yozadi); `sc.exe config appidsvc start= auto`, `sc.exe start appidsvc`. `verify.ps1` (standart o'quvchi): `whoami.exe` nusxasini `%TEMP%` va `%USERPROFILE%\Downloads`dan ishga tushiradi (kutilgan: bloklanadi), Program Files'dagi dastur ochiladi, oldindan o'rnatilgan Kalkulyator ochiladi. `restore.ps1`: hamma kolleksiya `NotConfigured` bilan **xizmat ishlab turganda** qo'llanadi, keyin xizmat avvalgi holatiga.
- [ ] **Step 3: Runbook.** Qatorlar: Pro va Home alohida; usul ishladi/yo'q (cmdlet; ishlamasa SYSTEM'da MDM bridge WMI `MDM_AppLocker_*`); qo'llashdan blokgacha soniyalar (kutilgan ≤30); `restore`dan keyin reboot'siz ochilish soniyalari; `existing_policy` aniqlash uchun bo'sh mashinada effective XML ko'rinishi; NetSchool Companion, MeshAgent, Chrome (Program Files) ishlaydi.
- [ ] **Step 4: Tekshiruv.** `pnpm lint` → o'tadi (PowerShell'ni mahalliy ishga tushirib bo'lmaydi; runbook'da shunday yozilsin).
- [ ] **Step 5: Commit** `chore(poc): AppLocker spike scripts and runbook for Windows Pro and Home`.
- [ ] **Step 6: To'xtang** va egasidan Home va Pro'da runbook natijasini so'rang.

---

### Task 2: Helper — konsol foydalanuvchisi, inventar va `os.standardUser`

**Files:**
- Modify: `packages/contracts/src/api/v1/helper.ts`, `packages/contracts/test/helper.test.ts`
- Modify: `native/helper/internal/hub/client.go` (`Status`), `internal/service/policy.go`, `internal/service/service.go`, `internal/service/run_windows.go`, `internal/service/baseline_windows.go`, `internal/layout/layout.go`
- Create: `native/helper/internal/hub/inventory.go`, `internal/accounts/accounts.go`, `internal/accounts/system_windows.go`, `internal/accounts/system_windows_test.go`, `internal/osrules/engine.go`, `internal/osrules/engine_test.go`

**Interfaces — Produces:**

```ts
// helper.ts
export const adminMemberSchema = z.object({ sid: z.string().regex(/^S-1-[0-9-]{1,180}$/), name: z.string().min(1).max(256),
  kind: z.enum(['local', 'domain', 'group']), enabled: z.boolean(), builtin: z.boolean() });
export const helperInventorySchema = z.object({ admins: z.array(adminMemberSchema).max(100),
  consoleUser: z.object({ sid: z.string(), name: z.string().max(256), admin: z.boolean() }).nullable(),
  domainJoined: z.boolean(), edition: z.string().max(64), build: z.int().min(0) });
// helperStatusSchema += inventory: helperInventorySchema.optional()
```

```go
// hub/inventory.go — JSON nomlari yuqoridagidek
type AdminMember struct{ SID, Name, Kind string; Enabled, Builtin bool }
type ConsoleUser struct{ SID, Name string; Admin bool }
type Inventory struct{ Admins []AdminMember; ConsoleUser *ConsoleUser; DomainJoined bool; Edition string; Build int }
// Status.Inventory *Inventory `json:"inventory,omitempty"` — service.report endi reflect.DeepEqual bilan solishtiradi.

// accounts
type System interface {
  Admins() ([]hub.AdminMember, error)
  Console(sessionID uint32) (hub.ConsoleUser, error) // admin: sessiya tokenidagi (linked token bilan) S-1-5-32-544, deny-only ham
  Host() (domainJoined bool, edition string, build int, err error)
}

// osrules
type Wallpaper interface { Lock(sid string) (changed bool, err error); Unlock(sid string) error; UnlockAll() error }
type AppBlock  interface { Apply() (hub.RuleResult, bool); Suspend() error; Restore() error }
type Deps struct { Wallpaper Wallpaper; AppBlock AppBlock; LoadState func() ([]byte, error); SaveState func([]byte) error }
func NewEngine(d Deps) *Engine
// console nil — hozir hech kim kirmagan. Natijada faqat yoqilgan qoidalar; ikkinchi qiymat — drift tuzatilgan kalitlar.
func (e *Engine) Apply(r hub.OSRules, console *hub.ConsoleUser, suspended bool) (map[string]hub.RuleResult, []string)

// service.PolicyDeps += OS func(r hub.OSRules, s Session, hasSession bool) (map[string]hub.RuleResult, []string)
// service.Deps += Inventory func(s Session, hasSession bool) (*hub.Inventory, error); InventoryInterval = 60 * time.Second
// layout.Paths += OSState (`helper\os-state.json`)
```

- [ ] **Step 1: Contract testi** `helper status accepts an optional inventory`: inventarsiz status o'tadi; `kind: 'robot'` rad etiladi; 101 ta admin rad etiladi.
- [ ] **Step 2: Engine testlari** (`engine_test.go`, `Deps` bo'sh yoki soxta):

```go
// TestStandardUserAppliedForNonAdmin: console{Admin:false} → rules["os.standardUser"] == {State: "applied"}
// TestStandardUserFailsForAdmin:      console{Admin:true}  → {failed, user_is_admin}
// TestNoUserYet:                      console nil, saqlangan holat yo'q → uchala yoqilgan qoida {failed, no_user_yet}
// TestLoggedOffKeepsLastResult:       console{Admin:false} keyin nil (yangi Engine, o'sha state) → {applied}
// TestDisabledRuleIsOmitted:          OSRules{} → bo'sh map
// TestMissingPortsAreUnsupported:     BlockAppInstall, LockWallpaper yoqilgan, portlar nil → {unsupported}
```

- [ ] **Step 3: Servis testlari** (`policy_test.go`, `service_test.go`): `OS` natijasi receipt'ga qo'shiladi; `OS` har Step'da emas, faqat qo'llash paytida chaqiriladi (60 Step, bitta sessiya → 1 marta + drift); sessiya SID'i o'zgarsa darhol qayta chaqiriladi; inventar o'zgarsa status qayta yuboriladi.
- [ ] **Step 4:** `go test ./...` (`native/helper`) → FAIL (yangi paketlar yo'q).
- [ ] **Step 5: Amalga oshiring.** `PolicyAgent.rules()`dagi `os.* → unsupported` bloki o'chiriladi; OS natijasi `Apply` blokida keshlanadi. `Console` xatosi → yoqilgan qoidalar `failed/detect_failed`.
- [ ] **Step 6:** `go test ./... && GOOS=windows GOARCH=amd64 go vet ./... && pnpm vitest run --project unit packages/contracts apps/api/test/device-helper.test.ts` → PASS.
- [ ] **Step 7: Windows testi** `system_windows_test.go`: joriy runner foydalanuvchisi `Admins()`da bor; `Host()` build > 0 (CI `helper-windows`da yuradi).
- [ ] **Step 8: Commit** `feat(helper): report local admins and enforce the standard user check`.

---

### Task 3: Helper — oboi qulfi

**Files:**
- Modify: `native/helper/internal/policy/journal.go`, `journal_test.go`
- Create: `internal/osrules/wallpaper.go`, `wallpaper_test.go`
- Modify: `internal/osrules/engine.go`, `engine_test.go`, `internal/service/run_windows.go`, `internal/install/install_windows.go` (`restoreLeftovers`)

**Interfaces — Produces:**

```go
// policy: Policy qiymatlar ro'yxatini oladi; NewPolicy xatti-harakati o'zgarmaydi.
func NewWallpaperPolicy(reg Registry, journalPath string) *Policy
func (p *Policy) Applied(userSID string) (bool, error) // hamma qiymat == 1
// osrules
func NewWallpaper(reg policy.Registry, dir string) Wallpaper // dir = layout.Paths.HelperData; jurnal: dir\wallpaper-<SID>.json
```

Qiymatlar (HKU, REG_DWORD 1): `…\Policies\ActiveDesktop\NoChangingWallPaper`, `…\Policies\System\NoDispBackgroundPage`, `…\Policies\Explorer\NoThemesTab` (`…` = `Software\Microsoft\Windows\CurrentVersion`).

- [ ] **Step 1: Testlar** (soxta registry mavjud `journal_test.go`dan):

```go
// TestWallpaperValuesDoNotOverlapLockValues: ikki ro'yxat kesishmaydi
// TestWallpaperJournalRejectsLockValue: wallpaper jurnaliga DisableTaskMgr yozilgan bo'lsa Restore rad etadi
// TestLockIsPerUser: Lock(A), Lock(B) → A va B qiymatlari ikkalasi ham turibdi
// TestAdminHiveNeverWritten: engine, console{SID:B, Admin:true} → B hive'iga yozuv yo'q, A qulfi turibdi, natija user_is_admin
// TestUserBecameAdminIsUnlocked: Lock(A), keyin console{SID:A, Admin:true} → A qiymatlari asliga qaytgan
// TestRuleOffUnlocksAll: LockWallpaper=false → hamma jurnal qaytariladi; yuklanmagan hive jurnalda qoladi va keyin qayta uriniladi
// TestDriftReported: qiymat o'chirilgan → qayta yoziladi, repaired == ["os.lockWallpaper"]
```

- [ ] **Step 2:** `go test ./internal/policy ./internal/osrules` → FAIL.
- [ ] **Step 3: Amalga oshiring.** `journalEntry.validate` ruxsat etilgan qiymatlarni `Policy`dan oladi. `applied` faqat `Applied(sid)` true bo'lsa, aks holda `failed/apply_failed`. SID fayl nomiga qo'shilishidan oldin `sidPattern` bilan tekshiriladi. `uninstall` hamma wallpaper jurnallarini qaytaradi.
- [ ] **Step 4:** `go test ./... && GOOS=windows GOARCH=amd64 go vet ./...` → PASS.
- [ ] **Step 5: Commit** `feat(helper): lock the wallpaper for standard users`.

---

### Task 4: Hub — hisob amallari

**Files:**
- Create: `packages/contracts/src/api/v1/accounts.ts` (+ `index.ts` eksporti), `apps/api/src/modules/accounts/{accounts.module,accounts.controller,device-accounts.controller,accounts.service}.ts`, `apps/api/test/account-actions.test.ts`
- Modify: `contracts/helper.ts`, `apps/api/src/db/schema.ts` (+ migratsiya `0016`), `test/support/db.ts`, `modules/power/power-scope.ts`, `modules/devices/presence.service.ts`, `modules/workers/{maintenance.worker,workers.module}.ts`, `src/app.ts` yoki modul ro'yxati, `test/device-helper.test.ts`, `test/maintenance.test.ts`

**Interfaces — Produces:**

```ts
// accounts.ts
accountActionTypeSchema = z.enum(['demote', 'restore'])
localAccountNameSchema  // trim, 1..104, `\ / @` taqiqlanadi
createAccountActionRequestSchema = z.strictObject({ type, scope: powerScopeSchema, accounts /* 1..10, registrsiz takrorsiz */, confirmDeviceCount: z.int().min(0).optional() })
previewAccountActionRequestSchema = z.strictObject({ type, scope, accounts })
accountPreviewSchema = { deviceCount, adminDevices, noOtherAdmin, offline, noInventory, remainingAdmins: { name, devices }[] }
accountInventorySchema = { accounts: { name, adminOnDevices }[], devicesTotal, devicesReporting }
accountResultSchema = z.strictObject({ account, outcome: z.enum(['done','failed']), code: <Global Constraints ro'yxati>.optional() })
accountActionSchema = { id, type, accounts, createdAt, expiresAt, targets: { deviceId, hostname, siteId, status: 'pending'|'done'|'failed'|'expired', reason: 'no_helper'|null, results, finishedAt }[] }
helperAccountActionSchema = { action: { id, type, accounts } | null }
helperAccountResultSchema = z.strictObject({ results: z.array(accountResultSchema).max(10) })
// helperLockStateSchema += accountAction: z.uuid().nullable()
```

```ts
// power-scope.ts: authorizeScope(db, access, ctx, scope, on, action: 'power.manage' | 'policy.manage' = 'power.manage')
export const ACCOUNT_ACTION_TTL_MS = 24 * 60 * 60_000;
class AccountsService { expireDue(now: number): Promise<number> }
// MaintenanceWorker.tick natijasiga expiredAccountTargets qo'shiladi
```

Jadvallar: `account_actions(id, organization_id, type, accounts jsonb, scope jsonb, site_ids jsonb, requested_by, created_at, expires_at)`; `account_action_targets(action_id, device_id, organization_id, site_id, status, reason, results jsonb default [], finished_at, updated_at)`, PK `(action_id, device_id)`, FK naqshi `power_action_targets` kabi.

Yo'llar: `GET /api/v1/account-actions/inventory?siteId=`, `POST /api/v1/account-actions/preview` (200), `POST /api/v1/account-actions` (`Idempotency-Key`, 202), `GET /api/v1/account-actions`, `GET /api/v1/account-actions/:id`; `GET /api/v1/device/helper/account-action`, `PUT /api/v1/device/helper/account-action/:id/result` (204). Hammasi `policy.manage`. Offline: `helper_status_at` 90 s dan eski.

- [ ] **Step 1: Testlar** `account-actions.test.ts`:

```ts
test('it_support demotes accounts only in their own site')            // o'z site 202; boshqa site va organization 403 + audit
test('teacher cannot preview, create or read inventory')               // 403
test('more than one device needs the exact confirmDeviceCount')        // 409 confirmation_required
test('same Idempotency-Key creates one action')
test('a device without a helper key fails with no_helper')
test('lock-state hints the oldest pending action and the helper fetches it')
test('helper result marks the target done and writes account.result audit')
test('a failed account makes the target failed')
test('a second result for a finished target is ignored with 204')
test('another device cannot report a result')                          // 403
test('an undelivered action expires after 24 hours')                   // tick(now + ACCOUNT_ACTION_TTL_MS) → expired, lock-state null
test('a result arriving after expiry still records what happened')     // expired → done
test('preview counts devices where no other local admin remains')      // inventar: {student admin}, {student + itadmin} → noOtherAdmin 1
test('account names with a domain separator are rejected')             // 'DOM\\x' → 400
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/account-actions.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** Targetlar ko'lamdagi barcha retired bo'lmagan qurilmalar; `requireConfirmation(targets.length, …)`; audit `account.request` (so'rov bilan bir tranzaksiyada) va `account.result`.
- [ ] **Step 4:** `pnpm vitest run --project unit apps/api packages/contracts && pnpm typecheck` → PASS (`lock-state` `toEqual` testlari yangi maydon bilan yangilanadi).
- [ ] **Step 5: Commit** `feat(api): confirmed local account demote and restore actions`.

---

### Task 5: Helper — hisob amalini bajarish

**Files:**
- Create: `internal/accounts/actions.go`, `actions_test.go`, `internal/hub/account.go`, `account_test.go`, `internal/service/account.go`, `account_test.go`
- Modify: `internal/accounts/{accounts,system_windows,system_windows_test}.go`, `internal/hub/client.go` (`LockState`), `internal/service/{service,run_windows}.go`, `internal/install/install_windows.go`, `internal/layout/layout.go` (`AccountsJournal` = `helper\accounts-journal.json`)

**Interfaces — Consumes:** 2-vazifa `accounts.System`; 4-vazifa yo'llari. **Produces:**

```go
// accounts.System +=
//   Lookup(name string) (hub.AdminMember, bool, error); AddUser(sid string) error; AddAdmin(sid string) error; RemoveAdmin(sid string) error
type hub.AccountAction struct{ ID, Type string; Accounts []string }
type hub.AccountResult struct{ Account, Outcome, Code string }
func (c *Client) AccountAction(ctx context.Context) (*hub.AccountAction, error)
func (c *Client) ReportAccountResult(ctx context.Context, id string, r []hub.AccountResult) error
// hub.LockState += AccountAction *string `json:"accountAction"`
func accounts.Execute(sys System, j *Journal, a hub.AccountAction, consoleSID string) []hub.AccountResult
func service.NewAccountAgent(d AccountDeps) *AccountAgent
func (a *AccountAgent) Hint(id *string)
func (a *AccountAgent) Step(ctx context.Context, now time.Duration, consoleSID string) (executed bool) // true → inventar darhol yangilanadi
```

- [ ] **Step 1: Testlar** (soxta `System`):

```go
// TestDemoteAddsUsersThenRemovesAdmin: chaqiruv tartibi [AddUser, jurnal saqlash, RemoveAdmin]
// TestDemoteRefusesWhenNoOtherLocalAdmin: adminlar {student, teacher, Administrator(disabled,builtin)}, targets [student, teacher] → ikkalasi no_other_admin, RemoveAdmin chaqirilmaydi
// TestDomainAdminDoesNotCountAsOtherAdmin: {student(local), DOM-admins(group)} → no_other_admin
// TestBuiltinAndDomainTargetsAreRefused: builtin_account; not_local
// TestUnknownAndStandardAccounts: account_not_found; lokal, lekin admin emas → done/already_standard
// TestConsoleUserNeedsRelogon: demoted SID == consoleSID → done/relogon_required
// TestNameMatchIsCaseInsensitive
// TestRestoreOnlyJournaled: jurnalda yo'q → not_journaled; bor → AddAdmin, jurnaldan o'chadi
// TestRemoveFailureIsReported: RemoveAdmin xatosi → failed/system_error, jurnal yozuvi qoladi
// TestRedeliveredActionIsNotRepeated: Report yiqildi, o'sha id yana → Execute 1 marta, Report qayta (30 s dan keyin)
// TestRejectedReportStops: StatusError 403 → qayta yuborilmaydi
// TestParseAccountAction: noma'lum type, bo'sh yoki `\`li nom → xato
```

- [ ] **Step 2:** `go test ./internal/accounts ./internal/hub ./internal/service` → FAIL.
- [ ] **Step 3: Amalga oshiring.** Jurnal: `{demoted: [{sid,name}], processed: [{id, results, reported}]}` (oxirgi 50 ta). Guruhlar SID bilan (`S-1-5-32-544`, `S-1-5-32-545`), nom bilan emas (lokalizatsiya). `uninstall`: o'tkazilgan hisoblarni chiqaradi va jurnal bo'sh bo'lmasa `HelperData`da faqat shu faylni qoldiradi (kalit va boshqalar o'chadi).
- [ ] **Step 4: Windows testi** (`system_windows_test.go`, faqat elevated, `t.Cleanup` bilan o'chirish): vaqtinchalik lokal admin yaratiladi → demote → Administrators'da yo'q, Users'da bor → restore → qaytdi; barcha yoqilgan lokal adminlar nishon qilinsa hech narsa o'zgarmaydi. Uninstall testi: jurnal bo'lsa fayl qoladi.
- [ ] **Step 5:** `go test ./... && GOOS=windows GOARCH=amd64 go vet ./...` → PASS.
- [ ] **Step 6: Commit** `feat(helper): demote and restore local administrators on confirmed actions`.

---

### Task 6: Panel — OS holati va "Hisoblar"

**Files:**
- Create: `apps/web/src/accounts/accounts-page.tsx`, `apps/web/test/accounts-page.test.tsx`
- Modify: `apps/web/src/app.tsx` (`/accounts`), `layout/` navigatsiya, `classroom/use-policy-status.ts` va undan foydalanuvchi komponent, `i18n/strings.ts`

**Interfaces — Consumes:** 4-vazifa schema va yo'llari; `power/scope-picker.tsx`, `api/intent.ts`, `RequireRole anyOf={['school_admin','it_support']}`.

- [ ] **Step 1: Testlar:**

```tsx
test('account names are picked from the inventory')                 // erkin matn maydoni yo'q
test('preview shows devices without another admin before confirm')  // noOtherAdmin soni va remainingAdmins nomlari ko'rinadi
test('confirm sends confirmDeviceCount and one Idempotency-Key')    // tarmoq xatosidan keyin o'sha key
test('changed device count reopens the preview')                    // 409 confirmation_required
test('target results show the reason text')                         // no_other_admin, relogon_required matni
test('device policy status explains os rule codes')                 // user_is_admin → tarjima qilingan matn
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/web/test/accounts-page.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring**; har Global Constraints kodi uchun uz/ru/en `policy.code.<code>` / `account.code.<code>`.
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web && pnpm typecheck && pnpm lint && pnpm build:web` → PASS.
- [ ] **Step 5: Commit** `feat(web): local accounts page and OS rule status reasons`.

---

### Task 7: Helper — AppLocker (`os.blockAppInstall`) — MDM bridge orqali

Spike natijasi (2026-12-08, Windows 11 Home 26300, [natija](../../poc/results/windows-x64-applocker-spike.md)): Home'da AppLocker cmdlet'lari yo'q; MDM bridge WMI (`root\cimv2\mdm\dmmap`) SYSTEM sifatida EXE qoidasini qo'ydi, o'quvchida `Downloads`dagi exe bloklandi, olib tashlangach reboot'siz ochildi. `Msi`, `Script`, `StoreApps` klasslari bor, lekin sinalmagan; Pro sinalmagan. Shuning uchun **bitta usul — MDM bridge — ikkala nashrda**; cmdlet yo'li yozilmaydi.

**Files:**
- Create: `internal/applocker/{rules.go,rules_test.go,block.go,block_test.go,system_windows.go,system_windows_test.go}` (+ qoidalar manbai paket ichida)
- Modify: `internal/service/baseline_windows.go` (AppBlock porti ulanadi), `internal/install/install_windows.go` (`restoreLeftovers` → `Restore`), `internal/layout/layout.go` (`AppLockerJournal`, `AppxSnapshot`)

**Qat'iy qiymatlar:**
- Kolleksiyalar (CIM klassi → `InstanceID`): `MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03` → `EXE`; `MDM_AppLocker_MSI03` → `MSI`; `MDM_AppLocker_Script03` → `Script`; `MDM_AppLocker_ApplicationLaunchRestrictions01_StoreApps03` → `StoreApps`. `DLL` qo'yilmaydi.
- Bizning `ParentID`: `./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchool`. Boshqa `ParentID`li har AppLocker yozuvi — begona.
- `Policy` xususiyati: bitta `<RuleCollection>` XML, HTML-encode qilingan (spike: `[System.Net.WebUtility]::HtmlEncode(...)`). Encode Go'da qilinadi.
- Qoidalar `scripts/poc/applocker/rules.xml`ning hozirgi holati bilan bir xil (GUID'lar qat'iy — "bizniki"ni shular bilan taniymiz). `Appx` → `StoreApps`: adminlar `*` + har o'rnatilgan paket (`Get-AppxPackage -AllUsers`, `Publisher` va `Name` bo'sh emas, takrorsiz) uchun Everyone publisher+name qoidasi, versiya `*` (`apply.ps1` mantig'i). Paketlar ro'yxati bo'sh bo'lsa hech narsa yozilmaydi (Start menyu yopilib qolmasin).
- Minimal build: 19041 (Windows 10 2004); kichigi `unsupported/os_version`.

**Interfaces — Consumes:** `osrules.AppBlock` (`Apply() (hub.RuleResult, bool)`, `Suspend() error`, `Restore() error` — o'zgarmaydi). **Produces:**

```go
type Package struct{ Publisher, Name string }
type Instance struct{ Class, ParentID, InstanceID, Policy string }
func Collections(appx []Package) map[string]string // InstanceID → RuleCollection XML (encode'dan oldin)
type System interface {
  Build() (int, error)
  DomainJoined() (bool, error)
  SrpV2Rules() (bool, error)              // HKLM\SOFTWARE\Policies\Microsoft\Windows\SrpV2 ostida qoida bormi (lokal yoki GPO)
  Instances() ([]Instance, error)         // 4 klassdagi hamma yozuv
  Write(instanceID, policyXML string) error // bizning ParentID ostida yaratadi yoki almashtiradi
  RemoveOurs() error
  PolicyFiles() (int, error)              // %WINDIR%\System32\AppLocker\MDM ichidagi fayllar soni
  Packages() ([]Package, error)
  Service() (startType uint32, running bool, err error); StartService() error; RestoreService(startType uint32) error
}
func New(sys System, journalPath, snapshotPath string, now func() time.Time) *Block // osrules.AppBlock
```

**Qarorlar:**
- `applied` (spec 5.1 "effective"): o'qib olingan bizning 4 yozuv yozilgani bilan teng, `PolicyFiles() > 0` va `AppIDSvc` ishlayapti. Biror sharti yo'q — `failed/applocker_unavailable`.
- Begona siyosat: boshqa `ParentID`li AppLocker yozuvi yoki `SrpV2` qoidasi → `failed/existing_policy` (domen + `SrpV2` → `domain_policy_conflict`); hech narsaga tegilmaydi. Jurnalda biz hali hech narsa yozmagan bo'lsak, `PolicyFiles() > 0` ham begona.
- Jurnal (avvalgi start turi, yozilgan kolleksiyalar) birinchi `Write`dan **oldin** diskka tushadi. Xizmat: start turi `Automatic` va ishga tushiriladi (`x/sys/windows/svc/mgr`, SYSTEM).
- `Restore`: `RemoveOurs`, keyin `RestoreService(avvalgi)` — **best effort**: spike'da `AppIDSvc` start turini qaytarish admin'ga ham, SYSTEM vazifasiga ham rad etildi. Xato logga yoziladi, `Restore` yiqilmaydi, jurnalda qoladi; `mgr` rad etsa registry `Start` qiymati sinab ko'riladi. Spec 5.2 dan chetlanish — ADR 0017ga.
- Barqaror holatda `Instances()` (PowerShell) ko'pi bilan 5 daqiqada bir marta; kolleksiyalar o'zgarsa (yangi qo'llash, `Suspend`dan qaytish) darhol. Drift topilsa qayta yoziladi, `changed == true`.
- Windows porti: CIM uchun `%WINDIR%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive` (mutlaq yo'l), skript matni Go'da qat'iy, hub'dan kelgan hech narsa skriptga tushmaydi. Ma'lumot (encode qilingan XML) helper'ning ACL'li katalogidagi fayl orqali, natija JSON. Skriptda faqat cmdlet'lar (`New-CimInstance`, `Get-CimInstance`, `Remove-CimInstance`, `Get-AppxPackage`, `ConvertTo-Json`), .NET chaqiruvlari yo'q: `Script` kolleksiyasi amalda bo'lganda ConstrainedLanguage'da ham olib tashlash ishlashi kerak. Har chaqiruvga timeout. Yangi Go bog'liqligi yo'q.

- [ ] **Step 1: Testlar** (soxta `System`):

```go
// TestCollections: EXE, MSI, Script, StoreApps — hammasi Enabled; Msi'da S-1-1-0 uchun faqat %WINDIR%\Installer\*; rules.xml'dagi har istisno va GUID bor; publisher XML-escape qilinadi; StoreApps'da har paketga qoida
// TestOldBuildUnsupported: build 18363 → {unsupported, os_version}, Write chaqirilmaydi
// TestForeignInstanceUntouched: boshqa ParentID'li yozuv → {failed, existing_policy}, Write chaqirilmaydi
// TestSrpV2Rules: domensiz → existing_policy; domen → domain_policy_conflict; Write chaqirilmaydi
// TestFilesBeforeFirstWriteAreForeign: jurnal bo'sh, PolicyFiles 3 → existing_policy
// TestEmptyPackagesWritesNothing: Packages() bo'sh → {failed, applocker_unavailable}, Write chaqirilmaydi
// TestAppliedOnlyWhenReadBackFilesAndServiceRunning: yozuv o'qilmadi / fayl 0 / xizmat to'xtagan → {failed, applocker_unavailable}
// TestJournalWrittenBeforeFirstWrite
// TestDriftReapplied: bizning yozuv yo'qoldi → qayta yoziladi, changed == true
// TestSteadyStateReadsAtMostEveryFiveMinutes: ikkinchi Apply 1 daqiqada → Instances chaqirilmaydi; 6 daqiqada → chaqiriladi
// TestAppxSnapshotSurvivesSuspend: Apply, Suspend, yangi paket, Apply → yangi paket qoidalarda yo'q
// TestRestoreRemovesOursAndServiceErrorIsNotFatal: RemoveOurs; RestoreService xatosi → Restore nil, log; snapshot o'chadi
// TestRestoreWithoutJournalDoesNothing
```

- [ ] **Step 2:** `go test ./internal/applocker` → FAIL.
- [ ] **Step 3: Amalga oshiring**; `uninstall` `Restore()` chaqiradi; yiqilsa jurnallar saqlanadi (mavjud `restoreLeftovers` naqshi). Engine: admin konsol → qoidalar qo'llanadi, natija `user_is_admin` (mavjud).
- [ ] **Step 4: Windows testi** (`system_windows_test.go`, CI runner): `Collections` natijasi bitta `AppLockerPolicy`ga yig'ilib `Test-AppLockerPolicy` bilan: `%TEMP%\x.exe` Everyone uchun rad, `%ProgramFiles%` ruxsat. MDM yozish/olib tashlash CI'da sinalmaydi (Server runner isbot emas; skip dalil emas) — u laptop sinovida.
- [ ] **Step 5:** `go test ./... && GOOS=windows GOARCH=amd64 go vet ./...` → PASS.
- [ ] **Step 6: Commit** `feat(helper): block app installs for standard users with AppLocker`.

---

### Task 8: Dastur taqiqini yoqishda tasdiq — 1-vazifadan keyin

**Files:** Modify `apps/api/src/modules/policy/{policy.controller,policy.service}.ts`, `apps/api/test/policy-baseline.test.ts`, `packages/contracts/src/api/v1/policy.ts`, `apps/web/src/policies/policies-page.tsx`, `apps/web/test/policies-page.test.tsx`, `i18n/strings.ts`

**Interfaces — Produces:** `GET /api/v1/policies/baseline/impact?siteId=` → `{ deviceCount }` (`policy.manage`); `PUT …/baseline` va `POST …/restore` `?confirmDeviceCount=N`. Talab faqat joriy ko'lam versiyasida `os.blockAppInstall` true emas, yangisida true bo'lganda.

- [ ] **Step 1: Testlar:** `enabling app blocking needs the device count` (2 qurilma: parametrsiz 409 `confirmation_required`, `=2` 201); `keeping it enabled needs no confirmation`; `restoring a version that enables it needs confirmation`; `site scope counts only that site, without retired devices`; panel: `saving with app blocking asks to confirm the device count`.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/policy-baseline.test.ts apps/web/test/policies-page.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring** (`requireConfirmation` qayta ishlatiladi; tekshiruv `createVersion`dan oldin).
- [ ] **Step 4:** o'sha buyruq + `pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api,web): confirm the device count before enabling app blocking`.

---

### Task 9: Hub — vaqtincha olib turish — 1-vazifadan keyin

**Files:**
- Create: `apps/api/src/modules/policy/{suspension.controller,suspension.service}.ts`, `apps/api/test/app-block-suspension.test.ts`
- Modify: `contracts/{policy,helper}.ts`, `db/schema.ts` (+ drizzle-kit migratsiyasi, raqamini o'zi tanlaydi), `test/support/db.ts`, `policy.module.ts`, `policy-delivery.service.ts`, `presence.service.ts`, `maintenance.worker.ts`, `device-helper.test.ts`, `policy-device.test.ts`

**Interfaces — Produces:**

```ts
createAppBlockSuspensionSchema = z.strictObject({ scope /* faqat rooms | devices */, minutes: z.int().min(1).max(720), confirmDeviceCount })
appBlockSuspensionSchema = { id, siteId, scope, createdBy, createdAt, endsAt, cancelledAt: ts | null, deviceCount }
// helperPolicySchema += appBlockSuspension: { id, remainingSeconds: 1..43200 } | null
// helperLockStateSchema += appBlockSuspension: z.uuid().nullable()
// policyStatus.devices[] += suspendedUntil: ts | null
```

Jadvallar: `app_block_suspensions(id, organization_id, site_id, scope jsonb, created_by, created_at, ends_at, cancelled_at, cancelled_by, expiry_audited_at)`, `app_block_suspension_devices(suspension_id, device_id, organization_id, site_id)`. Yo'llar: `POST` (`Idempotency-Key`, 201), `GET ?siteId=`, `POST /:id/cancel` — `/api/v1/policies/app-block-suspensions`. Bir nechta faol istisnoda qurilmaga eng kech tugaydigani beriladi.

- [ ] **Step 1: Testlar:**

```ts
test('IT admin suspends app blocking for a room')                  // lock-state id, helper policy remainingSeconds == 3600
test('teacher cannot suspend')                                     // 403
test('minutes above 720 and organization scope are rejected')      // 400
test('rooms from two sites are rejected')                          // 400
test('empty scope is a conflict and several devices need confirmation')
test('a device outside the scope is not suspended')
test('suspension ends by time')                                    // now + 61 min → ikkalasi null
test('cancel removes the hint immediately and is audited')
test('with overlapping suspensions the later end wins, cancelling it falls back to the other')
test('expiry is audited once')                                     // ikki tick → bitta policy.app_block_expired
test('policy status exposes suspendedUntil')
```

- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/app-block-suspension.test.ts` → FAIL.
- [ ] **Step 3: Amalga oshiring.** `authorizeScope(..., 'policy.manage')`; qurilmalar yaratishda materializatsiya qilinadi; `remainingSeconds = ceil((endsAt - now)/1000)`; baseline hujjati va hash o'zgarmaydi. Audit: `policy.app_block_suspended`, `policy.app_block_resumed`, `policy.app_block_expired`.
- [ ] **Step 4:** `pnpm vitest run --project unit apps/api packages/contracts && pnpm typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(api): temporary app block suspensions`.

---

### Task 10: Helper — istisno lease'i — 7 va 9-vazifalardan keyin

**Files:** Modify `internal/hub/{policy,client}.go`, `policy_test.go`, `internal/service/{policy,service}.go`, `policy_test.go`, `internal/osrules/engine.go`, `engine_test.go`

**Interfaces — Produces:** `hub.Suspension{ID string; RemainingSeconds int}`; `BaselinePolicy.Suspension *Suspension`; `LockState.AppBlockSuspension *string`; `PolicyAgent.Hint(rev *hub.Revision, suspension *string)`.

- [ ] **Step 1: Testlar:**

```go
// TestSuspensionAppliesFromLiveFetch: Engine.Apply suspended=true → AppBlock.Suspend, natija {failed, suspended}
// TestSuspensionExpiresOnMonotonicClockOffline: Fetch xato bera boshlaydi; RemainingSeconds o'tgach suspended=false
// TestCachedSuspensionIsIgnoredAfterRestart: keshda suspension bor, Fetch xato → suspended=false
// TestNilHintCancelsImmediately: Hint(rev, nil) → keyingi Step'da suspended=false, fetch kutilmaydi
// TestNewHintFetches: id o'zgardi → darhol Fetch
// TestRemainingOutOfRangeRejected: 0 yoki 43201 → parse xatosi
```

- [ ] **Step 2:** `go test ./internal/hub ./internal/service ./internal/osrules` → FAIL.
- [ ] **Step 3: Amalga oshiring**: muddat `Clock.Uptime()` bilan; o'zgarishda `nextApply = now`; `Suspend()` yiqilsa natija `failed/apply_failed`.
- [ ] **Step 4:** `go test ./... && GOOS=windows GOARCH=amd64 go vet ./...` → PASS.
- [ ] **Step 5: Commit** `feat(helper): lease based app block suspension`.

---

### Task 11: Panel — vaqtincha olib turish — 9-vazifadan keyin

**Files:** Create `apps/web/src/policies/suspensions.tsx`, `apps/web/test/suspensions.test.tsx`; modify `policies-page.tsx`, qurilma holati komponenti, `i18n/strings.ts`

- [ ] **Step 1: Testlar:** `creating a suspension requires scope, duration and confirmation`; `duration is limited to 12 hours`; `active suspensions can be cancelled early`; `suspended device shows the end time` ("vaqtincha olib turilgan, HH:MM gacha", `applied` emas).
- [ ] **Step 2:** `pnpm vitest run --project unit apps/web/test/suspensions.test.tsx` → FAIL.
- [ ] **Step 3: Amalga oshiring** (`scope-picker` faqat xona/qurilma; muddat tanlovi 45 daqiqa, 90 daqiqa, 4 soat, 12 soat va qo'lda daqiqa).
- [ ] **Step 4:** `pnpm vitest run --project unit apps/web && pnpm typecheck && pnpm lint && pnpm build:web` → PASS.
- [ ] **Step 5: Commit** `feat(web): suspend app blocking for a room or devices`.

---

### Task 12: Hujjatlar va yakuniy tekshiruv

**Files:** Create `docs/adr/0017-os-restrictions.md`, `docs/poc/results/windows-x64-p2h-manual.md`; modify roadmap (P2h holati), `docs/poc/risks.md` (#17–#19), `docs/poc/capability-matrix.md`, `native/helper` README bo'lsa unga uninstall xatti-harakati

- [ ] **Step 1: ADR 0017:** spec qarorlari, spike natijasi, qoldiq risklar (parolni tekshirib bo'lmaydi; ochiq dasturlar yopilmaydi; AppLocker yo'l istisnolari ro'yxati to'liqligi isbotlanmagan).
- [ ] **Step 2: Qo'lda runbook** (hamma qator `pending`): standart va admin o'quvchi; Pro va Home; domen kompyuteri bo'lmasa `not_tested`; Downloads'dagi installer, portable brauzer, oboi o'zgartirish, demote/restore, istisno va oflayn tugashi, uninstall.
- [ ] **Step 3: To'liq tekshiruv:** `pnpm test && pnpm typecheck && pnpm lint && pnpm test:e2e && pnpm test:e2e:web && node scripts/poc/matrix.mjs` va `go test ./...` → hammasi PASS. Matrix'da yangi `passed` yo'q.
- [ ] **Step 4: Commit** `docs(adr): record P2h OS restrictions and manual acceptance runbook`.

---

## Ijro eslatmalari (2026-12-05)

1–6-vazifalar va yakuniy review tuzatishlari bajarildi. 7–11 spike natijasini kutadi, 12 ulardan keyin. Qolgan vazifalar uchun majburiy:

- **7-vazifa:** AppLocker qoidalari manbai `scripts/poc/applocker/rules.xml`ning hozirgi holati: `%SYSTEM32%\com\dmp\*` va `%SYSTEM32%\FxsTmp\*` istisnolari qo'shilgan (rejadagi ro'yxatda yo'q edi). `engine` `AppBlock.Apply`ni hech kim kirmaganda ham chaqiradi, qoida o'chsa `Restore`. DC yoki sekin chaqiruvlar `Step` goroutine'iga qaytarilmaydi.
- **8-vazifa:** `os.blockAppInstall`ni allaqachon yoqqan tashkilot 7-vazifa helper'i chiqishi bilan tasdiqsiz AppLocker oladi (spec §5.1 buzilardi). Majburlash birinchi marta mumkin bo'lgan paytda allaqachon yoqilgan siyosat ham tasdiq talab qilishi, yoki belgi shu paytgacha o'chiq/ogohlantirishli bo'lishi shart.
- **10-vazifa:** `service.PolicyDeps.OS`ga `suspended bool` qo'shiladi. Istisnoni olib tashlash "drift tuzatildi" deb hisoblanmasin. `blockAppInstall` natija ustuvorligi: `suspended`, keyin AppBlock kodi, keyin `user_is_admin`/`no_user_yet`/`detect_failed`, keyin `applied`.
- **12-vazifa runbook:** uninstall o'quvchilar tizimdan chiqqan paytda; domen roaming profillari oboi qulfini jurnalsiz mashinaga olib o'tishi mumkin; domen kompyuteri tarmoqdan uzilgan holda bloklash kechikishini o'lchash; vaqtinchalik (`.bak`) profil; `helper-windows` CI log'ida haqiqiy hisob testlari ishlaganini tekshirish.
