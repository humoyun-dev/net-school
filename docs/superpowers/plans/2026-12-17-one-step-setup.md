# Bitta buyruq bilan o'rnatish (`setup.cmd`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows kompyuterni bitta `setup.cmd` buyrug'i bilan NetSchool'ga tayyorlash: hub CA, ro'yxatdan o'tish (xona tokeni ham), helper, MeshAgent (hubdan) va avtomatik bog'lash.

**Architecture:** Hub'da mavjud ko'p martalik token jadvaliga `platform` qo'shiladi va Windows claim yo'li (qayta kalitlashsiz) qo'shiladi; qurilma uchun ikki imzolangan endpoint — MeshAgent o'rnatuvchisi va avtomatik bog'lash. Companion paketiga `setup.cmd` (administrator tekshiruvi) + `setup.mjs` (orkestratsiya, portlar orqali unit-test) qo'shiladi. Panelda Windows xona tokeni va tayyor buyruq.

**Tech Stack:** NestJS + Drizzle (hub), zod contracts, Node/Electron (`ELECTRON_RUN_AS_NODE`) CLI, React (panel), vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-one-step-setup-design.md`

## Global Constraints

- Windows xona tokeni claim'i **hech qachon qayta kalitlamaydi**: shu binoda bir xil `machineId`li faol qurilma bo'lsa `409` `already_enrolled`.
- Token turlari aralashmaydi: `platform='windows'` token faqat Windows claim'ga, `platform='chromeos'` token faqat ChromeOS claim'ga.
- Yangi qurilma endpoint'lari faqat imzolangan (ro'yxatdan o'tgan, retired emas) qurilmaga; qurilma faqat o'z binosi uchun MeshAgent oladi va faqat o'zini bog'laydi.
- Avtomatik bog'lash: bog'lanmagan + onlayn + hostname aynan teng (registrsiz) + aynan bitta nomzod; aks holda `409` (`mesh_node_not_found` / `mesh_node_ambiguous`).
- MeshCentral sozlanmagan bo'lsa MeshAgent endpoint `409 capability_unavailable`.
- Fail-closed TLS o'zgarmaydi; yangi build vositasi yo'q; mavjud qo'lda tartib (`enroll.cmd`, CLI, qo'lda "Bog'lash") ishlashda qoladi.
- `setup.cmd` chiqish kodlari: 0 hammasi tayyor; 1 bog'lash qo'lda kerak; 2 noto'g'ri foydalanish / administrator emas; 3 hub/TLS/tarmoq; 4 token rad etildi yoki allaqachon ro'yxatdan o'tgan; 5 MeshAgent o'rnatilmadi.
- Windows xona tokenining standart muddati paneldan 1 kun. Token prefiksi `nsk_` (mavjud ko'p martalik format).
- Hujjat/izoh/yorliq Uzbek (uz/ru/en i18n panelda); commit English conventional. Yangi jadval/ustun `apps/api/test/support/db.ts` `TABLES` talablariga mos; migratsiyalar `drizzle-kit generate` bilan.

## Review Focus

- **Bir xil PC'da `setup.cmd` qayta ishga tushirildi** — ro'yxatdan o'tish o'tkazib yuboriladi, dublikat qurilma yaratilmaydi, MeshAgent qayta o'rnatilmaydi — Task 4 test.
- **Boshqa PC'ning `MachineGuid`ini yuborish (soxtalashtirish)** — mavjud faol qurilma o'g'irlanmaydi (`already_enrolled`) — Task 1 test.
- **Bir xil hostname'li ikki bog'lanmagan tugun** — avtomatik bog'lash qilinmaydi (`mesh_node_ambiguous`) — Task 3 test.
- **MeshAgent hali ulanmagan** — setup kutib qayta urinadi, oxirida chiqish kodi 1 va "panelda qo'lda bog'lang" — Task 4 test.
- **Windows tokenni ChromeOS claim bilan (yoki aksincha) ishlatish** — rad etiladi — Task 1 test.

---

### Task 1: Hub — Windows xona tokeni va claim

**Files:**
- Modify: `apps/api/src/db/schema.ts` (`chromeosEnrollmentTokens.platform` text not null default `'chromeos'`, check `in ('chromeos','windows')`); generated migration in `apps/api/drizzle/`
- Modify: `packages/contracts/src/api/v1/devices.ts` (`claimRequestSchema.platform` → `z.enum(['chromeos','windows']).optional()`; refine: `machineId` yuboriladi ⇔ `platform` yuboriladi; `chromeos` ⇒ `capabilities.os==='chromeos'`; `windows` ⇒ `capabilities.os==='windows'`. `createChromeosTokenRequestSchema` ga `platform: z.enum(['chromeos','windows']).optional()` (yo'q bo'lsa `'chromeos'`). `chromeosTokenSchema` ga `platform`.)
- Modify: `apps/api/src/modules/devices/enrollments.service.ts` (create/list `platform`; `claim()` `platform==='windows'` → yangi `#claimWindowsRoom`; `#claimChromeos` token qidiruvida `platform='chromeos'`)
- Test: `apps/api/test/enrollments*.test.ts` (mavjud claim/ChromeOS testlari naqshida), `packages/contracts/test/*`

**Interfaces:**
- Produces: Windows claim body = oddiy Windows claim + `platform: 'windows'` + `machineId` (MachineGuid). `#claimWindowsRoom`: token `platform='windows'`, bekor qilinmagan, muddati o'tmagan (qator qulfi bilan `maxDevices`); shu binoda shu `machineId`li faol qurilma bo'lsa `ApiError('conflict', ..., 'already_enrolled')`; aks holda bir martalik Windows claim'dagi kabi qurilma + helper kaliti (`helperPublicKey/helperProof`) yaratiladi, `roomId` tokendan, `machineId` saqlanadi, `chromeosTokenId` = token id. Token sarflanmaydi. Audit `device.enroll` (`via: 'room_token'`).

- [ ] **Step 1: Failing tests** — (a) `platform:'windows'` token + Windows claim → qurilma tokendagi xonada, `machineId` saqlangan, helper kaliti ro'yxatda; (b) ikkinchi PC (boshqa `machineId`) o'sha token bilan → yana yangi qurilma; (c) shu binoda faol qurilma bilan bir xil `machineId` → `409 already_enrolled`, yangi qurilma yo'q, mavjud qurilma kaliti o'zgarmagan; (d) retired qurilma bilan bir xil `machineId` → yangi qurilma; (e) `maxDevices` oshsa rad; muddati o'tgan / bekor qilingan → rad; (f) `windows` tokenni ChromeOS claim bilan va `chromeos` tokenni Windows claim bilan → rad; (g) contract: `platform:'windows'` `machineId`siz → rad; `machineId` `platform`siz → rad.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/api/test/<enrollments test files> packages/contracts/test`
- [ ] **Step 3: Implement** schema + `cd apps/api && pnpm exec drizzle-kit generate`, contracts, service.
- [ ] **Step 4: Run, pass; `pnpm typecheck && pnpm lint`. Commit.**

---

### Task 2: Hub — qurilma uchun MeshAgent o'rnatuvchisi

**Files:**
- Create: `apps/api/src/modules/devices/mesh-agent.controller.ts` (yoki mavjud qurilma controlleriga)
- Modify: devices module (provider), `apps/api/src/app.ts`/config — API jarayonida CLI'dagi `meshAgentSource` (`apps/api/src/cli/mesh-source.ts`) MeshCentral sozlamasidan yaratiladi; sozlanmagan bo'lsa provider `null`
- Test: `apps/api/test/device-mesh-agent.test.ts`

**Interfaces:**
- Produces: `GET /api/v1/device/mesh-agent?arch=x64|arm64` (`DeviceAuthGuard`, companion kanali): qurilma binosini topadi, guruh nomi `NetSchool — ${site.name}` (CLI bilan bir xil), `site.meshDomainId === null` bo'lsa `''` ga bog'laydi (CLI bilan bir xil), audit `mesh.agent_installer` `details: { via: 'device', arch, meshid, deviceId }`, javob `application/octet-stream` + `attachment; filename="meshagent.exe"`. Kesh: `(siteId, arch)` bo'yicha xotirada 10 daqiqa. Yaroqsiz `arch` → `400 validation_failed`; source `null` → `409 capability_unavailable`; source xatosi → `503`.

- [ ] **Step 1: Failing tests** (soxta source bilan): (a) imzolangan qurilma o'z binosi uchun baytlarni oladi, guruh nomi to'g'ri; (b) 10 daqiqa ichida ikkinchi so'rov source'ni qayta chaqirmaydi; (c) source `null` → 409; (d) `arch=mips` → 400; (e) retired qurilma → rad; (f) audit qatori yozilgan.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/api/test/device-mesh-agent.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, pass; typecheck/lint. Commit.**

---

### Task 3: Hub — avtomatik bog'lash

**Files:**
- Modify: `apps/api/src/db/schema.ts` (`meshBindings.boundBy` nullable) + generated migration
- Modify: `apps/api/src/modules/devices/mesh-binding.service.ts` (`autoBind(device: AuthenticatedDevice)`), device controller (route)
- Test: `apps/api/test/mesh-binding-auto.test.ts` (mavjud mesh-binding testlaridagi soxta port naqshi)

**Interfaces:**
- Produces: `POST /api/v1/device/mesh-binding/auto` (`DeviceAuthGuard`) → `200 { meshNodeId }` | `409 mesh_node_not_found` | `409 mesh_node_ambiguous` | `409 device_bound_elsewhere`. `autoBind`: qurilma allaqachon bog'langan bo'lsa shu tugunni qaytaradi (idempotent); `port.listDevices(site.id)` dan nomzodlar = `boundDeviceId === null && agentOnline && hostname.toLowerCase() === device.hostname.toLowerCase()`; aynan bitta → mavjud `bind` mantig'i (`reconcileEnrollment` + `mesh_bindings` qatori `boundBy: null`) + audit `device.bind` (`actor null`, `details.via: 'auto'`).

- [ ] **Step 1: Failing tests** — (a) bitta mos onlayn bog'lanmagan tugun → bog'landi, `bound_by` null, audit `via:'auto'`; (b) mos tugun yo'q → `409 mesh_node_not_found`; (c) ikki mos tugun → `409 mesh_node_ambiguous`, bog'lanmagan; (d) mos tugun oflayn yoki boshqa qurilmaga bog'langan → hisobga olinmaydi; (e) hostname registri farq qiladi → mos; (f) allaqachon bog'langan qurilma qayta chaqiradi → 200 o'sha tugun; (g) qo'lda bog'lash (`bind`) o'zgarmagan (mavjud testlar o'tadi).
- [ ] **Step 2: Run, fail.** **Step 3: Implement** (schema + `drizzle-kit generate`). **Step 4: Run, pass; typecheck/lint. Commit.**

---

### Task 4: Companion — `setup.mjs`, xona tokeni bilan enroll, `setup.cmd`

**Files:**
- Modify: `apps/companion/src/core/enroll.ts` / `apps/companion/src/cli/enroll.ts` (token `nsk_` bilan boshlansa `platform:'windows'` + `machineId` yuboriladi)
- Create: `apps/companion/src/core/machine-guid.ts` (`parseMachineGuid(regQueryOutput: string): string | null`)
- Create: `apps/companion/src/core/setup.ts` (orkestratsiya, portlar orqali) va `apps/companion/src/cli/setup.ts` (CLI kirish nuqtasi → `dist/setup.mjs`)
- Modify: `apps/companion/scripts/build.mjs` (setup.mjs kirish nuqtasi), `apps/companion/scripts/pack-win.mjs` (`setup.cmd`)
- Test: `apps/companion/test/setup.test.ts`, `apps/companion/test/machine-guid.test.ts`, enroll testi

**Interfaces:**
- Consumes: Task 1 claim (`platform:'windows'`, `machineId`), Task 2 `GET /api/v1/device/mesh-agent?arch=`, Task 3 `POST /api/v1/device/mesh-binding/auto`.
- Produces:
  - `parseMachineGuid(out)` — `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid` chiqishidan GUID (yoki `null`).
  - `runSetup(args: { hub: string; token?: string; ca?: string; noMeshAgent: boolean; quiet: boolean }, ports: SetupPorts): Promise<number>` (chiqish kodi). `SetupPorts`: `isAdmin()`, `trustCa(caPath)`, `isEnrolled()`, `enroll({hub, token, ca})` (mavjud enroll oqimi; xona tokeni uchun MachineGuid bilan), `meshAgentInstalled()`, `downloadMeshAgent(arch): Promise<string /*temp path*/>` (imzolangan qurilma so'rovi), `installMeshAgent(path)` (`<path> -fullinstall`), `autoBind(): Promise<'bound'|'not_found'|'ambiguous'|'error'>`, `sleep(ms)`, `log(line)`. Tartib: admin → CA (faqat `--ca`) → enroll (allaqachon bo'lsa o'tkaziladi) → MeshAgent (`--no-meshagent` bo'lmasa; o'rnatilgan bo'lsa o'tkaziladi; vaqtinchalik fayl o'chiriladi) → `autoBind` 10 s oraliq bilan ~2 daqiqa (12 urinish) → xulosa.
  - `setup.cmd`: `net session >nul 2>&1` bilan administrator tekshiruvi (aks holda xabar va `exit /b 2`), so'ng `enroll.cmd` kabi `ELECTRON_RUN_AS_NODE=1` bilan `resources\app\dist\setup.mjs %*`.

- [ ] **Step 1: Failing tests** — `machine-guid.test.ts`: haqiqiy `reg query` chiqishidan GUID; bo'sh/buzuq → null. `setup.test.ts` (soxta portlar): (a) to'liq yo'l → chiqish 0, qadamlar tartibda; (b) admin emas → 2, hech qanday qadam bajarilmadi; (c) `--ca` yo'q → `trustCa` chaqirilmaydi; (d) allaqachon ro'yxatdan o'tgan → `enroll` chaqirilmaydi, MeshAgent va bog'lash davom etadi; (e) MeshAgent o'rnatilgan → yuklab olinmaydi; (f) `autoBind` 12 marta `not_found` → chiqish 1 va "panelda qo'lda bog'lang"; (g) `ambiguous` → darhol chiqish 1; (h) enroll `already_enrolled`/rad → 4; MeshAgent o'rnatish xatosi → 5; (i) `--no-meshagent` → MeshAgent va bog'lash o'tkazib yuboriladi, chiqish 0. Enroll testi: `nsk_` token → claim'da `platform:'windows'` + `machineId`; `nse_` → ikkalasi yo'q.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/companion/test/setup.test.ts apps/companion/test/machine-guid.test.ts <enroll test>`
- [ ] **Step 3: Implement** core + CLI + real Windows ports (`reg`, `certutil`, `sc query`, `net session`, imzolangan hub so'rovlari mavjud hub klient va qurilma kaliti bilan) + build/pack.
- [ ] **Step 4: Run, pass; `pnpm typecheck && pnpm lint`; `pack-win` testi `setup.cmd` borligini tasdiqlaydi. Commit.**

---

### Task 5: Panel — Windows xona tokeni

**Files:**
- Modify: `apps/web/src/admin/enrollments-page.tsx`, `apps/web/src/i18n/strings.ts`
- Test: `apps/web/test/enrollments-page.test.tsx`

**Interfaces:**
- Consumes: Task 1 `createChromeosTokenRequestSchema` (`platform`), `chromeosTokenSchema.platform`.
- Produces: tokenlar sahifasida "Windows xona tokeni" yaratish (bino, xona, muddat — standart 1 kun, maks. qurilma) → bir martalik token ko'rsatiladi va nusxalanadigan buyruq: ``setup.cmd --hub ${window.location.origin} --token <token> --ca hub-ca.pem``; ro'yxatda tur (Windows/ChromeOS) ko'rinadi; mavjud bir martalik tokenlar va ChromeOS oqimi o'zgarmaydi.

- [ ] **Step 1: Failing test** — Windows token yaratish `platform:'windows'` va `expiresInDays:1` bilan POST qiladi, javobdan so'ng `setup.cmd --hub ... --token nsk_...` matni ko'rinadi; ro'yxatda "Windows" belgisi.
- [ ] **Step 2: Run, fail. Step 3: Implement (uz/ru/en). Step 4: Run, pass; typecheck/lint. Commit.**

---

### Task 6: Hujjatlar

**Files:**
- Modify: `docs/install/windows.md` (yangi "Bitta buyruq bilan o'rnatish (`setup.cmd`)" bo'limi: qo'lda va GPO/masofaviy PowerShell misollari, chiqish kodlari, xona tokeni xavfi, AppLocker eslatmasi; eski tartib "Qo'lda o'rnatish" sifatida qoladi)
- Create: `docs/adr/0031-one-step-setup.md` (0030 ochiq PR #46 da band)
- Modify: Windows runbook (`docs/poc/results/` dagi mos fayl) — `pending` qatorlar: `-fullinstall`, xizmat nomi, avtomatik bog'lash, GPO orqali ishga tushirish
- Modify: roadmap P2e qatori

- [ ] **Step 1: Write**; havolalar to'g'ri. **Commit.**
