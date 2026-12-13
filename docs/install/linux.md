# Linux kompyuterni NetSchool'ga o'rnatish (IT admin uchun)

Holat: **kod bor, haqiqiy Linux kompyuterda sinalmagan** ([ADR 0027](../adr/0027-unix-helper.md), [ADR 0029](../adr/0029-unix-packages.md), [runbook](../poc/results/linux-helper-manual.md): hamma qator `pending`). `.deb` va `.rpm` paketlari bor (P2e), lekin **imzosiz** (GPG/repo yo'q) va faqat Docker'dagi Ubuntu 24.04 va Fedora 41'da (arm64) o'rnatib sinalgan; x64 paket yig'iladi, lekin o'rnatilmagan. Tartib: paketni o'rnatish → `sudo /opt/netschool/enroll`.

## 0. Kompyuterni tayyorlash

[Windows qo'llanmasidagi](windows.md#0-kompyuterni-tayyorlash-majburiy) fizik himoya talablari shu yerda ham amal qiladi: BIOS/UEFI paroli, faqat ichki diskdan yuklash, Secure Boot, disk shifrlash (LUKS), o'quvchi hisobi standart. O'quvchi `sudo`, `wheel` yoki `admin` guruhida bo'lmasin. Qo'llab-quvvatlanadigan: systemd'li Linux (amd64 yoki arm64), grafik sessiya (Companion uchun).

## 1. Tayyorgarlik

- Binary: `pnpm build:helper` → `native/helper/dist/netschool-helper-linux-amd64` (yoki `-arm64`). Yig'ish `CGO_ENABLED=0`, tizimga kutubxona kerak emas. `pack:linux` helper'ni o'zi qayta yig'adi (faqat shu arch uchun), ELF belgisini baribir tekshiradi.
- Companion daraxti (qo'lda o'rnatish uchun): `/opt/netschool/companion/netschool-companion` bo'lib joylashadigan papka (Electron paketi); `install` shu papkani `--companion-dir` bilan kutadi va ichida `netschool-companion` bo'lmasa xato beradi. Paket buni o'zi beradi.
- Yo'llarda bo'sh joy, `%`, qo'shtirnoq yoki `\` bo'lmasin (systemd `ExecStart`).

## 2. O'rnatish

### 2.1. Paketdan (tavsiya)

Yig'ish (dasturchi mashinasida, Docker kerak; host'ga hech narsa o'rnatilmaydi):

```bash
pnpm --filter @netschool/companion pack:linux --arch x64     # yoki arm64
# → apps/companion/out/netschool_<ver>_<amd64|arm64>.deb va netschool-<ver>-1.<x86_64|aarch64>.rpm
```

O'rnatish (kompyuterda, root bilan):

```bash
sudo apt-get install ./netschool_<ver>_amd64.deb        # Debian/Ubuntu
sudo dnf install ./netschool-<ver>-1.x86_64.rpm         # Fedora/RHEL
sudo NETSCHOOL_ENROLL_TOKEN=nse_... /opt/netschool/enroll --hub https://<hub> --ca <hub-ca.pem>
```

Paket `/opt/netschool/{companion,helper}` va `/opt/netschool/enroll`ni qo'yadi, so'ng (`postinst`/`%post`) helper'ning `install`ini ishga tushiradi: systemd unit, Companion avtostarti, `enable --now`. Token `sudo`dan keyin, buyruq oldida beriladi (`sudo` muhitni tozalaydi: avval `export` qilingan o'zgaruvchi yetib bormaydi); muqobil: `--token nse_...`. `enroll` root bo'lmasa chiqish kodi 5 bilan to'xtaydi; qolgan bayroqlar va `--force` quyida (qo'lda o'rnatish bilan bir xil).

- **systemd'siz muhit** (konteyner, chroot, `/run/systemd/system` yo'q): paket o'rnatiladi, lekin helper xizmati yoqilmaydi, xabar chiqadi. systemd ishlay boshlagach bir marta: `sudo /opt/netschool/helper/netschool-helper install --companion-dir /opt/netschool/companion`.
- **Yangilash** (yangi paketni ustidan o'rnatish): `helper.key` va `device.json` saqlanadi, qayta `enroll` kerak emas; daemon qayta ishga tushadi. `pack:linux` bilan yig'ilgan paket versiyasi `0.0.0` (`release.mjs` paketi `0.0.<tartib raqami>`): xuddi shu versiyali paketni oddiy `install` bilan ustidan qo'yish hech narsa qilmaydi. Versiyani oshiring yoki `sudo apt-get install --reinstall ./netschool_<ver>_<arch>.deb` / `sudo dnf reinstall ./netschool-<ver>-1.<arch>.rpm` ishlating.
- **O'chirish:** `sudo apt remove netschool` / `sudo dnf remove netschool` helper'ning `uninstall`ini chaqiradi (5-bo'lim bilan bir xil natija). Yangilashda `uninstall` chaqirilmaydi.
- **O'chirish to'xtab qolsa:** deb `prerm` `set -e` bilan ishlaydi: `uninstall` xato bersa (masalan unit fayli bor, lekin systemd ishlamayapti: chroot yoki tiklangan disk obrazi), `apt remove` to'xtaydi. rpm'da ham xuddi shunday: `%preun` xatosi fatal, `dnf remove` to'xtaydi; yechim (quyida) ikkalasi uchun bir xil. Yechim: systemd ishlaydigan muhitda qayta urining. Mashina baribir tozalanayotgan bo'lsa, `prerm` helper'ni faqat u bajariladigan fayl bo'lsa chaqiradi: `sudo rm /opt/netschool/helper/netschool-helper` qilib `apt remove`ni takrorlang. Bu `uninstall`ni chetlab o'tadi, shuning uchun qolganini qo'lda tozalang (helper yo'q bo'lsa o'quvchi cheklovlarini hech kim qaytarmaydi). systemd ishlasa avval `sudo systemctl disable --now netschool-helper`, so'ng:
  - `/etc/systemd/system/netschool-helper.service` (keyin `sudo systemctl daemon-reload`), `/etc/xdg/autostart/netschool-companion.desktop`;
  - polkit taqiqi `/etc/polkit-1/rules.d/49-netschool.rules`;
  - dconf oboi qulfi `/etc/dconf/db/local.d/locks/netschool` (keyin `sudo dconf update`; `/etc/dconf/profile/user`ga tegilmaydi);
  - brauzer siyosati `/etc/opt/chrome/policies/managed/netschool.json` va `/etc/opt/edge/policies/managed/netschool.json`, native host manifestlari `/etc/opt/chrome/native-messaging-hosts/uz.netschool.web.json` va `/etc/opt/edge/native-messaging-hosts/uz.netschool.web.json`;
  - holat `/var/lib/netschool/helper` (`helper.key`, `device.json`, `hub-ca.pem`, jurnallar). `/var/lib/netschool/companion` (Companion enrollment'i) `uninstall` kabi qoladi.
- **`%post`/`postinst` yiqilsa** (systemd bor, lekin helper `install` xato berdi): deb paketni "sozlanmagan" qoldiradi (`sudo dpkg --configure -a` qayta uradi); rpm'da `%post` xatosi dizayn bo'yicha fatal emas: `rpm -i` kodi 0 bilan tugaydi va paket o'rnatilgan holda qoladi, lekin helper xabari va `warning: %post(netschool-...) scriptlet failed, exit status 1` ko'rinadi (Docker'da `rpm -i` bilan kuzatilgan; `dnf` chiqishi shu yo'lda sinalmagan). Skript xatoni yutmaydi (oldin chmod'ning kodi qaytib, hech narsa ko'rinmasdi), shuning uchun o'rnatish chiqishini o'qing: helper ishlamayotgan bo'lsa `systemctl status netschool-helper` ham tekshiriladi. Shu holatda `%preun` ham yiqiladi (`rpm -e`: `erase failed`), systemctl tuzalmaguncha o'chirib bo'lmaydi. Sababni tuzatib `sudo /opt/netschool/helper/netschool-helper install --companion-dir /opt/netschool/companion` ni qayta ishga tushiring.
- Qaramliklar: gtk3, nss, xss, xtst, atspi, gbm, alsa, xdg-utils. Paket imzosiz: yuklab olingan fayl yaxlitligini o'zingiz sha256 bilan tekshiring.

### 2.2. Qo'lda (paketsiz, repo'dan)

Administrator (root) sifatida, binary o'quvchi yoza olmaydigan papkada:

```bash
sudo ./netschool-helper-linux-amd64 install --companion-dir /path/to/companion-dir
```

`install` binary'ni `/opt/netschool/helper/netschool-helper`ga, Companion daraxtini `/opt/netschool/companion`ga nusxalaydi (manba allaqachon shu papka bo'lsa, masalan paketdan keyin `--companion-dir /opt/netschool/companion` bilan qayta ishga tushirilsa, nusxalanmaydi: paket fayllari va `chrome-sandbox` setuid biti o'zgarmaydi), systemd unit'ini va Companion avtostartini yozadi, `systemctl enable --now netschool-helper` qiladi. Root bo'lmasa chiqish kodi 5. Qayta o'rnatish xavfsiz: daemon `restart` qilinadi, holat saqlanadi.

Enrollment (hub'ga ulash): `install`dan **keyin**, administrator sifatida (`sudo`) Companion `enroll`ni ishga tushiring. U o'rnatilgan helper'ni (`/opt/netschool/helper/netschool-helper`) chaqiradi: `helper-key` (claim'dan oldin), hub'dan claim, so'ng `set-hub`. Helper o'rnatilmagan bo'lsa `enroll` token sarflamay chiqish kodi 2 bilan to'xtaydi.

```bash
sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <companion>/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>
```

Paketdan o'rnatilganda shu buyruq `sudo /opt/netschool/enroll ...` (o'rash skripti, Electron'ni Node sifatida ishga tushiradi). Qo'lda o'rnatishda repo'dan yig'ilgan `apps/companion/dist/enroll.mjs` ishlatiladi (`pnpm --filter @netschool/companion build`). Qayta ro'yxatdan o'tkazish: `--force`. Ishlayotgan daemon hub mijozini eslab qoladi: qayta enroll'dan keyin `systemctl restart netschool-helper` .

## 3. Fayllar qayerda

| Nima | Joy |
|---|---|
| Helper | `/opt/netschool/helper/netschool-helper` |
| Companion | `/opt/netschool/companion/` |
| Helper holati: `device.json`, `helper.key`, `hub-ca.pem`, jurnallar | `/var/lib/netschool/helper/` (root, 0700; fayllar 0600) |
| Daemon unit | `/etc/systemd/system/netschool-helper.service` |
| Companion avtostarti | `/etc/xdg/autostart/netschool-companion.desktop` (keyingi kirishda ishlaydi) |
| Chrome / Edge siyosati | `/etc/opt/chrome/policies/managed/netschool.json`, `/etc/opt/edge/policies/managed/netschool.json` |
| Native messaging manifestlari | `/etc/opt/chrome/native-messaging-hosts/`, `/etc/opt/edge/native-messaging-hosts/` |
| Companion va brauzer kengaytmasi o'rtasidagi soket | `$XDG_RUNTIME_DIR/netschool/web.sock` |

## 4. Tekshirish

```bash
systemctl status netschool-helper          # active (running)
journalctl -u netschool-helper -e          # helper loglari
```

Panelda kompyuter paydo bo'lsa (enrollment'dan keyin): "Helper <versiya>", overlay `soft` va sabab `hard_lock_unsupported` (Unix'da qattiq blok yo'q), `sas_block` yo'q.

Brauzer siyosati (baseline'dagi `browser.*` yoqilgach): Chrome'da `chrome://policy`, Edge'da `edge://policy` → "Reload policies". Siyosat `netschool.json` manbasidan va "OK" holatda ko'rinishi kerak; `chrome://extensions`da NetSchool kengaytmasi majburan o'rnatilgan, boshqa kengaytma qo'shib bo'lmaydi. Panel receipt'i `applied` faqat fayl yozilib qaytib o'qilganini bildiradi; brauzer qabul qilgani shu sahifada tekshiriladi.

MeshAgent `meshagent.service` nomli unit bo'lsa kuzatiladi: to'xtasa helper uni qayta ishga tushiradi. Unit yo'q bo'lsa hech narsa ishga tushirilmaydi va bir marta log yoziladi. MeshAgent'ni o'rnatish: [windows.md](windows.md#2-har-kompyuterda) dagi tartibning Linux muqobili (`mesh-agent-installer --arch x64`); hali sinalmagan.

## 5. O'chirish (faqat IT)

```bash
sudo /opt/netschool/helper/netschool-helper uninstall
```

Brauzer siyosati fayllari (`/etc/opt/{chrome,edge}/policies/managed/netschool.json`) va native host manifestlari ham olib tashlanadi.

Daemon to'xtatiladi, unit, avtostart, helper va Companion papkalari olib tashlanadi. Daemon to'xtamasa fayllar va holat saqlanadi va buyruq xato bilan tugaydi. Begona fayllar va Companion enrollment'i (`/var/lib/netschool/companion`) o'chirilmaydi, xabar chiqadi. MeshAgent alohida olib tashlanadi, keyin panelda kompyuterni **chiqarish**. O'quvchi fayllari o'chirilmaydi.

## 6. Dastur o'rnatish va OS cheklovlari ([ADR 0028](../adr/0028-unix-software-restrictions.md))

**Paket yuborish (IT admin).** Panel > Dasturlar > yuklash: `.deb` (Debian/Ubuntu) yoki `.rpm` (Fedora/RHEL/openSUSE), keyin kompyuter, xona yoki guruhga o'rnatish/o'chirish. Paket nomi va versiyasini o'zingiz kiritasiz; o'chirish paket nomini fayldan o'qiydi. Format kompyuter oilasiga mos bo'lishi kerak: `.rpm` Ubuntu'ga yoki `.deb` Fedora'ga `format_unsupported` bilan rad etiladi. Ishonch: paket sha256 bilan tekshiriladi va hub'ga IT admin yuklaganligi hamda imzolangan helper kanali orqali kelgani asos; GPG imzosi tekshirilmaydi, shuning uchun faqat o'zingiz ishongan paketni yuklang. Dpkg band bo'lsa (`unattended-upgrades`) amal `install_failed` bo'ladi, keyinroq qayta yuboring. Eski hub/campus hub'lari Unix paketini bilmaydi: avval hub'ni yangilang.

**Baseline cheklovlari** (`os.*`, panel > Siyosat):

| Band | Nima qiladi | Eslatma |
|---|---|---|
| `os.blockAppInstall` | `/etc/polkit-1/rules.d/49-netschool.rules`: standart foydalanuvchi GNOME Software/PackageKit, Flatpak va Snap orqali o'rnata olmaydi | helper (root) markaziy o'rnatishni baribir bajaradi; `polkit` yo'q bo'lsa `polkit_missing`; polkit <0.106 (masalan Ubuntu 22.04: 0.105) JS qoidani e'tiborsiz qoldiradi, shuning uchun helper `pkaction --version`ni ishga tushganda bir marta o'qiydi va eski/noma'lum bo'lsa `polkit_too_old` beradi; `flatpak install --user` polkit'dan o'tmasligi mumkin |
| `os.lockWallpaper` | dconf qulfi (`/etc/dconf/db/local.d/locks/netschool`): GNOME'da oboni o'zgartirib bo'lmaydi | mashina darajasida: qulf oddiy foydalanuvchi konsolda bo'lganda yoziladi va keyin admin kirganda ham turadi (engine adminga faqat qulfni olib tashlaydi, o'zi qulflamaydi; admin birinchi bo'lib kirsa qulf yozilmaydi, `user_is_admin`); `/etc/dconf/profile/user`da `user-db:user` bo'lmasa `dconf_profile_conflict`; `gnome-shell` yoki dconf yo'q mashinada (KDE, Cinnamon) `unsupported`; GNOME bilan birga boshqa ish stoli o'rnatilgan mashinada qulf faqat GNOME seansiga ta'sir qiladi |
| `os.standardUser` | konsol foydalanuvchisi `sudo`/`wheel`/`admin`da bo'lsa `user_is_admin` | hisobni o'zgartirmaydi: o'quvchilarni standart foydalanuvchi qiling |

**O'quvchi nima qila olmaydi / qila oladi.** Standart o'quvchi GUI (GNOME Software/PackageKit) va tizim darajasidagi Flatpak/Snap orqali dastur o'rnata olmaydi, GNOME'da oboni o'zgartira olmaydi. U baribir uy papkasidagi portativ ilova yoki AppImage'ni ishga tushira oladi (bloklanmaydi), `flatpak install --user` (`~/.local/share/flatpak`) esa polkit'dan o'tmasligi mumkin: ochiq band, runbook'da natija yoziladi, `allowedApps` ro'yxati Linux'da ta'sir qilmaydi, `sudo` huquqli foydalanuvchi esa `sudo apt` bilan polkit'ni chetlab o'tadi: o'quvchiga `sudo` bermang. Taqiq vaqtincha olib turilganda (panel) qoida fayli o'chadi va muddat tugagach qaytadi; qo'lda o'chirilsa helper qayta yozadi.

## 7. Paneldan yangilash ([ADR 0021](../adr/0021-self-update.md))

Reliz (dasturchi mashinasida, Docker kerak; reliz kaliti `~/.netschool/update-signing.key`):

```bash
node scripts/release.mjs build --os linux --arch x64     # yoki arm64
# → apps/companion/out/netschool_0.0.<n>_<arch>.deb, netschool-0.0.<n>-1.<arch>.rpm (qo'lda o'rnatish uchun)
#   va netschool-<versiya>-linux-<x64|arm64>.nsu (paneldan yangilash uchun)
```

Panelda **Dasturlar** → `.nsu`ni yuklash → "Yangilash" → xona/bino/kompyuterlar. Helper paketni imzo, OS, arxitektura va tartib raqami bo'yicha tekshiradi, yangi versiyani o'rnatadi va qayta ishga tushadi; yangi helper 3 daqiqada hub'ga ulanmasa eski versiya o'zi qaytadi (`rolled_back`). Dars paytida yangilanmaydi. systemd 240 yoki yangisi kerak (`systemd-run -p StandardOutput=append:`); eskisida natija `install_failed`, kompyuter eski versiyada qoladi. Muvaffaqiyatdan keyin `/opt/netschool/companion.old` keyingi yangilashgacha qoladi (eski Companion jarayoni uchun). Ishlayotgan Companion bir daqiqa ichida yangi versiyada qayta ochiladi. Paneldan yangilanishi uchun kompyuterga birinchi marta shu `release.mjs` bilan yig'ilgan paket o'rnatilgan bo'lishi kerak (`pack:linux` bilan yig'ilgan dev paketda kalit yo'q: `not_supported`). Yangilashdan keyin `dpkg -l`/`rpm -q` dastlabki versiyani ko'rsatadi; haqiqiy versiya panelda.

## 8. Hozircha yo'q

Qattiq blok va Ctrl+Alt+Del analogi, Companion'ni helper qayta ishga tushirishi. Paketda MeshAgent yo'q (alohida o'rnatiladi, 4-bo'lim). Paket Electron GUI'ni haqiqiy ish stolida ishga tushirib sinalmagan (Companion oynasi, `chrome-sandbox` setuid, x64 o'rnatish: runbook 37–43). Panelda bular `unsupported` yoki `soft` ko'rinadi. Haqiqiy Ubuntu/Fedora'da dastur va OS cheklovlari sinalmagan ([runbook](../poc/results/linux-helper-manual.md), 26–36).
