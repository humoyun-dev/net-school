# P2g — markaziy dastur o'rnatish: amalga oshirish rejasi

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline).

**Goal:** IT admin MSI paketni hub'ga yuklab, ko'lamdagi kompyuterlarga bosqichma-bosqich o'rnatadi/o'chiradi va
har kompyuter natijasini ko'radi.

**Architecture:** P2h hisob amallari naqshi (hub amal + target, helper lock-state ishorasi bilan oladi) ustiga
paket katalogi (diskda `sha256`) va rollout; helper'da alohida `software` paketi va agent.

**Spec:** [2026-12-08-p2g-software-design.md](../specs/2026-12-08-p2g-software-design.md)

## Global Constraints

- Hub'dan ixtiyoriy buyruq yoki argument ketmaydi: helper `msiexec /i|/x <o'z fayli> /qn /norestart` dan boshqa hech narsa ishga tushirmaydi.
- Fayl ishga tushirishdan oldin: o'lcham, SHA-256, Authenticode. Biri o'tmasa — bajarilmaydi.
- Har yozuvda `organization_id`; TLS tekshiruvi o'chirilmaydi.
- `software.publish` — faqat org admin; `software.deploy` — org admin, bino admini, `it_support`.
- Ommaviy amal: `confirmDeviceCount` va `Idempotency-Key`.
- Migratsiya `drizzle-kit generate`; test DB `TABLES` ro'yxati yangilanadi.

## Review Focus

- Qurilma boshqa qurilmaning yoki boshqa tashkilotning paketini yuklab ola olmaydi.
- Yarim yuklangan yoki chegaradan katta upload diskda qolmaydi va katalogga tushmaydi.
- Parallel natijalar bir partiyani ikki marta ochmaydi va `paused` amalni o'z-o'zidan davom ettirmaydi.
- Helper yuklash paytida dars bloklash so'rovlari (lock-state) kechikmaydi.
- Bino admini begona binoni qamragan amalni ko'rmaydi va boshqarmaydi.

### Task 1: Katalog (API)
Files: `packages/{domain,contracts}`, `apps/api/src/{db/schema.ts,config/config.ts,modules/software/*}`, `infra/compose`.
Produces: `GET/POST/DELETE /api/v1/software/packages`, `softwarePackageSchema`, `ApiConfig.packagesDir`, `softwareMaxBytes`.
- [ ] Testlar → implement → commit `feat(api): software package catalog`

### Task 2: Amal, rollout va helper endpointlari (API)
Produces: `POST /software/actions{/preview}`, `GET /software/actions{/:id}`, `POST /software/actions/:id/{resume,cancel}`,
`GET /device/helper/software-action`, `GET /device/helper/packages/:sha256`, `PUT /device/helper/software-action/:id/result`,
lock-state `softwareAction`.
- [ ] Testlar → implement → commit `feat(api): staged software rollout`

### Task 3: Helper (Go)
Files: `native/helper/internal/{software,hub,service}`.
- [ ] `go test` (soxta installer/downloader), `GOOS=windows go vet` → commit `feat(helper): install and remove MSI packages`

### Task 4: Panel
Files: `apps/web/src/software/*`, `src/api/client.ts` (`upload`), nav, i18n.
- [ ] Testlar → implement → commit `feat(web): software page`

### Task 5: E2E, hujjat
- [ ] ADR 0018, yo'l xaritasi, Windows qo'lda sinov runbook'i; to'liq tekshiruv → commit `docs: P2g software distribution`
