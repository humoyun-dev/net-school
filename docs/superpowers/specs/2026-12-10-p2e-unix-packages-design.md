# P2e — macOS va Linux paketlari (Companion + helper)

Sana: 2026-12-10 · Holat: egasi `/goal` bilan savolsiz davom etishni so'ragan, qarorlar builder'niki · Bog'liq: [ADR 0027](../../adr/0027-unix-helper.md), [ADR 0028](../../adr/0028-unix-software-restrictions.md), [ADR 0021](../../adr/0021-self-update.md), `apps/companion/scripts/pack-win.mjs`

## 1. Maqsad
P2d'dan keyin macOS/Linux helper'i tayyor, lekin o'quvchi kompyuteriga o'rnatadigan paket yo'q: Companion Electron ilovasi faqat Windows uchun yig'iladi. Bu ish: Linux uchun `.deb` va `.rpm`, macOS uchun `.pkg` — ichida Companion (Electron) va helper; o'rnatish helper'ni xizmat qilib ro'yxatdan o'tkazadi, keyin IT admin `enroll` qiladi.

## 2. Maqsadlar va anti-maqsadlar
Maqsadlar: bitta buyruq bilan paketlar yig'iladi (`pnpm --filter @netschool/companion pack:linux`, `pack:mac`); paket o'rnatilgach `/opt/netschool` (Linux) yoki `/Library/NetSchool` (macOS) joylashuvi (ADR 0027) to'liq, helper xizmati ishlaydi; o'chirish helper'ning `uninstall`ini chaqiradi.

Anti-maqsadlar: imzosiz paketni "imzolangan" deb ko'rsatish; egasining Mac'iga yoki boshqa haqiqiy kompyuterga sinov uchun o'rnatish; repo'ga kalit/sertifikat qo'yish.

Bu ishda yo'q: imzolash va notarization (sertifikat egasida — runbook/ochiq band), Unix uchun o'z-o'zini yangilash (`.nsu` Unix'da — keyingi bo'lak), MeshAgent'ni paket ichiga qo'shish (hub'dan alohida o'rnatiladi, Windows'dagidek).

## 3. Yondashuv
`pack-win.mjs` naqshi (A): `@electron/get` bilan SHASUMS tekshirilgan Electron zip, `resources/app` (oddiy build), fuse'lar, helper binari; Linux paketlari Docker'da standart vositalar bilan (`dpkg-deb`, `rpmbuild`), macOS paketi shu Mac'dagi `pkgbuild` bilan. Muqobil — electron-builder (yangi og'ir bog'liqlik, fuse/joylashuv nazorati kam) — rad.

## 4. Qarorlar
- **Linux tarkibi:** `/opt/netschool/companion/` (Electron linux, ijrochi `netschool-companion`, `resources/app`), `/opt/netschool/helper/netschool-helper`; `postinst`/`%post`: `/opt/netschool/helper/netschool-helper install --companion-dir /opt/netschool/companion` (helper o'z unit/autostart fayllarini yozadi); `prerm`/`%preun` (to'liq o'chirishda): `netschool-helper uninstall`. Paket nomi `netschool`, arxitektura amd64/arm64 (`x86_64`/`aarch64`), versiya Companion versiyasidan. Bog'liqliklar: Electron ish vaqti kutubxonalari (deb `Depends`, rpm `Requires` — minimal, Electron hujjatidagi ro'yxat).
- **macOS tarkibi:** `/Library/NetSchool/companion/NetSchool Companion.app` (Electron.app nomi va `Info.plist`: `CFBundleName`, `CFBundleIdentifier` = `uz.netschool.companion`, `LSUIElement`), `/Library/NetSchool/helper/netschool-helper`; o'zgartirilgan bundle ad-hoc imzolanadi (`codesign --force --deep -s -`, Apple Silicon talabi); `pkgbuild` `postinstall` skripti helper `install`ni chaqiradi. Paket imzosiz — ADR'da: Developer ID Installer sertifikati kelgach `productsign`.
- **Fuse'lar:** Windows'dagi kabi (RunAsNode o'chiq va b.) har ikki OS binarida; enroll Windows'dagi kabi `ELECTRON_RUN_AS_NODE` bilan — fuse holatini Windows bilan bir xil qiling (enroll ishlashi shart).
- **Enroll:** paketda `enroll` yordamchi skripti (`/opt/netschool/enroll`, macOS `/Library/NetSchool/enroll`) — `sudo` bilan Companion'ning `dist/enroll.mjs`ini ishga tushiradi (P2d tartibi: o'rnatish → enroll).
- **Tekshirish:** `.deb` ubuntu:24.04 konteynerida `apt-get install ./…deb`, `.rpm` fedora konteynerida `dnf install ./…rpm` — fayllar, ruxsatlar, `netschool-helper version`, `systemctl` yo'q konteynerda postinst xatosi aniq va paket o'rnatilgan holda qoladimi (yoki aniq yiqiladimi — qaror builder'niki, hujjatlansin); macOS `.pkg` — `pkgutil --payload-files`, `pkgutil --expand` bilan skriptlar; **o'rnatilmaydi**.

## 5. Tekshirish
Unit: fayl ro'yxati, control/spec matni, Info.plist o'zgarishlari, skriptlar matni. Integratsiya: Docker'da deb/rpm o'rnatish. Haqiqiy kompyuter: runbook qatorlari `pending`.

## 6. Builder'ga qoldirilganlar
Skript bo'linishi, bog'liqlik ro'yxatining aniq tarkibi, konteynerda systemd yo'qligi bilan ishlash usuli.
