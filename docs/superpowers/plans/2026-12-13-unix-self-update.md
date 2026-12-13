# macOS/Linux self-update Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS/Linux kompyuterlar NetSchool'ning yangi versiyasini paneldan (`.nsu`) Windows'dagidek oladi, xatoda eski versiya avtomatik qaytadi.

**Architecture:** Reliz Linux/macOS uchun imzolangan `.nsu` (zip: Companion daraxti + ildizda `netschool-helper`, Unix rejimlari va macOS havolalari bilan) yig'adi. Unix helper mavjud `update.Apply` yo'lidan foydalanadi va yangi helper'ning `install --confirm`ini helper xizmatidan mustaqil jarayonda (Linux `systemd-run`, macOS `Setsid`) ishga tushiradi; u fayllarni `*.old` saqlagan holda almashtiradi, xizmatni qayta ishga tushiradi va tasdiq kelmasa qaytaradi. Companion o'z papkasi almashganini sezib qayta ishga tushadi.

**Tech Stack:** Go (native/helper), Node ESM skriptlar (apps/companion/scripts, scripts/release.mjs), Electron/TypeScript (apps/companion), vitest, `go test`.

**Spec:** `docs/superpowers/specs/2026-12-13-unix-self-update-design.md`

## Global Constraints

- Kod izohlari va hujjatlar o'zbekcha; commit'lar inglizcha conventional (`feat(helper): ...`), oxirida `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `AGENTS.md`ni hech qachon stage qilmang; fayllarni nomi bilan qo'shing.
- TLS tekshiruvini o'chirmang; repo'ga kalit yoki sirni qo'shmang; `infra/meshcentral/upstream`ga tegmang.
- Windows xatti-harakati va Windows `.nsu` baytlari o'zgarmaydi (mavjud Windows testlari yashil qoladi).
- `--confirm`siz `install` (paket `postinst`, qo'lda o'rnatish) xatti-harakati o'zgarmaydi.
- Tasdiq kutish: 3 daqiqa (`confirmTimeout`), `update-alive` faylida yangi helper'ning tartib raqami.
- Linux mustaqil jarayon: `systemd-run --unit netschool-update --collect --wait --quiet -p StandardOutput=append:<log> -p StandardError=append:<log> -- <dir>/netschool-helper install --companion-dir <dir> --confirm`.
- Go testlari Linux'da ham, macOS'da ham o'tadi (`go test ./...` `native/helper`da); Windows uchun `GOOS=windows go vet ./...`.

## Review Focus

- Zip'da `..` elementli (havolalar zanjiri orqali chiqish: `deep/a/b/l → ../../..`, keyin `x → deep/a/b/l/..`) yoki mutlaq havola, havola orqali keyingi yozuvni tashqariga yozish — rad etiladi (`bad_package`), hech narsa ochish katalogidan tashqariga yozilmaydi; pack skriptlari xuddi shu qoidani yig'ishda tekshiradi. (Tasks 1, 5)
- Aralash arxitekturali xona (Intel va Apple Silicon Mac): mos kelmaydigan kompyuter rollout'ga kirmaydi (`arch_mismatch`), birinchi partiya xatosi bilan pauza bo'lmaydi. (Task 6)
- Almashtirishning o'rtasidagi xato (Companion almashmadi, xizmat ishga tushmadi) — ikkala katalog ham eski holatiga qaytadi, eski xizmat ishlaydi. (Task 2)
- Paketdagi `chrome-sandbox` setuid zip'dan olinmaydi, lekin o'rnatishdan keyin root egaligida `4755`. (Tasks 1, 2)
- Helper xizmati qayta ishga tushganda o'rnatuvchi o'lmaydi (Linux transient unit, macOS yangi sessiya); `systemd-run` qaytgan xato natijasi `install_failed` bo'ladi. (Task 3)
- Windows'da hech narsa o'zgarmaydi: `run_windows.go` tahrirlanmaydi (PR #42 ham shu faylni o'zgartiradi). (Task 3)

---

### Task 1: `update.Extract` Unix rejimlari va havolalar

**Files:**
- Modify: `native/helper/internal/update/update.go` (`Extract`, `writeEntry`)
- Test: `native/helper/internal/update/update_test.go`

**Interfaces:**
- Produces: `Extract(path string, offset, size int64, dir string) error` — imzo o'zgarmaydi; Unix rejimli yozuvlar uchun yangi qoidalar.

- [ ] **Step 1: Failing testlar** (`zip.Writer` + `FileHeader.SetMode` bilan arxiv yasang):
  - `TestExtractKeepsExecBitsWithoutSetuid`: `bin` rejimi `0o4755` → ochilgach `0o755` (setuid yo'q); `data` `0o644` → `0o644`; rejimsiz (CreatorVersion Unix emas) yozuv → `0o700` (avvalgidek).
  - `TestExtractCreatesRelativeSymlinksInside`: `A.app/Versions/A/x` fayl va `A.app/Versions/Current` → `A` havola; ochilgach `os.Readlink` = `A`, `Current/x` o'qiladi. (Testni `runtime.GOOS == "windows"`da `t.Skip`.)
  - `TestExtractRefusesEscapingSymlinks`: maqsadlar `/etc`, `../x`, `a/../b`, `..\\x` va zanjir (`deep/a/b/l → ../../..`) — har biri xato qaytaradi (`..` elementi umuman taqiqlangan) va `dir` tashqarisida hech narsa yaratilmaydi.
  - `TestExtractRefusesWritingThroughASymlink`: `link` → `.` havolasi va keyin `link/f` fayli — xato (havola orqali yozish yo'q; `O_EXCL`/yo'lni `Lstat` bilan tekshirish).
- [ ] **Step 2:** `cd native/helper && go test ./internal/update/ -run Extract` — FAIL.
- [ ] **Step 3: Implementatsiya.** `entry.Mode()`: `fs.ModeSymlink` bo'lsa — maqsadni (≤ 4 KiB) o'qing; bo'sh, `\` bor, mutlaq yoki `/` bo'yicha bo'linganda `..` elementi bor bo'lsa rad (Electron havolalari faqat `A`, `Versions/Current/...`), `os.Symlink`; Windows'da havola yozuvi rad. Oddiy fayl: `entry.CreatorVersion>>8 == 3` bo'lsa `perm = 0o755` agar `mode&0o111 != 0`, aks holda `0o644`; boshqa holda `0o700`. Fayl yozishdan oldin ota papkalar zanjirida havola bo'lmasligi tekshiriladi (`Lstat`), shunda havola orqali tashqariga yozib bo'lmaydi.
- [ ] **Step 4:** `go test ./internal/update/ && GOOS=windows go vet ./internal/update/` — PASS.
- [ ] **Step 5: Commit** `feat(helper): extract Unix modes and safe symlinks from update packages`.

### Task 2: Unix `install --confirm`: saqlab almashtirish va orqaga qaytarish

**Files:**
- Modify: `native/helper/internal/install/unix.go` (`Install`, yangi yordamchilar), `native/helper/internal/install/install.go` (umumiy `confirmTimeout`, `waitConfirmed`), `native/helper/internal/install/install_windows.go` (`waitConfirmed`ni o'chirib umumiysidan foydalanish), `native/helper/cmd/netschool-helper/install_unix.go`
- Test: `native/helper/internal/install/unix_test.go`, `native/helper/cmd/netschool-helper/install_unix_test.go`

**Interfaces:**
- Produces: `func (u *Unix) Install(companionSrc string, confirm bool, out io.Writer) error`; `Unix.WaitConfirmed func(path string, out io.Writer) error` (nil → umumiy `waitConfirmed`); CLI `install --companion-dir <dir> --confirm` Unix'da qabul qilinadi.

- [ ] **Step 1: Failing testlar** (mavjud `Unix{Root: t.TempDir(), Cmd: soxta}` naqshi, Linux va darwin):
  - `TestUnixConfirmInstallSwapsAndRemovesOld`: eski helper/Companion fayllari bor; `Install(src, true, …)` `WaitConfirmed` nil xato → yangi fayllar joyida, `HelperDir.old`/`CompanionDir.old` yo'q, `update-alive` o'rnatishdan oldin o'chirilgan; Linux buyruqlari `daemon-reload`, `restart netschool-helper.service`; darwin `bootout system/uz.netschool.helper`, `bootstrap system …plist`.
  - `TestUnixConfirmInstallRollsBackWithoutConfirmation`: `WaitConfirmed` xato → eski fayllar baytma-bayt qaytgan, `.new`/`.old` qolmagan, xizmat yana qayta ishga tushirilgan (Linux ikkinchi `restart`; darwin ikkinchi `bootstrap`), `Install` xato qaytaradi. darwin'da tartib qat'iy tekshiriladi: yangi helper `bootout` → `*.old` joyiga qaytadi → eski `bootstrap` (soxta `Commander` chaqiruvida fayl holatini yozib boring).
  - `TestUnixConfirmInstallRollsBackWhenTheServiceFails`: soxta `systemctl restart` birinchi marta xato → qaytarilgan, xato.
  - `TestUnixConfirmInstallSkipsTheHelperInCompanionAndKeepsSandboxSetuid` (Linux): manba ildizidagi `netschool-helper` Companion katalogiga tushmaydi; `chrome-sandbox` rejimi `0o4755`.
  - `TestUnixInstallWithoutConfirmUnchanged`: mavjud testlar `confirm=false` bilan o'tadi (imzo o'zgarishi bo'yicha yangilang).
  - CLI: `install_unix_test.go`dagi `"confirm"` holati endi `ExitNotAdmin` (root bo'lmagan) yoki muvaffaqiyat — `--confirm` argument xatosi emas.
- [ ] **Step 2:** `go test ./internal/install/ ./cmd/netschool-helper/` — FAIL.
- [ ] **Step 3: Implementatsiya.** `confirm` bo'lsa: `HelperDir.new` (Self → `netschool-helper` 0755) va `CompanionDir.new` (`copyTree`, ildizdagi `layout.HelperExeName(u.OS)` va `enroll` o'tkaziladi; Linux'da `chrome-sandbox` `0o4755`); `rename` bilan almashtirish, `*.old` saqlanadi; `update-alive` (`Paths.UpdateAlive`) o'chiriladi; xizmat qayta ishga tushadi; `WaitConfirmed`; muvaffaqiyat → `*.old` o'chadi; xato → `*.old` qaytadi va xizmat qayta ishga tushadi (`out`ga ogohlantirish). `waitConfirmed`/`confirmTimeout` `install.go`ga ko'chadi (Windows chaqiruvi o'zgarmaydi).
- [ ] **Step 4:** `go test ./... ` (`native/helper`) va `GOOS=windows go vet ./...`, `GOOS=darwin go vet ./...` — PASS.
- [ ] **Step 5: Commit** `feat(helper): confirmed Unix install keeps the old version until the new helper reaches the hub`.

### Task 3: Helper xizmati: Unix'da `update` amali

**Files:**
- Create: `native/helper/internal/service/selfupdate_unix.go` (`//go:build linux || darwin`)
- Modify: `native/helper/internal/service/run_unix.go` (`newUnixSoftwareAgent`), `native/helper/internal/service/service.go:603` (`features`)
- Test: `native/helper/internal/service/selfupdate_unix_test.go`, mavjud `service_test.go` (`features`)
- **Tegilmaydi:** `run_windows.go` (PR #42 ham uni o'zgartiradi; Windows xatti-harakati o'zgarmaydi).

**Interfaces:**
- Consumes: `update.Own`, `update.Apply`, `update.Deps`, `update.ReadPending`, `update.Confirm`, `software.Download` (o'zgarmagan); Task 2'ning CLI `install --companion-dir <dir> --confirm`.
- Produces: `runUnixUpdate(ctx context.Context, p layout.Paths, h SoftwareHub, a hub.SoftwareAction, fetch software.Fetcher, start func(dir string) error) (software.Result, error)` (Windows `runUpdate` bilan bir xil mantiq, Unix yo'llari); `unixInstallerCommand(dir, logPath string, systemd bool) (name string, args []string, setsid bool)`; `newUnixSoftwareAgent`da `Booted`/`Alive` yopilmalari (`run_windows.go`dagilar bilan bir xil, `p.UpdatePending`/`p.UpdateAlive`).

- [ ] **Step 1: Failing testlar:**
  - `TestUnixInstallerCommandUsesATransientUnit`: `systemd=true` → `systemd-run` va aynan Global Constraints'dagi argumentlar, `setsid=false`; `systemd=false` → `<dir>/netschool-helper install --companion-dir <dir> --confirm`, `setsid=true`.
  - `TestRunUnixUpdateWithoutKeyIsNotSupported` (dev build, `update.PublicKey` bo'sh) → `failed/not_supported`; kalit bilan (test `update.PublicKey`/`Sequence`ni vaqtincha o'rnatadi) imzolangan paket uchun `start` chaqiriladi va `Pending` yoziladi, rad etilgan paket uchun chaqirilmaydi (mavjud `update_test.go` yordamchilari naqshi).
  - `Booted`/`Alive`: `Pending` yozuvi va o'z tartib raqami → `done`; boshqa raqam → `failed/rolled_back`; `Alive` `update-alive`ga tartib raqamini yozadi va `Pending`ni o'chiradi.
  - `features`: `update.Own()` ok bo'lsa Linux/darwin'da ham `update`.
- [ ] **Step 2:** `go test ./internal/service/` — FAIL.
- [ ] **Step 3: Implementatsiya.** `newUnixSoftwareAgent`: `Booted`, `Alive`, `Run`da `a.Type == "update"` → `runUnixUpdate` (`start` = `unixInstallerCommand`, `systemd` = `/run/systemd/system` mavjud va `syscmd.Resolve("systemd-run")` topildi; log `p.UpdateLog`; `Setsid` faqat `setsid=true`da; `cmd.Run()` kutadi). `service.go`dagi `features` sharti `runtime.GOOS == "windows"`siz.
- [ ] **Step 4:** `go test ./...`, `GOOS=windows go vet ./...`, `GOOS=darwin go vet ./...` — PASS.
- [ ] **Step 5: Commit** `feat(helper): self-update on macOS and Linux`.

### Task 4: Companion papkasi almashganda qayta ishga tushadi (Unix)

**Files:**
- Create: `apps/companion/src/core/relaunch-watch.ts`
- Modify: `apps/companion/src/main/main.ts`
- Test: `apps/companion/test/relaunch-watch.test.ts`

**Interfaces:**
- Produces: `watchAppReplaced(opts: { path: string; stat: (p: string) => { ino: number } | null; every: (ms: number, fn: () => void) => () => void; onReplaced: () => void }): () => void` — boshlanishdagi inode'ni eslab qoladi, har 60 000 ms tekshiradi; inode boshqacha bo'lsa bir marta `onReplaced`; `stat` null (papka vaqtincha yo'q) — hech narsa qilmaydi.

- [ ] **Step 1: Failing testlar:** inode o'zgarmasa chaqirilmaydi; o'zgarsa bir marta chaqiriladi va keyingi tekshiruvlarda takrorlanmaydi; `stat` null qaytarsa chaqirilmaydi; interval 60 000 ms.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/companion/test/relaunch-watch.test.ts` — FAIL.
- [ ] **Step 3: Implementatsiya.** `main.ts`da faqat `process.platform === 'linux' || 'darwin'` va paketlangan ilovada (`app.isPackaged`): `watchAppReplaced({ path: app.getAppPath(), stat: fs.statSync bilan, onReplaced` })`: Linux'da `app.relaunch(); app.exit(0)`; macOS'da faqat `app.exit(0)` (LaunchAgent `KeepAlive` qayta ochadi, `relaunch` ikki nusxa beradi).
- [ ] **Step 4:** test, `pnpm --filter @netschool/companion typecheck` (yoki `pnpm typecheck`), `pnpm exec biome check apps/companion` — PASS.
- [ ] **Step 5: Commit** `feat(companion): relaunch on macOS and Linux after the app folder is replaced`.

### Task 5: Reliz va paketlash: Unix `.nsu`

**Files:**
- Modify: `apps/companion/scripts/zip.mjs` (`writeZip`: `mode`da tur bitlari bo'lsa o'shani yozadi — havola `0o120777`, ma'lumot = maqsad), `apps/companion/scripts/pack-linux.mjs` (`updateZipOut`), `apps/companion/scripts/pack-mac.mjs` (`updateZipOut`, qaytish `{ pkg, updateZip }`), `apps/companion/scripts/pack-common.mjs` (`--update-zip <yo'l>`, `--pkg-version <v>`), tegishli `.d.mts`, `scripts/release.mjs` (`build [--os windows|linux|darwin] [--arch x64|arm64]`)
- Test: `apps/companion/test/pack-linux.test.ts`, `apps/companion/test/pack-mac.test.ts`, `apps/companion/test/release.test.ts`, `apps/companion/test/update-bundle.test.ts` (kerak bo'lsa)

**Interfaces:**
- Produces: `packLinux({..., updateZipOut?: string}) → { deb, rpm, updateZip? }`; `packMac({..., updateZipOut?: string}) → { pkg, updateZip? }`. Zip yozuvlari: Companion katalogiga nisbatan yo'llar (Linux `/opt/netschool/companion/` prefikssiz, macOS `/Library/NetSchool/companion/` prefikssiz) + ildizda `netschool-helper` (0755); `enroll` kirmaydi.

- [ ] **Step 1: Failing testlar:**
  - `writeZip` havola yozuvi `readZip({withModes:true})`da `0o120777` va maqsad baytlari bilan qaytadi; oddiy fayllar baytlari o'zgarmaydi (mavjud qotirilgan test).
  - pack-linux: `updateZipOut` bilan zip'da `netschool-helper` (0755, ELF), `netschool-companion` (0755), `chrome-sandbox` (`0o4755`), `resources/app/...` (0644); `/opt/` prefiksi yo'q; `enroll` yo'q; deb/rpm avvalgidek.
  - pack-mac: zip `codesign`dan keyin (soxta `tools.codesign` chaqiruvlari zip yozilishidan oldin); framework havolalari havola yozuvi; ildizda `netschool-helper`.
  - pack-mac: `..` elementli yoki mutlaq havola maqsadi va 5000 dan ortiq yozuv — yig'ish rad etiladi (helper `Extract` bilan bir xil qoida).
  - release: `build --os plan9` va `build --os windows --arch arm64` 2 kodi bilan foydalanish matnini chiqaradi va kalitni o'qimaydi.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/companion/test/pack-linux.test.ts apps/companion/test/pack-mac.test.ts apps/companion/test/release.test.ts` — FAIL.
- [ ] **Step 3: Implementatsiya.** Linux zip `files`dan (`mode` raqamga), macOS zip `codesign`dan keyin staging `root`ni aylanib (`lstat`: havola → `{ link }`, fayl → rejim). `runPackCli` `--update-zip` va `--pkg-version`ni `pack`ga uzatadi (standart: `package.json` versiyasi). `release.mjs`: argumentlar kalitdan oldin tekshiriladi; Windows yo'li o'zgarmaydi; Unix: `pack-linux.mjs|pack-mac.mjs --arch <a> --update-zip <out>/netschool-<os>-<a>-update.zip --pkg-version 0.0.<sequence>` (muhitda kalit va tartib raqami: pack CLI helper'ni o'zi yig'adi), so'ng `makeBundle({..., arch: amd64|arm64, os})` → `netschool-<version>-<os>-<arch>.nsu`; chiqishda qo'lda o'rnatish paketlari va `.nsu` yo'li.
- [ ] **Step 4:** shu testlar, `pnpm typecheck`, `pnpm exec biome check apps/companion scripts` — PASS.
- [ ] **Step 5: Commit** `feat(release): signed macOS and Linux update packages`.

### Task 6: Hub: arxitektura mos kelmasa rollout'ga kiritilmaydi

**Files:**
- Modify: `apps/api/src/db/schema.ts` (`softwarePackages.arch` text, nullable: faqat `nsu`), yangi drizzle migratsiya (`cd apps/api && pnpm exec drizzle-kit generate`), `apps/api/src/modules/software/catalog.service.ts` (`nsu` yuklashda manifest `arch`ini saqlash), `apps/api/src/modules/software/rollout.service.ts` (`#scopeDevices`da capability `architecture`, `arch_mismatch`), `packages/contracts` (target kodi bo'lsa ro'yxatga), `apps/web/src/i18n/strings.ts` (`software.code.arch_mismatch` uz/ru/en)
- Test: mavjud software rollout/catalog testlari (`apps/api/test/`da `software`)

**Interfaces:**
- Produces: `arch_mismatch` target kodi. Moslik: capability `architecture` `x64` → `amd64`, `arm64` → `arm64`; paket `arch` null (MSI, deb, rpm, pkg, eski nsu) yoki qurilma arxitekturasi noma'lum/boshqa qiymat — filtr qo'llanmaydi.

- [ ] **Step 1: Failing test:** `amd64` darwin `.nsu` uchun `update` amali: `x64` Mac `queued`, `arm64` Mac darhol `failed`/`arch_mismatch` (`os_mismatch` kabi), capability'siz qurilma filtrsiz.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/<software test>` — FAIL.
- [ ] **Step 3: Implementatsiya** `os_mismatch` naqshida; migratsiya drizzle-kit bilan.
- [ ] **Step 4:** testlar, `pnpm typecheck`, `pnpm lint` — PASS.
- [ ] **Step 5: Commit** `feat(api): skip devices whose architecture does not match the update`.

### Task 7: Hujjatlar

**Files:**
- Modify: `docs/adr/0021-self-update.md` ("Qo'shimcha: macOS/Linux"), `docs/adr/0029-unix-packages.md` (ochiq qolganlar: self-update bajarildi, paket menejeri bazasi va Companion qayta ishga tushishi), `docs/superpowers/plans/2026-10-27-netschool-roadmap.md` (P2e "Yo'q" ro'yxatidan Unix self-update chiqadi), `docs/install/linux.md`, `docs/install/macos.md` ("Paneldan yangilash" bo'limi: `release build --os … --arch …`, panelda yuklash va yangilash), `docs/poc/results/linux-helper-manual.md`, `docs/poc/results/macos-helper-manual.md` (yangi `pending` qatorlar: paneldan yangilash `done`; tasdiqsiz orqaga qaytish; Companion yangi versiyada qayta ochiladi)

- [ ] **Step 1:** Matnlarni yozing (o'zbekcha, mavjud uslub). ADR 0021 qoldiq risklari: macOS'da o'rnatuvchi helper `bootout`idan `Setsid` bilan omon qolishi haqiqiy Mac'da sinalmagan; runbook'da alohida `pending` qator.
- [ ] **Step 2:** `node scripts/poc/matrix.mjs` va `pnpm exec biome check .` — PASS.
- [ ] **Step 3: Commit** `docs(adr): macOS and Linux self-update`.
