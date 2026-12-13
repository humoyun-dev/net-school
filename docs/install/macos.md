# Mac kompyuterni NetSchool'ga o'rnatish (IT admin uchun)

Holat: **kod bor, haqiqiy Mac'da sinalmagan** ([ADR 0027](../adr/0027-unix-helper.md), [ADR 0029](../adr/0029-unix-packages.md), [runbook](../poc/results/macos-helper-manual.md): hamma qator `pending`). `.pkg` bor (P2e), lekin **imzosiz**, `.app` esa faqat ad-hoc imzolangan; Developer ID imzosi va notarizatsiya yo'q (sertifikat egasida). Paket yig'ilgan va tarkibi tekshirilgan, lekin hech bir Mac'da o'rnatilmagan va ishga tushirilmagan. Tartib: `.pkg`ni o'rnatish → `sudo /Library/NetSchool/enroll`.

## 0. Kompyuterni tayyorlash

[Windows qo'llanmasidagi](windows.md#0-kompyuterni-tayyorlash-majburiy) fizik himoya talablari shu yerda ham amal qiladi: firmware parol (Apple Silicon'da Recovery cheklovi), FileVault, o'quvchi hisobi standart (`admin` guruhida emas). **Majburiy OS cheklovlari (dastur o'rnatish taqiqi, oboi qulfi) macOS'da faqat MDM profili bilan beriladi**; helper ularni bajarmaydi (`unsupported`, P2h).

## 1. Tayyorgarlik

- Binary: `pnpm build:helper` → `native/helper/dist/netschool-helper-darwin-arm64` (Apple Silicon) yoki `-darwin-amd64` (Intel). `pack:mac` helper'ni o'zi qayta yig'adi (faqat shu arch uchun), Mach-O belgisini baribir tekshiradi. Qo'lda ko'chirilgan binary imzolanmagan: Gatekeeper to'xtatsa `xattr -d com.apple.quarantine <fayl>`.
- Companion daraxti (qo'lda o'rnatish uchun): ichida `NetSchool Companion.app/Contents/MacOS/NetSchool Companion` bo'lgan papka; `install` shu papkani `--companion-dir` bilan kutadi va `.app` bo'lmasa xato beradi. `.pkg` buni o'zi beradi.
- Screen Recording ruxsati: Companion miniaturasi uchun System Settings → Privacy & Security → Screen Recording'da NetSchool'ga ruxsat kerak (MDM PPPC profili bilan oldindan berish mumkin).

## 2. O'rnatish

### 2.1. `.pkg`dan (tavsiya)

Yig'ish (Mac'da, `pkgbuild` shu yerda ishlaydi; paket o'rnatilmaydi va ishga tushirilmaydi):

```bash
pnpm --filter @netschool/companion pack:mac --arch arm64     # yoki x64
# → apps/companion/out/netschool-<ver>-<x64|arm64>.pkg
```

O'rnatish (kompyuterda, admin):

```bash
sudo installer -pkg netschool-<ver>-arm64.pkg -target /
sudo NETSCHOOL_ENROLL_TOKEN=nse_... /Library/NetSchool/enroll --hub https://<hub> --ca <hub-ca.pem>
```

Yoki MDM orqali (MDM `.pkg`ni o'zi tarqatadi). **Finder'da ikki marta bosish ishlamaydi:** `.pkg` imzosiz, `.app` esa faqat ad-hoc imzolangan, Gatekeeper to'xtatadi; shu sabab `installer` yoki MDM. `installer` bilan o'rnatilgan fayllarga quarantine qo'yilmaydi; `.pkg` boshqa Mac'dan yuklab olingan bo'lsa Gatekeeper holati haqiqiy Mac'da tasdiqlanmagan (runbook 37).

Paket `/Library/NetSchool/companion/NetSchool Companion.app`, `/Library/NetSchool/helper/netschool-helper` va `/Library/NetSchool/enroll`ni qo'yadi, so'ng `postinstall` helper'ning `install`ini ishga tushiradi (daemon va Companion avtostarti). Token `sudo`dan keyin, buyruq oldida beriladi (`sudo` muhitni tozalaydi: avval `export` qilingan o'zgaruvchi yetib bormaydi); muqobil: `--token nse_...`. `enroll` root bo'lmasa chiqish kodi 5 bilan to'xtaydi; Companion agenti keyingi grafik kirishda ishga tushadi.

- Paket `-target /` dan boshqa tomga (boshqa disk) o'rnatilsa `postinstall` ogohlantirish chiqaradi va ishlayotgan tizimga tegmaydi: helper xizmati yoqilmaydi.
- **Yangilash** (yangi `.pkg`ni ustidan o'rnatish): `helper.key` va `device.json` saqlanadi (`/Library/Application Support/NetSchool/helper`), qayta `enroll` kerak emas. Paket `BundleIsRelocatable=false` va versiya tekshiruvisiz yig'ilgan: Installer `.app`ni foydalanuvchi ko'chirgan joyda emas, doim `/Library/NetSchool/companion`da yangilaydi.
- **O'chirish:** macOS'da paketni o'chirish buyrug'i yo'q, 5-bo'limdagi qadamlar.

### 2.2. Qo'lda (paketsiz, repo'dan)

Administrator sifatida (`sudo`), binary o'quvchi yoza olmaydigan papkada:

```bash
sudo ./netschool-helper-darwin-arm64 install --companion-dir /path/to/companion-dir
```

`install` binary'ni `/Library/NetSchool/helper/netschool-helper`ga, Companion daraxtini (`.app`, symlink'lar saqlanadi) `/Library/NetSchool/companion`ga nusxalaydi, `/Library/LaunchDaemons/uz.netschool.helper.plist` va `/Library/LaunchAgents/uz.netschool.companion.plist`ni yozadi, daemon'ni `launchctl bootstrap system` bilan yuklaydi. Root bo'lmasa chiqish kodi 5. Companion agenti keyingi grafik kirishda ishga tushadi.

Enrollment (hub'ga ulash): `install`dan **keyin**, administrator sifatida (`sudo`) Companion `enroll`ni ishga tushiring. U o'rnatilgan helper'ni (`/Library/NetSchool/helper/netschool-helper`) chaqiradi: `helper-key` (claim'dan oldin), hub'dan claim, so'ng `set-hub`. Helper o'rnatilmagan bo'lsa `enroll` token sarflamay chiqish kodi 2 bilan to'xtaydi.

```bash
sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <companion>/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>
```

`.pkg`dan o'rnatilganda shu buyruq `sudo /Library/NetSchool/enroll ...` (o'rash skripti, Electron'ni Node sifatida ishga tushiradi). Qo'lda o'rnatishda repo'dan yig'ilgan `apps/companion/dist/enroll.mjs` ishlatiladi (`pnpm --filter @netschool/companion build`). Qayta ro'yxatdan o'tkazish: `--force`. Ishlayotgan daemon hub mijozini eslab qoladi: qayta enroll'dan keyin `sudo launchctl kickstart -k system/uz.netschool.helper`.

## 3. Fayllar qayerda

| Nima | Joy |
|---|---|
| Helper | `/Library/NetSchool/helper/netschool-helper` |
| Companion | `/Library/NetSchool/companion/NetSchool Companion.app` |
| Helper holati: `device.json`, `helper.key`, `hub-ca.pem`, jurnallar | `/Library/Application Support/NetSchool/helper/` (root, 0700; fayllar 0600) |
| Daemon | `/Library/LaunchDaemons/uz.netschool.helper.plist` |
| Companion avtostarti | `/Library/LaunchAgents/uz.netschool.companion.plist` (Aqua sessiyasi) |
| Chrome / Edge siyosati | `/Library/Managed Preferences/com.google.Chrome.plist`, `com.microsoft.Edge.plist` |
| Native messaging manifestlari | `/Library/Google/Chrome/NativeMessagingHosts/`, `/Library/Microsoft/Edge/NativeMessagingHosts/` |
| Companion va brauzer kengaytmasi o'rtasidagi soket | `~/Library/Application Support/NetSchool/web.sock` |

## 4. Tekshirish

```bash
sudo launchctl print system/uz.netschool.helper    # state = running
```

Panelda kompyuter paydo bo'lsa (enrollment'dan keyin): "Helper <versiya>", overlay `soft` va sabab `hard_lock_unsupported` (Unix'da qattiq blok yo'q), `sas_block` yo'q.

Brauzer siyosati (baseline'dagi `browser.*` yoqilgach): Chrome'da `chrome://policy`, Edge'da `edge://policy` → "Reload policies". Siyosat "OK" holatda va majburiy sifatida ko'rinishi kerak. **MDM bilan boshqariladigan Mac'da** `/Library/Managed Preferences/com.google.Chrome.plist` MDM'niki bo'ladi: helper `netschool-managed` belgisi yo'q plist'ni ezmaydi va o'chirmaydi, panelda `browser.*` receipt'i `failed`. Bunday Mac'da brauzer siyosatini MDM profili bilan bering. Receipt `applied` faqat fayl yozilib qaytib o'qilganini bildiradi; Chrome qabul qilgani `chrome://policy`da tekshiriladi.

MeshAgent `system/meshagent` label bilan yuklangan bo'lsa kuzatiladi: to'xtasa helper `launchctl kickstart -k system/meshagent` qiladi. Label yo'q bo'lsa hech narsa ishga tushirilmaydi va bir marta log yoziladi.

## 5. O'chirish (faqat IT)

```bash
sudo /Library/NetSchool/helper/netschool-helper uninstall
```

`.pkg`ni o'chirish uchun alohida buyruq yo'q: shu `uninstall`, so'ng Installer'ning o'rnatish yozuvini olib tashlang:

```bash
sudo pkgutil --forget uz.netschool.pkg
sudo rm -rf /Library/NetSchool   # `uninstall` helper va Companion papkalarini oladi, `enroll` va papkaning o'zi qoladi
```

Daemon `bootout` qilinadi, plist'lar, helper va Companion papkalari, shuningdek NetSchool yozgan brauzer siyosati (`/Library/Managed Preferences/com.google.Chrome.plist`, `com.microsoft.Edge.plist`; faqat NetSchool belgisi bor bo'lsa, MDM plist'i tegilmaydi) va native host manifestlari olib tashlanadi. Daemon yuklanib qolsa fayllar va holat saqlanadi va buyruq xato bilan tugaydi. Begona fayllar va Companion enrollment'i (`/Library/Application Support/NetSchool/companion`) o'chirilmaydi, xabar chiqadi. Keyin panelda kompyuterni **chiqarish**. O'quvchi fayllari o'chirilmaydi.

## 6. Dastur o'rnatish va OS cheklovlari ([ADR 0028](../adr/0028-unix-software-restrictions.md))

**Paket yuborish (IT admin).** Panel > Dasturlar > yuklash: `.pkg` fayl, keyin kompyuter, xona yoki guruhga o'rnatish. Helper `.pkg`ni faqat Apple **Developer ID Installer** imzosi bo'lsa o'rnatadi (`pkgutil --check-signature`, zanjir Apple Root CA bilan tugashi kerak); imzosiz, ad-hoc yoki o'z-o'zidan imzolangan paket `untrusted_publisher` bilan rad etiladi, tekshiruvning o'zi ishlamasa `signature_check_failed`. Muayyan noshir (Team ID) pinlanmaydi: istalgan Developer ID noshirining paketi o'tadi, shuning uchun faqat ishongan paketni yuklang. **O'chirish `.pkg` uchun yo'q** (`unsupported_os`): yangilash uchun yangi `.pkg` yuboring. `.deb`/`.rpm` macOS'ga hub'dan `os_mismatch` bilan rad etiladi (Mac OS'ini hisobotda yuborgan bo'lsa); hisobot bo'lmasa helper `format_unsupported` beradi. Eski hub/campus hub'lari `.pkg`ni bilmaydi: avval hub'ni yangilang.

**OS cheklovlari macOS'da yo'q.** Standart foydalanuvchi, dastur o'rnatish taqiqi va oboi qulfi (`os.*`) macOS'da `unsupported` kod `mdm_required` bilan ko'rinadi: ularni faqat MDM konfiguratsiya profili bilan bering; helper hech narsa yozmaydi va `applied` demaydi. O'quvchi `.pkg`ni o'zi o'rnata olishi va oboni o'zgartira olishi MDM'siz saqlanadi.

## 7. Paneldan yangilash ([ADR 0021](../adr/0021-self-update.md))

Reliz (shu Mac'da, `pkgbuild` va `codesign` bilan; reliz kaliti `~/.netschool/update-signing.key`):

```bash
node scripts/release.mjs build --os darwin --arch arm64   # yoki x64
# → apps/companion/out/netschool-0.0.<n>-<arch>.pkg (qo'lda o'rnatish uchun)
#   va netschool-<versiya>-darwin-<amd64|arm64>.nsu (paneldan yangilash uchun)
```

Panelda **Dasturlar** → `.nsu`ni yuklash → "Yangilash". Intel va Apple Silicon Mac'lar uchun alohida `.nsu` kerak: mos kelmaydigan Mac rollout'ga kirmaydi (`arch_mismatch`). Helper tekshiradi, yangi versiyani o'rnatadi; yangi helper 3 daqiqada hub'ga ulanmasa eskisi qaytadi. Companion yangilangach bir daqiqa ichida yopiladi va LaunchAgent uni yangi versiyada ochadi; ad-hoc imzo sabab macOS Screen Recording ruxsatini qayta so'rashi mumkin. Birinchi o'rnatish `release.mjs` paketidan bo'lishi kerak (`pack:mac` dev paketida kalit yo'q). Yangilashdan keyin `pkgutil` dastlabki versiyani ko'rsatadi.

## 8. Hozircha yo'q

Qattiq blok, paketda MeshAgent yo'q, imzo va notarizatsiya (Developer ID Application va Installer sertifikatlari kelgach: `productsign`, ichkaridan-tashqariga imzolash), Companion'ni helper qayta ishga tushirishi: launchd `KeepAlive` yopilgan yoki qulagan Companion'ni qaytaradi, lekin standart foydalanuvchi o'z sessiyasida `launchctl bootout gui/$UID/uz.netschool.companion` qila oladi va Companion keyingi kirishgacha qaytmaydi (helper `restarting` ko'rsatadi, hub baseline'i esa helper tomonidan baribir qo'llanadi). Bu bo'shliq runbook'da tekshiriladi (27-qator).
