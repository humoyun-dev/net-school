# Mac kompyuterni NetSchool'ga o'rnatish (IT admin uchun)

Holat: **kod bor, haqiqiy Mac'da sinalmagan** ([ADR 0027](../adr/0027-unix-helper.md), [runbook](../poc/results/macos-helper-manual.md): hamma qator `pending`). Imzolangan va notarizatsiya qilingan paket (`.pkg`/`.app`) yo'q. **Unix uchun Companion paketi hali tayyor emas (P2e)**: tartib `install` → `enroll` (sudo bilan, repo'dan yig'ilgan `enroll.mjs`). Bu hujjat bugun mumkin bo'lgan qismni yozadi.

## 0. Kompyuterni tayyorlash

[Windows qo'llanmasidagi](windows.md#0-kompyuterni-tayyorlash-majburiy) fizik himoya talablari shu yerda ham amal qiladi: firmware parol (Apple Silicon'da Recovery cheklovi), FileVault, o'quvchi hisobi standart (`admin` guruhida emas). **Majburiy OS cheklovlari (dastur o'rnatish taqiqi, oboi qulfi) macOS'da faqat MDM profili bilan beriladi**; helper ularni bajarmaydi (`unsupported`, P2h).

## 1. Tayyorgarlik

- Binary: `pnpm build:helper` → `native/helper/dist/netschool-helper-darwin-arm64` (Apple Silicon) yoki `-darwin-amd64` (Intel). Binary imzolanmagan: boshqa kompyuterdan ko'chirilganda Gatekeeper to'xtatsa `xattr -d com.apple.quarantine <fayl>`.
- Companion daraxti: ichida `NetSchool Companion.app/Contents/MacOS/NetSchool Companion` bo'lgan papka. macOS uchun paketlash **hali yo'q** (P2e); `install` shu papkani `--companion-dir` bilan kutadi va `.app` bo'lmasa xato beradi.
- Screen Recording ruxsati: Companion miniaturasi uchun System Settings → Privacy & Security → Screen Recording'da NetSchool'ga ruxsat kerak (MDM PPPC profili bilan oldindan berish mumkin).

## 2. O'rnatish

Administrator sifatida (`sudo`), binary o'quvchi yoza olmaydigan papkada:

```bash
sudo ./netschool-helper-darwin-arm64 install --companion-dir /path/to/companion-dir
```

`install` binary'ni `/Library/NetSchool/helper/netschool-helper`ga, Companion daraxtini (`.app`, symlink'lar saqlanadi) `/Library/NetSchool/companion`ga nusxalaydi, `/Library/LaunchDaemons/uz.netschool.helper.plist` va `/Library/LaunchAgents/uz.netschool.companion.plist`ni yozadi, daemon'ni `launchctl bootstrap system` bilan yuklaydi. Root bo'lmasa chiqish kodi 5. Companion agenti keyingi grafik kirishda ishga tushadi.

Enrollment (hub'ga ulash): `install`dan **keyin**, administrator sifatida (`sudo`) Companion `enroll`ni ishga tushiring. U o'rnatilgan helper'ni (`/Library/NetSchool/helper/netschool-helper`) chaqiradi: `helper-key` (claim'dan oldin), hub'dan claim, so'ng `set-hub`. Helper o'rnatilmagan bo'lsa `enroll` token sarflamay chiqish kodi 2 bilan to'xtaydi.

```bash
sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <companion>/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>
```

Bu qadam hozircha repo'dan yig'ilgan `apps/companion/dist/enroll.mjs` bilan bajariladi (`pnpm --filter @netschool/companion build`); Unix uchun tayyor Companion paketi P2e'da. Qayta ro'yxatdan o'tkazish: `--force`. Ishlayotgan daemon hub mijozini eslab qoladi: qayta enroll'dan keyin `sudo launchctl kickstart -k system/uz.netschool.helper`.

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

Daemon `bootout` qilinadi, plist'lar, helper va Companion papkalari, shuningdek NetSchool yozgan brauzer siyosati (`/Library/Managed Preferences/com.google.Chrome.plist`, `com.microsoft.Edge.plist`; faqat NetSchool belgisi bor bo'lsa, MDM plist'i tegilmaydi) va native host manifestlari olib tashlanadi. Daemon yuklanib qolsa fayllar va holat saqlanadi va buyruq xato bilan tugaydi. Begona fayllar va Companion enrollment'i (`/Library/Application Support/NetSchool/companion`) o'chirilmaydi, xabar chiqadi. Keyin panelda kompyuterni **chiqarish**. O'quvchi fayllari o'chirilmaydi.

## 6. Dastur o'rnatish va OS cheklovlari ([ADR 0028](../adr/0028-unix-software-restrictions.md))

**Paket yuborish (IT admin).** Panel > Dasturlar > yuklash: `.pkg` fayl, keyin kompyuter, xona yoki guruhga o'rnatish. Helper `.pkg`ni faqat Apple **Developer ID Installer** imzosi bo'lsa o'rnatadi (`pkgutil --check-signature`, zanjir Apple Root CA bilan tugashi kerak); imzosiz, ad-hoc yoki o'z-o'zidan imzolangan paket `untrusted_publisher` bilan rad etiladi, tekshiruvning o'zi ishlamasa `signature_check_failed`. Muayyan noshir (Team ID) pinlanmaydi: istalgan Developer ID noshirining paketi o'tadi, shuning uchun faqat ishongan paketni yuklang. **O'chirish `.pkg` uchun yo'q** (`unsupported_os`): yangilash uchun yangi `.pkg` yuboring. `.deb`/`.rpm` macOS'ga hub'dan `os_mismatch` bilan rad etiladi (Mac OS'ini hisobotda yuborgan bo'lsa); hisobot bo'lmasa helper `format_unsupported` beradi. Eski hub/campus hub'lari `.pkg`ni bilmaydi: avval hub'ni yangilang.

**OS cheklovlari macOS'da yo'q.** Standart foydalanuvchi, dastur o'rnatish taqiqi va oboi qulfi (`os.*`) macOS'da `unsupported` kod `mdm_required` bilan ko'rinadi: ularni faqat MDM konfiguratsiya profili bilan bering; helper hech narsa yozmaydi va `applied` demaydi. O'quvchi `.pkg`ni o'zi o'rnata olishi va oboni o'zgartira olishi MDM'siz saqlanadi.

## 7. Hozircha yo'q

Qattiq blok, helper'ni yangilash (P2e), Companion'ni helper qayta ishga tushirishi: launchd `KeepAlive` yopilgan yoki qulagan Companion'ni qaytaradi, lekin standart foydalanuvchi o'z sessiyasida `launchctl bootout gui/$UID/uz.netschool.companion` qila oladi va Companion keyingi kirishgacha qaytmaydi (helper `restarting` ko'rsatadi, hub baseline'i esa helper tomonidan baribir qo'llanadi). Bu bo'shliq runbook'da tekshiriladi (27-qator).
