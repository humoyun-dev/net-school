# P2d macOS/Linux helper (1-bo'lak) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS va Linux'da root helper daemon'i: o'rnatish, imzoli hub aloqasi, holat, brauzer siyosati, MeshAgent kuzatuvi.

**Architecture:** Mavjud Go helper (`native/helper`) — platformadan mustaqil paketlar o'zgarmaydi, Unix port amalga oshirishlari build-tag fayllarda; hub va kontraktda Windows'ga bog'langan joylar (SID, `sas_block`, `.nsu` OS) umumlashtiriladi.

**Tech Stack:** Go 1.26 (CGO o'chiq), systemd, launchd, TypeScript/zod (contracts, NestJS API, Electron Companion), vitest.

**Spec:** [2026-12-10-p2d-unix-helper-design.md](../specs/2026-12-10-p2d-unix-helper-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, `Co-Authored-By` bilan; `AGENTS.md` hech qachon stage qilinmaydi.
- TLS tekshiruvi o'chirilmaydi; helper kaliti va sozlamasi root 0600, holat papkasi root 0700.
- Windows xatti-harakati o'zgarmaydi (Windows testlari va `GOOS=windows go vet` yashil qoladi).
- Unix'da bajarilmagan narsa `applied`/`hard`/`available` deb xabar qilinmaydi: `os.*` → `unsupported`, overlay `soft` (`hard_lock_unsupported`), `features: []`.
- Go testlari Docker'da: `docker run --rm -v <repo>:/src -w /src/native/helper golang:1.26 sh -c 'gofmt -l . ; go test ./... && for o in windows linux darwin; do GOOS=$o go vet ./... || exit 1; done'`; ishlayotgan compose stek'iga (`netschool`) tegilmaydi.
- Capability matrix o'zgarmaydi; macOS/Linux runbook qatorlari `pending`.

## Review Focus
1. Oddiy foydalanuvchi daemon'ni to'xtata, kalitni o'qiy yoki sozlamani almashtira olmaydi (unit/plist, papka/fayl ruxsatlari, `install` root tekshiruvi).
2. Windows `.nsu` Unix qurilmaga (yoki aksincha) yetib bormaydi — hub ham, helper ham rad etadi; `os` maydoni yo'q eski to'plam Windows hisoblanadi.
3. Konsolda hech kim yo'q / bir nechta sessiya / Wayland va X11 — `companion` holati va brauzer siyosati to'g'ri, xato sikli yo'q.
4. Chrome yoki Edge o'rnatilmagan Linux'da siyosat fayllari yozilishi receipt'ni yolg'on qilmaydi va xato bermaydi.
5. MeshAgent o'rnatilmagan (unit/label yo'q) kompyuterda helper tinimsiz qayta ishga tushirishga urinmaydi.

---

### Task 1: Kontrakt va hub — Unix helper'ni tanish
**Files:** `packages/contracts/src/api/v1/helper.ts` (inventar `sid`), `apps/api/src/modules/devices/enforcement.ts` (`sas_block` faqat Windows, Windows bo'lmagan qurilmada overlay `soft`/`hard_lock_unsupported`), `apps/companion/scripts/bundle.mjs` + `apps/api/src/modules/software/bundle.ts` + paket katalogi/yangilash amali (`.nsu` `os`), `native/helper/internal/update/update.go` (manifest `os` tekshiruvi), testlar.
- [ ] **Step 1: Testlar:** `inventory accepts uid admins`; `sas_block is not computed for a linux or macOS helper`; `a fresh helper on linux keeps the overlay soft with hard_lock_unsupported`; `an nsu without os is windows`; `an update action is not created for devices whose os differs from the bundle os`; Go `TestVerifyRejectsOtherOS`.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (`pnpm vitest run --project unit` tegishli fayllar, `pnpm typecheck`, Go Docker).
- [ ] **Step 5: Commit** `feat(api,contracts,helper): recognise macOS and Linux helpers`.

### Task 2: Joylashuv va build
**Files:** `native/helper/internal/layout` (OS bo'yicha yo'llar, `\` qattiq yozilmaydi), `native/helper/internal/update` (`HelperExe` OS bo'yicha), `scripts/build-helper.mjs` (linux/darwin × amd64/arm64), test.
- [ ] **Step 1: Testlar:** `layout paths per OS match the spec`; build skripti 6 ta artefakt nomini chiqaradi (`netschool-helper-{windows-amd64.exe,windows-arm64.exe,linux-amd64,linux-arm64,darwin-amd64,darwin-arm64}`).
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS + `pnpm build:helper`.
- [ ] **Step 5: Commit** `build(helper): build macOS and Linux helpers`.

### Task 3: Unix o'rnatish
**Files:** `native/helper/internal/install` (`install_unix.go` + `_linux.go`/`_darwin.go`: systemd unit, launchd daemon plist, Companion autostart (LaunchAgent / XDG `.desktop`), papka/fayl ruxsatlari, root tekshiruvi, test uchun ildiz prefiksi), `cmd/netschool-helper` (`install`, `uninstall`, `helper-key`, `set-hub` Unix'da), testlar.
- [ ] **Step 1: Testlar:** generatsiya qilingan unit va plist matni (spec qiymatlari); `install refuses without root`; holat papkasi 0700, `helper.key`/`device.json`/`hub-ca.pem` 0600, siyosat/manifest fayllari 0644; `uninstall` faqat o'z fayllarini o'chiradi; `helper-key`/`set-hub` Windows bilan bir xil kirish/chiqish shartnomasi (Companion `enroll` o'zgarmaydi).
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker, Linux'da haqiqiy ruxsatlar).
- [ ] **Step 5: Commit** `feat(helper): install the helper as a systemd or launchd daemon`.

### Task 4: Unix `run` — holat, Companion, MeshAgent
**Files:** `native/helper/internal/service` (`run_unix.go` va portlar: konsol foydalanuvchisi, Companion jarayoni, MeshAgent, soat, admin inventari), `native/helper/internal/meshwatch` (Unix), testlar.
- [ ] **Step 1: Testlar:** soxta `/proc` ildizida konsol foydalanuvchisining Companion jarayoni topiladi / topilmaydi → `running`/`no_session`; holatda `hook`/`processGuard`/`cad` = `off`, `features` = `[]`; MeshAgent to'xtagan → start, unit/label yo'q → urinish yo'q va bir marta log; admin guruhi a'zolari `uid:<n>` bilan.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker; darwin — cross-vet).
- [ ] **Step 5: Commit** `feat(helper): run the helper on macOS and Linux`.

### Task 5: Unix brauzer siyosati va native messaging
**Files:** `native/helper/internal/browser` (Unix: Chrome/Edge managed JSON (Linux), managed plist (macOS), native host manifestlari), `native/helper/internal/nativehost` (Unix soketga ulanish), `apps/companion/src/main/web-pipe.ts` (Unix soket yo'li va papka 0700), receipt (`browser.*` faqat qaytib o'qilgach `applied`, `os.*` `unsupported`), testlar.
- [ ] **Step 1: Testlar:** baseline → Linux JSON / macOS plist matni (Windows rejasi bilan bir xil qoidalar); Chrome o'rnatilmagan bo'lsa ham fayl yoziladi, receipt halol; `os.*` → `unsupported`; native host manifest yo'llari; nativehost soket yo'li (Linux `$XDG_RUNTIME_DIR/netschool/web.sock`, macOS `~/Library/Application Support/NetSchool/web.sock`); Companion Unix'da shu yo'lda 0700 papka bilan tinglaydi.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (Go Docker, `pnpm vitest` Companion, `pnpm typecheck`).
- [ ] **Step 5: Commit** `feat(helper,companion): enforce browser policy on macOS and Linux`.

### Task 6: CI va hujjatlar
**Files:** `.github/workflows/ci.yml` (linux/darwin vet, Linux go test), ADR 0027 (Unix helper), `docs/install/linux.md`, `docs/install/macos.md`, runbook'lar `docs/poc/results/macos-helper-manual.md`, `linux-helper-manual.md` (hamma qatorlar `pending`), roadmap P2d qatori, `native/helper` README (bo'lsa).
- [ ] **Step 1:** `pnpm test && pnpm typecheck && pnpm lint && node scripts/poc/matrix.mjs` + Go Docker (uchala GOOS vet) → PASS.
- [ ] **Step 2: Commit** `docs(adr): record the macOS and Linux helper core`.
