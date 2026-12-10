# P2d — macOS va Linux: markaziy dastur o'rnatish (P2g) va OS cheklovlari (P2h), 2-bo'lak

Sana: 2026-12-10 · Holat: egasi `/goal` bilan savolsiz davom etishni so'ragan, qarorlar builder'niki · Bog'liq: [1-bo'lak spec](2026-12-10-p2d-unix-helper-design.md), [ADR 0027](../../adr/0027-unix-helper.md), [ADR 0018](../../adr/0018-software-distribution.md), [ADR 0022](../../adr/0022-os-restrictions.md)

## 1. Maqsad
Roadmap: markaziy dastur o'rnatish va OS cheklovlari **majburiy**, har qo'llab-quvvatlanadigan OS'da. 1-bo'lakdan keyin macOS/Linux helper'i hub'ga ulanadi, lekin dastur o'rnatmaydi va `os.*` bandlari `unsupported`. 2-bo'lak: Linux'da `.deb`/`.rpm`, macOS'da `.pkg` o'rnatish/yangilash; Linux'da standart foydalanuvchi tekshiruvi, paket menejerlari orqali o'rnatish taqiqi (polkit) va GNOME oboi qulfi (dconf); macOS'da OS cheklovlari halol `unsupported/mdm_required`.

## 2. Maqsadlar va anti-maqsadlar
Maqsadlar: IT admin Linux/macOS paketini katalogga yuklaydi va qurilmalarga tarqatadi, har qurilma natijasi halol; Linux'da baseline `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` qo'llanadi va drift qayta tuzatiladi.

Anti-maqsadlar:
- Noto'g'ri formatdagi paket (Windows MSI Linux'ga, `.rpm` Debian'ga) o'rnatishga urinish yoki "o'rnatildi" deyish.
- Imzosiz `.pkg` o'rnatish.
- Bajarilmagan cheklov `applied` (masalan KDE'da oboi qulfi, polkit yo'q tizimda taqiq).
- Taqiq paytida helper'ning o'zi (root) dastur o'rnata olmasligi.

## 3. Yondashuv
1-bo'lakdagi kabi: platformadan mustaqil `software` (tekshiruv, jurnal) va `osrules` (engine) qayta ishlatiladi, Unix portlari qo'shiladi. Muqobil — MeshCentral orqali skript ishga tushirish: CLAUDE.md taqiqlaydi (ixtiyoriy skript yo'q).

## 4. Qarorlar
- **Katalog.** Hub `.deb` va `.rpm` (`os=linux`), `.pkg` (`os=darwin`) qabul qiladi, `format` (`msi|nsu|deb|rpm|pkg`) saqlanadi; nom/versiya — mavjud yuklash parametrlari. Amal helper'ga `format` bilan yetadi; `os_mismatch` (1-bo'lak) shu yerda ham ishlaydi.
- **Ishonch.** Har amal sha256 bilan (mavjud). Linux: paket hub'ga IT admin yuklagani va imzolangan helper kanali orqali kelgani — ishonch manbai (GPG kalitlari boshqarilmaydi; ADR'da ochiq band). macOS: `.pkg` faqat `pkgutil --check-signature` Apple Developer ID imzosini ko'rsatsa o'rnatiladi, aks holda `failed/untrusted_publisher`.
- **Linux o'rnatish.** Paket menejeri helper tomonidan aniqlanadi: `.deb` — `apt-get install -y ./fayl.deb` (`DEBIAN_FRONTEND=noninteractive`), `.rpm` — `dnf install -y ./fayl.rpm` (yo'q bo'lsa `zypper`/`rpm -U`); mos menejer yo'q — `failed/format_unsupported`. O'chirish paket nomi bo'yicha (fayldan o'qiladi: `dpkg-deb -f … Package`, `rpm -qp --qf %{NAME}`). Bog'liqliklar tarmoq talab qilsa va yo'q bo'lsa — menejer xatosi `failed/install_failed` bilan.
- **macOS o'rnatish.** `installer -pkg <fayl> -target /`. O'chirish — `.pkg`'da standart usul yo'q: `uninstall` amali `failed/unsupported_os` (halol), yangilash — yangi `.pkg` o'rnatish.
- **Helper xususiyatlari.** Unix helper `features`ga `software` qo'shadi (o'rnatish porti bor bo'lsa); `update` (o'z-o'zini yangilash) hali yo'q (P2e).
- **Linux `os.standardUser`.** Konsol foydalanuvchisi `sudo`/`wheel`/`admin` guruhida bo'lsa `failed/user_is_admin`, aks holda `applied` (Windows engine semantikasi; hisobni o'zgartirmaydi).
- **Linux `os.blockAppInstall`.** `/etc/polkit-1/rules.d/49-netschool.rules`: root bo'lmagan foydalanuvchiga `org.freedesktop.packagekit.*`, `org.freedesktop.Flatpak.*`, `io.snapcraft.*` amallari `NO`. Standart foydalanuvchi `sudo`siz `apt`/`dnf` ishlata olmaydi (allaqachon). Qoida fayli qaytib o'qilsa va polkit o'rnatilgan bo'lsa `applied`; polkit yo'q — `failed/polkit_missing`. Vaqtincha olib turish (P2h) — fayl olib tashlanadi, muddat tugagach qaytariladi. **Chegara:** foydalanuvchi uy papkasidagi portable dastur/AppImage'ni ishga tushirishi bloklanmaydi (noexec mount — sinf kompyuterini buzish xavfi; ADR'da ochiq band). `os.allowedApps` Linux'da ta'sirsiz (imzo modeli yo'q).
- **Linux `os.lockWallpaper`.** GNOME/dconf: `/etc/dconf/profile/user` (`user-db:user`, `system-db:local`), `/etc/dconf/db/local.d/locks/netschool` (`/org/gnome/desktop/background/picture-uri`, `picture-uri-dark`, `picture-options`), `dconf update`. dconf yo'q yoki GNOME emas — `unsupported`. Mashina darajasida (Windows'dagi foydalanuvchi hive'i o'rniga); admin konsolda ham qulf turadi.
- **macOS `os.*`.** `failed`emas, `unsupported` kodi `mdm_required` (MDM profili kerak — egasi/IT qarori).
- **Drift.** 1-bo'lak `PolicyDriftInterval` bo'yicha qaytadan tekshiriladi, qayta yozish `repaired`.

## 5. Tekshirish
Go: format → buyruq tanlash (soxta runner), paket nomini o'qish, `.pkg` imzo natijasi tahlili, polkit/dconf fayl matni va ruxsatlari, engine Linux portlari bilan (applied/user_is_admin/polkit_missing/unsupported), vaqtincha olib turish. TS: katalog formatlari, `format` kontrakti, rollout. Haqiqiy Linux (Ubuntu/GNOME, Fedora) va macOS — runbook qatorlari `pending`.

## 6. Builder'ga qoldirilganlar
Fayl nomlari, menejerni aniqlash tartibi, polkit qoidasining aniq JS matni (qoida mazmunini o'zgartirmasdan).
