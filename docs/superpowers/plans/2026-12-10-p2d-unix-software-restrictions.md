# P2d 2-bo'lak: Unix'da P2g va P2h Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Linux'da `.deb`/`.rpm`, macOS'da `.pkg` markaziy o'rnatish; Linux'da standart foydalanuvchi, polkit o'rnatish taqiqi va dconf oboi qulfi; macOS `os.*` — `unsupported/mdm_required`.

**Architecture:** Platformadan mustaqil `software` va `osrules` engine'i qayta ishlatiladi; Unix portlari `*_linux.go`/`*_darwin.go`da; hub katalogi format bilan kengayadi.

**Tech Stack:** Go 1.26, apt/dnf/rpm, installer/pkgutil, polkit, dconf, NestJS/zod, vitest.

**Spec:** [2026-12-10-p2d-unix-software-restrictions-design.md](../specs/2026-12-10-p2d-unix-software-restrictions-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, `Co-Authored-By` bilan; `AGENTS.md` stage qilinmaydi.
- Ixtiyoriy shell/skript yo'q: helper faqat qat'iy buyruqlarni absolut yo'l bilan (`syscmd`) ishga tushiradi, argumentlar qobiqsiz.
- Windows xatti-harakati o'zgarmaydi; Go: `docker run --rm -v <repo>:/src -w /src/native/helper golang:1.26 sh -c 'gofmt -l . ; go test ./... && for o in windows linux darwin; do GOOS=$o go vet ./... || exit 1; done'`; ishlayotgan compose (`netschool`) ga tegilmaydi.
- Bajarilmagan narsa `applied`/`done` emas; har yangi kod uz/ru/en matni bilan.
- Media va paket fayllari DB/outbox/audit'ga yozilmaydi (paket — mavjud fayl ombori).

## Review Focus
1. `.rpm` Debian'ga, `.deb` Fedora'ga, MSI Unix'ga — o'rnatishga urinilmaydi, halol `failed`.
2. Imzosiz yoki ad-hoc imzoli `.pkg` o'rnatilmaydi.
3. Polkit yo'q, dconf yo'q, KDE — receipt `failed`/`unsupported`, `applied` emas.
4. `os.blockAppInstall` yoqilgan paytda helper (root) markaziy o'rnatishni bajara oladi.
5. Vaqtincha olib turish tugagach polkit qoidasi qaytadi; drift (qoida fayli o'chirilgan) qayta yoziladi.

---

### Task 1: Katalog va kontrakt — Unix paket formatlari
**Files:** `apps/api/src/modules/software/` (katalog: `.deb`/`.rpm`/`.pkg` qabul, `format` ustuni + migratsiya, rollout `os` mosligi), `packages/contracts` (paket va amal `format`), `native/helper/internal/hub/software.go` (amalda `format`), panel matnlari, testlar.
- [ ] **Step 1: Testlar:** `catalog accepts deb and rpm as linux and pkg as darwin`; `catalog rejects unknown extensions`; `software action carries format`; `a deb is not rolled out to a windows or macOS device (os_mismatch)`; Go `TestSoftwareActionFormat`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (`pnpm vitest` tegishli, `pnpm typecheck`, Go Docker). Migratsiya `drizzle-kit generate`.
- [ ] **Step 5: Commit** `feat(api,contracts,helper): accept Linux and macOS packages in the catalog`.

### Task 2: Unix o'rnatuvchilar
**Files:** `native/helper/internal/software` (`installer_linux.go`, `installer_darwin.go`; Windows'dagi installer porti shaklida), `native/helper/internal/service` (Unix'da software agentini ulash, `features: ["software"]`), testlar.
- [ ] **Step 1: Testlar (soxta runner):** deb → `apt-get install -y ./…` (`DEBIAN_FRONTEND=noninteractive`), rpm → `dnf install -y ./…` (dnf yo'q → zypper → `rpm -U`), mos menejer yo'q → `failed/format_unsupported`; uninstall paket nomi bilan (fayldan o'qilgan); pkg imzosi `pkgutil --check-signature` natijasi tahlili (Developer ID → o'rnatiladi, imzosiz/ad-hoc → `failed/untrusted_publisher`); macOS uninstall → `failed/unsupported_os`; sha256 mos emas → mavjud xato; status `features` = `["software"]`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker).
- [ ] **Step 5: Commit** `feat(helper): install deb, rpm and pkg packages on Linux and macOS`.

### Task 3: Linux OS cheklovlari, macOS `mdm_required`
**Files:** `native/helper/internal/osrules` (Linux portlari: AppBlock = polkit, Wallpaper = dconf, standardUser — mavjud engine), `native/helper/internal/service` (Unix baseline porti engine bilan), testlar.
- [ ] **Step 1: Testlar:** polkit qoida fayli matni va 0644 root, qaytib o'qilsa `applied`, polkit yo'q → `failed/polkit_missing`; olib turish → fayl yo'q, tugagach qaytadi; o'chirilgan fayl → qayta yoziladi va `repaired`; dconf profil + lock fayllari va `dconf update` (soxta runner), dconf yo'q → `unsupported`; admin konsol → `os.standardUser` `failed/user_is_admin`; macOS → hamma `os.*` `unsupported` kodi `mdm_required`; markaziy o'rnatish taqiq yoqilgan paytda ham ishlaydi (root).
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker).
- [ ] **Step 5: Commit** `feat(helper): enforce Linux OS restrictions with polkit and dconf`.

### Task 4: Hujjatlar
**Files:** ADR 0028 (Unix P2g/P2h), ADR 0018/0022/0027 (havolalar, ochiq bandlar), runbook'lar (`linux-helper-manual.md`, `macos-helper-manual.md` — yangi `pending` qatorlar), `docs/install/{linux,macos}.md`, roadmap P2g/P2h qatorlari.
- [ ] **Step 1:** `pnpm test && pnpm typecheck && pnpm lint && node scripts/poc/matrix.mjs` + Go Docker → PASS.
- [ ] **Step 2: Commit** `docs(adr): record software and OS restrictions on macOS and Linux`.
