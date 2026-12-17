# Linux helper — qo'lda qabul runbook'i (P2d, Unix 1-bo'lak)

**Natija: hali o'tkazilmagan.** Hech narsa haqiqiy Linux kompyuterda ishga tushirilmagan: kod faqat Docker'dagi Linux'da va cross-vet bilan sinalgan ([ADR 0027](../../adr/0027-unix-helper.md)). To'ldirilguncha Linux qo'llab-quvvatlanadi deb hisoblanmaydi va release yo'q (spec §7.1). O'rnatish: [Linux](../../install/linux.md).

Sana: — · Kompyuter va OS versiyasi: — · Arxitektura: — · Hub commit: — · Helper versiyasi: —

## Tayyorgarlik

1. Test Linux kompyuter (systemd, grafik sessiya; imkon bo'lsa GNOME Wayland va X11 alohida), ikki hisob: **standart** o'quvchi va **admin** (`sudo`).
2. Hub ishlayapti, panelda xona bor. Chrome va Edge o'rnatilgan.
3. `pnpm build:helper` → `netschool-helper-linux-<arch>`; Companion daraxti (`netschool-companion` bilan) yoki 37–43-qatorlar uchun `.deb`/`.rpm` (`pnpm build:helper`, so'ng `pnpm --filter @netschool/companion pack:linux --arch <x64|arm64>`; [install/linux.md](../../install/linux.md) 2.1).
4. **Enrollment:** helper o'rnatilgandan **keyin** `sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <repo>/apps/companion/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>` (helper'ni o'zi chaqiradi). Hub bilan bog'liq qatorlar (7+) shundan keyin bajariladi.
5. Bir martalik mashina yoki snapshot: sinov o'rnatadi va o'chiradi.

Natija: `pending` | `ha` | `yo'q` | `qisman` | `not_tested` (mashina yo'q).

## Tekshiruvlar

| # | Tekshiruv | Kutilgan natija | Holat |
|---|---|---|---|
| 1 | `sudo netschool-helper install --companion-dir <papka>` (root) | Chiqish kodi 0; `systemctl status netschool-helper` active (running); `/opt/netschool/helper/netschool-helper`, unit va `/etc/xdg/autostart/netschool-companion.desktop` bor | pending |
| 2 | Xuddi shu buyruq oddiy foydalanuvchi sifatida (`sudo`siz) | Chiqish kodi 5, aniq xato, hech narsa yozilmagan | pending |
| 3 | Qayta o'rnatish (`install` yana) | Daemon `restart` bo'ladi, `/var/lib/netschool/helper` fayllari saqlanadi | pending |
| 4 | `sudo systemctl kill -s KILL netschool-helper` (yoki `kill -9`) | ~1-2 s ichida daemon qayta ishga tushadi (`Restart=always`), start-limit'ga tushib to'xtab qolmaydi (`StartLimitIntervalSec=0`) | pending |
| 5 | Standart foydalanuvchi: `systemctl stop netschool-helper`, `kill <pid>`, `rm /opt/netschool/helper/netschool-helper` | Hammasi rad etiladi (ruxsat yo'q); daemon ishlashda qoladi | pending |
| 6 | Fayl rejimlari: `stat -c '%a %U' /var/lib/netschool/helper /var/lib/netschool/helper/helper.key /var/lib/netschool/helper/device.json /etc/systemd/system/netschool-helper.service` | Papka `700 root`, `helper.key` va `device.json` `600 root`, unit `644 root`; standart foydalanuvchi holat papkasini o'qiy olmaydi | pending |
| 7 | Helper o'rnatilgach panelda kompyuter (paket yoki `install`, so'ng sudo `enroll`) | Kompyuter onlayn, Helper versiyasi ko'rinadi | pending |
| 8 | Xona plitkasi / capability: overlay | `classroom.overlay` `soft`, sabab `hard_lock_unsupported`; `classroom.sas_block` ko'rinmaydi; hech joyda `hard` yo'q | pending |
| 9 | Dars boshlab "bloklash" | Companion yumshoq blok ko'rsatadi; panel "kuchli" demaydi | pending |
| 10 | Inventar: adminlar | Administrator ro'yxatida `sudo`/`wheel`/`admin` a'zolari `uid:<n>` bilan; oddiy o'quvchi ro'yxatda yo'q; LDAP/SSSD admini ko'rinmasligi (ma'lum cheklov) qayd etiladi | pending |
| 11 | Konsol foydalanuvchisi: grafik kirish, so'ng chiqish; SSH sessiyasi bilan | Kirishda holatda foydalanuvchi; chiqishda `no_session`; SSH va greeter e'tiborga olinmaydi | pending |
| 12 | Companion aniqlanishi: kirishda avtostart ishga tushiradi; Companion'ni yopish | Holatda `companion` ishlayapti; yopilgach `restarting` (helper o'zi ishga tushirmaydi: ochiq masala) | pending |
| 13 | MeshAgent o'rnatilgan, `sudo systemctl stop meshagent` | Helper uni qayta ishga tushiradi, panelda MeshAgent onlayn; unit nomi `meshagent.service` ekani tasdiqlanadi (yoki haqiqiy nomi yoziladi) | pending |
| 14 | MeshAgent o'rnatilmagan (unit yo'q) | Hech narsa ishga tushirilmaydi, qayta ishga tushirish sikli yo'q, jurnalda bir marta "o'rnatilmagan" | pending |
| 15 | Baseline `browser.*` yoqilgach: `/etc/opt/chrome/policies/managed/netschool.json` va `/etc/opt/edge/...` yozilgan (`0644 root`) | Fayllar bor; receipt `applied`; `browser.onlyManaged` `unsupported` (`os.*` endi alohida: 30-36) | pending |
| 16 | `chrome://policy` (Reload policies) va `edge://policy` | NetSchool siyosatlari ko'rinadi, manba platform, holat OK; Chrome va Edge ikkalasida | pending |
| 17 | `chrome://extensions` / `edge://extensions` | NetSchool kengaytmasi majburan o'rnatilgan (o'chirib bo'lmaydi); boshqa kengaytma qo'shib bo'lmaydi (`ExtensionInstallBlocklist *`) | pending |
| 18 | Inkognito/InPrivate va DevTools (`F12`, `chrome://inspect`) | Baseline'da nima belgilangan bo'lsa shunday: yopiq yoki ruxsat (baseline qiymati yoziladi); mehmon va yangi profil qo'shish o'chiq | pending |
| 19 | Native messaging: brauzer kengaytmasi Companion'ga ulanadi (`$XDG_RUNTIME_DIR/netschool/web.sock` papka `700`) | Kengaytma Companion siyosatini oladi; papkani boshqa foydalanuvchi egallagan bo'lsa Companion rad etadi | pending |
| 20 | Wayland sessiyasi (GNOME) va X11'da Companion miniaturasi | Har ikkisi uchun natija yoziladi (Wayland uchun portal ruxsati kerak bo'lishi mumkin: P0c) | pending |
| 21 | Windows `.nsu` paketini Linux kompyuterga yangilash amali sifatida yuborish | Hub nishonni `failed/os_mismatch` bilan yaratadi; Unix'da `.nsu`ni yetkazadigan yo'l yo'q (`wrong_os` faqat unit testda tekshirilgan orqa himoya); fayllar o'zgarmaydi | pending |
| 22 | Linux `.nsu` (os: linux) yuborish | Unix'da self-update yo'q: helper `features = [software]` (`update` yo'q), hub nishonni yaratishda `failed/outdated` qiladi va amal helper'ga yetmaydi (P2e); Windows `.nsu` esa `os_mismatch` (Linux OS'i hisobotda bo'lsa); xatti-harakat yoziladi | pending |
| 23 | Qayta yuklash | Daemon o'zi ko'tariladi (`enable`), holat va siyosat saqlanadi; kirishdan keyin Companion ishga tushadi | pending |
| 24 | `sudo netschool-helper uninstall` | Daemon to'xtaydi, unit, avtostart, `/opt/netschool/{helper,companion}` olib tashlanadi; `/var/lib/netschool/companion` va begona fayllar qoladi; `/etc/opt/{chrome,edge}/policies/managed/netschool.json` va native host manifestlari o'chadi; qayta ishga tushishda daemon qaytmaydi | pending |
| 25 | Uninstall, daemon to'xtamasa (masalan `systemctl` ishlamasa) | Xato bilan tugaydi, fayllar va holat saqlanadi | pending |
| 26 | Ubuntu/Debian: panelda `.deb` yuklash (masalan `htop`), kompyuterga o'rnatish | Receipt `done`; `dpkg -l htop` o'rnatilgan; `/var/lib/netschool/helper/packages`da fayl qolmaydi; helper `apt-get` sandbox ogohlantirishi (`_apt`) bersa yoziladi; ishlayotgan dpkg qulfi (unattended-upgrades) bilan `DPkg::Lock::Timeout=300` kutadi, 5 daqiqadan keyin `install_failed`: natija qayd etiladi | pending |
| 27 | Xuddi shu `.deb`ni o'chirish; o'rnatilmagan paketni o'chirish | O'chiriladi (`done`); o'rnatilmagani `done/not_installed` | pending |
| 28 | Fedora: `.rpm` o'rnatish va o'chirish (`dnf`); openSUSE'da imzosiz `.rpm` (`zypper`) | Fedora'da `done`, `rpm -q`; openSUSE'da zypper imzosiz rpm'ni rad etishi mumkin (`install_failed`): natija yoziladi (`--no-gpg-checks` qo'shilmagan) | pending |
| 29 | `.rpm`ni Ubuntu'ga va `.deb`ni Fedora'ga yuborish | Receipt `failed/format_unsupported`, fayl yuklanmaydi, hech narsa o'rnatilmaydi (Ubuntu'da `rpm` binary bo'lsa ham) | pending |
| 30 | Baseline `os.blockAppInstall` yoqilgach, standart o'quvchi: GNOME Software'dan dastur o'rnatish, `flatpak install`, `snap install` | `/etc/polkit-1/rules.d/49-netschool.rules` bor, receipt `applied`; GNOME Software va tizim darajasidagi `flatpak install` / `snap install` ruxsat so'rab emas, rad bilan tugaydi; `flatpak install --user` (`~/.local/share/flatpak`) ishlaydi, polkit'dan o'tmaydi: natija yoziladi (ochiq band); eski polkit (Ubuntu 22.04, 0.105) mashinasida receipt `failed/polkit_too_old` va qoida fayli yozilmagan | pending |
| 31 | Qoida yoqiq paytda panel orqali markaziy `.deb` o'rnatish | Muvaffaqiyatli (helper root, polkit'dan o'tmaydi) | pending |
| 32 | Vaqtincha olib turish (istisno) va tugashi | Olib turishda qoida fayli yo'q va o'quvchi o'rnata oladi; muddat tugagach fayl qayta yoziladi va yana taqiq | pending |
| 33 | Qoida faylini qo'lda o'chirish (`sudo rm`) | Keyingi drift tekshiruvida qayta yoziladi, receipt `repaired` | pending |
| 34 | Baseline `os.lockWallpaper`: o'quvchi GNOME Settings > Background; `dconf update` natijasi, `/etc/dconf/profile/user` mazmuni | Oboi o'zgartirib bo'lmaydi (qulf), receipt `applied`; profilning mavjud qatorlari saqlangan; qulf oddiy foydalanuvchi konsolda bo'lganda yozilgan bo'lsa, admin kirganda ham turadi (receipt `user_is_admin`); admin birinchi bo'lib kirgan mashinada qulf yozilmaydi; qulf talaba kirgan paytda birinchi marta yoqilsa nima bo'lishi yoziladi (qulf darhol ta'sir qiladimi yoki keyingi kirishdami, `dconf update` natijasi); `user-db:user`siz profilda `dconf_profile_conflict` va fayl tegilmagan | pending |
| 35 | KDE yoki Cinnamon obrazi (`gsettings-desktop-schemas` sxema paketi o'rnatilgan, `gnome-shell` yo'q; yoki dconf yo'q mashina), GNOME va KDE birga o'rnatilgan mashina (qolgan bo'shliq sifatida yoziladi) va `polkit`siz mashina | Oboi qulfi `unsupported`; polkit yo'q bo'lsa `os.blockAppInstall` `failed/polkit_missing` va fayl yozilmagan | pending |
| 36 | Chegaralar: `sudo` huquqli foydalanuvchi `sudo apt install`; o'quvchi uyida AppImage/portativ binary; `os.standardUser` admin hisobda | `sudo apt` ishlaydi (polkit'dan o'tmaydi: o'quvchi standart foydalanuvchi bo'lishi shart); AppImage ishlaydi (bloklanmaydi); admin hisobda `failed/user_is_admin`; natijalar yoziladi | pending |
| 37 | Paketdan o'rnatish: Ubuntu/Debian'da `sudo apt-get install ./netschool_<ver>_<arch>.deb`, Fedora'da `sudo dnf install ./netschool-<ver>-1.<arch>.rpm` (haqiqiy ish stoli, systemd bor) | Paket o'rnatiladi; `/opt/netschool/{companion,helper}` va `/opt/netschool/enroll` bor; `systemctl status netschool-helper` active; unit va `/etc/xdg/autostart/netschool-companion.desktop` yozilgan; `netschool-helper version` ishlaydi (Docker'da ubuntu:24.04 va fedora:41 arm64 uchun o'rnatish tekshirilgan, haqiqiy kompyuterda emas) | pending |
| 38 | `sudo NETSCHOOL_ENROLL_TOKEN=nse_... /opt/netschool/enroll --hub https://<hub> --ca <hub-ca.pem>`; xuddi shu buyruq `sudo`siz | `sudo` bilan kompyuter hub'da onlayn; `sudo`siz chiqish kodi 5; helper o'rnatilmagan bo'lsa token sarflanmasdan kod 2 | pending |
| 39 | Companion GUI paketdan: kirishda avtostart, oyna/overlay ochiladi; `ls -l /opt/netschool/companion/chrome-sandbox` | `chrome-sandbox` `4755 root`; Electron sandbox bilan ishga tushadi (user namespace yo'q mashinada ham); yo'q bo'lsa `--no-sandbox` kerak emasligi yoki kerakligi yoziladi; Wayland va X11 alohida | pending |
| 40 | Yangilash: yangi versiyali paketni ustidan o'rnatish (`apt-get install ./...deb`, `dnf upgrade ./...rpm`) | `helper.key` va `device.json` saqlanadi, qayta `enroll` kerak emas, kompyuter onlayn qoladi; daemon qayta ishga tushadi; `uninstall` chaqirilmaydi; versiya o'zgarmasa (`0.0.0`) oddiy `install` no-op: `apt-get install --reinstall` / `dnf reinstall` ishlatiladi | pending |
| 41 | O'chirish: `sudo apt remove netschool` / `sudo dnf remove netschool` | Helper `uninstall` ishlaydi: daemon, unit, avtostart, `/opt/netschool` olib tashlanadi; `/var/lib/netschool/companion` va begona fayllar qoladi (24-qator bilan bir xil); panelda kompyuter keyin qo'lda chiqariladi | pending |
| 42 | O'chirish to'xtab qolishi: `uninstall` xato bersa (masalan unit bor, systemd ishlamaydi) `apt remove` | deb `prerm` `apt remove`ni to'xtatadi; hujjatdagi yechim (`netschool-helper`ni o'chirib takrorlash) ishlaydi; rpm'da `%preun` xatosi ham `dnf remove`ni to'xtatadi (xuddi shu yechim); rpm `%post` xatosida `rpm -i` kodi 0 va `warning: %post ... scriptlet failed` chiqadi, paket o'rnatilgan qoladi (Docker'da kuzatilgan; `dnf` chiqishi va haqiqiy kompyuterda yoziladi) | pending |
| 43 | x64 (amd64/x86_64) paketni x64 kompyuterga o'rnatish; systemd'siz muhitda (konteyner) o'rnatish | x64 paket 37–41 kabi ishlaydi (hozircha faqat arm64 Docker'da o'rnatib sinalgan); systemd'siz muhitda paket o'rnatiladi, helper yoqilmaydi va xabar chiqadi, keyin qo'lda `netschool-helper install --companion-dir /opt/netschool/companion` ishlaydi va `chrome-sandbox` `4755` qoladi | pending |
| 44 | Paneldan yangilash: `release.mjs build --os linux` `.nsu`ini yuklash, "Yangilash" bitta kompyuterga | Natija `done`; panelda yangi versiya; `systemctl status netschool-update` (transient unit) tugagan, `update.log`da o'rnatuvchi chiqishi; `chrome-sandbox` `4755`; `/opt/netschool/helper.old` yo'q, `companion.old` ataylab qoladi (eski Companion jarayoni uchun; keyingi yangilash yoki `uninstall` o'chiradi); qayta ochilgan Companion yangi versiya (`/proc/<pid>/exe` `companion.old`ga emas) | pending |
| 45 | Orqaga qaytish: ataylab buzilgan reliz (hub'ga ulanmaydigan helper) | 3 daqiqadan keyin eski helper va Companion qaytadi, natija `rolled_back`, kompyuter onlayn | pending |
| 46 | Ishlayotgan Companion yangilangach | ~1 daqiqada yangi versiyada qayta ochiladi (o'quvchi qayta kirmaydi) | pending |
| 47 | Noto'g'ri arxitektura (`arm64` `.nsu` x64 kompyuterga) | Rollout'ga kirmaydi, panelda `arch_mismatch` | pending |

## Natijalar

Hamma qator `pending`. To'ldirilgach [capability matrix](../capability-matrix.md) dalil bilan yangilanadi; shu paytgacha Linux unda `not_tested`. Kutilgandan chetlanish bo'lsa shu yerga va [ADR 0027](../../adr/0027-unix-helper.md) va [ADR 0028](../../adr/0028-unix-software-restrictions.md)ga yoziladi.
