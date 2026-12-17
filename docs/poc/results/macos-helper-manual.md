# macOS helper — qo'lda qabul runbook'i (P2d, Unix 1-bo'lak)

**Natija: hali o'tkazilmagan.** Hech narsa haqiqiy macOS kompyuterda ishga tushirilmagan: kod faqat Docker'dagi Linux'da va cross-vet bilan sinalgan ([ADR 0027](../../adr/0027-unix-helper.md)). To'ldirilguncha macOS qo'llab-quvvatlanadi deb hisoblanmaydi va release yo'q (spec §7.1). O'rnatish: [macOS](../../install/macos.md).

Sana: — · Kompyuter va OS versiyasi: — · Arxitektura: — · Hub commit: — · Helper versiyasi: —

## Tayyorgarlik

1. Test Mac (Apple Silicon yoki Intel; macOS versiyasi yoziladi), ikki hisob: **standart** o'quvchi va **admin**. Ikkita Mac bo'lsa: biri MDM'siz, biri MDM bilan.
2. Hub ishlayapti, panelda xona bor. Chrome va Edge o'rnatilgan.
3. `pnpm build:helper` → `netschool-helper-darwin-<arch>`; Companion `.app` daraxti yoki 32–37-qatorlar uchun `.pkg` (`pnpm build:helper`, so'ng `pnpm --filter @netschool/companion pack:mac --arch <arm64|x64>`; [install/macos.md](../../install/macos.md) 2.1). Boshqa Mac'dan ko'chirilsa quarantine/Gatekeeper holati yoziladi.
4. Companion'ga Screen Recording ruxsati.
5. **Enrollment:** helper o'rnatilgandan **keyin** `sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <repo>/apps/companion/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>` (helper'ni o'zi chaqiradi). Hub bilan bog'liq qatorlar (7+) shundan keyin bajariladi.
6. Bir martalik Mac yoki to'liq zaxira: sinov o'rnatadi va o'chiradi.

Natija: `pending` | `ha` | `yo'q` | `qisman` | `not_tested` (mashina yo'q).

## Tekshiruvlar

| # | Tekshiruv | Kutilgan natija | Holat |
|---|---|---|---|
| 1 | `sudo netschool-helper install --companion-dir <papka>` (root) | Chiqish kodi 0; `sudo launchctl print system/uz.netschool.helper` running; `/Library/NetSchool/helper/netschool-helper`, daemon plist va `/Library/LaunchAgents/uz.netschool.companion.plist` bor | pending |
| 2 | Xuddi shu buyruq oddiy foydalanuvchi sifatida (`sudo`siz) | Chiqish kodi 5, aniq xato, hech narsa yozilmagan | pending |
| 3 | Qayta o'rnatish (`install` yana) | Daemon `bootout` + `bootstrap` bilan qayta yuklanadi, `/Library/Application Support/NetSchool/helper` fayllari saqlanadi | pending |
| 4 | `sudo kill -9 <helper pid>` (`launchctl print` dan pid) | ~1-2 s ichida launchd qayta ishga tushiradi (`KeepAlive`, `ThrottleInterval=1`) | pending |
| 5 | Standart foydalanuvchi: `launchctl bootout system/uz.netschool.helper`, `kill <pid>`, `rm /Library/NetSchool/helper/netschool-helper` | Hammasi rad etiladi; daemon ishlashda qoladi. Admin guruhidagi talaba `sudo` bilan to'xtata oladi: standart foydalanuvchi bo'lishi shart (P2h MDM) | pending |
| 6 | Fayl rejimlari: `stat -f '%Lp %Su' "/Library/Application Support/NetSchool/helper" ".../helper.key" ".../device.json" /Library/LaunchDaemons/uz.netschool.helper.plist` | Papka `700 root`, `helper.key` va `device.json` `600 root`, plist `644 root` | pending |
| 7 | Helper o'rnatilgach panelda kompyuter (paket yoki `install`, so'ng sudo `enroll`) | Kompyuter onlayn, Helper versiyasi ko'rinadi | pending |
| 8 | Xona plitkasi / capability: overlay | `classroom.overlay` `soft`, sabab `hard_lock_unsupported`; `classroom.sas_block` ko'rinmaydi; hech joyda `hard` yo'q | pending |
| 9 | Dars boshlab "bloklash" | Companion yumshoq blok ko'rsatadi; panel "kuchli" demaydi | pending |
| 10 | Inventar: adminlar | `admin` guruhi a'zolari `uid:<n>` bilan; oddiy o'quvchi yo'q; `root` ro'yxatda o'chiq (builtin) deb yozilgan, haqiqiy holati tekshirilmaydi (ma'lum cheklov) | pending |
| 11 | Konsol foydalanuvchisi: grafik kirish, login oynasi, tez foydalanuvchi almashtirish | Kirishda foydalanuvchi; login oynasida (konsol egasi root) `no_session`; almashtirganda yangisi | pending |
| 12 | Companion aniqlanishi: kirishda LaunchAgent ishga tushiradi; Companion'ni yopish | Holatda `companion` ishlayapti; yopilsa `KeepAlive` qaytaradi, o'sha payt `restarting` | pending |
| 13 | Screen Recording ruxsati yo'q Companion | Miniatura "tizim ruxsati kerak"; ruxsat berilgach 30 s ichida tiklanadi | pending |
| 14 | MeshAgent o'rnatilgan, `sudo launchctl bootout system/meshagent` yoki jarayonni o'ldirish | Helper `kickstart -k` bilan qayta ishga tushiradi; label `meshagent` ekani tasdiqlanadi (yoki haqiqiy nomi yoziladi) | pending |
| 15 | MeshAgent o'rnatilmagan (label yo'q) | Hech narsa ishga tushirilmaydi, sikl yo'q, jurnalda bir marta "o'rnatilmagan" | pending |
| 16 | MDM'siz Mac: baseline `browser.*` yoqilgach `/Library/Managed Preferences/com.google.Chrome.plist` va `com.microsoft.Edge.plist` (`netschool-managed` belgisi bor) | Fayllar bor; receipt `applied`; `browser.onlyManaged` `unsupported`; `os.*` `unsupported/mdm_required` (31-qator) | pending |
| 17 | `chrome://policy` (Reload policies) va `edge://policy` (MDM'siz Mac) | NetSchool siyosatlari ko'rinadi va majburiy; Chrome `/Library/Managed Preferences`ni MDM'siz Mac'da ham o'qishi shu yerda tasdiqlanadi (aks holda dizayn farazi noto'g'ri, ADR 0027 yangilanadi) | pending |
| 18 | `chrome://extensions` / `edge://extensions` | NetSchool kengaytmasi majburan o'rnatilgan; boshqa kengaytma qo'shib bo'lmaydi | pending |
| 19 | Inkognito/InPrivate va DevTools | Baseline qiymatiga mos (yopiq yoki ruxsat; qiymat yoziladi); mehmon va yangi profil qo'shish o'chiq | pending |
| 20 | MDM bilan boshqariladigan Mac: Chrome plist'i MDM'dan keladi, baseline `browser.*` yoqiladi | Helper MDM plist'ini ezmaydi va o'chirmaydi; receipt `failed`; `chrome://policy`da MDM siyosati o'zgarmagan | pending |
| 21 | Native messaging: kengaytma Companion'ga ulanadi (`~/Library/Application Support/NetSchool/web.sock` papka `700`) | Kengaytma Companion siyosatini oladi; begona egali papka rad etiladi | pending |
| 22 | Windows `.nsu` paketini Mac'ga yangilash amali sifatida yuborish | Hub nishonni `failed/os_mismatch` bilan yaratadi; Unix'da `.nsu`ni yetkazadigan yo'l yo'q (`wrong_os` faqat unit testda tekshirilgan orqa himoya) | pending |
| 23 | Qayta yuklash | Daemon o'zi ko'tariladi (`RunAtLoad`), holat va siyosat saqlanadi; kirishdan keyin Companion ishga tushadi | pending |
| 24 | Gatekeeper/quarantine: boshqa Mac'dan ko'chirilgan helper va Companion'ni ishga tushirish | Imzosiz binary uchun nima kerakligi yoziladi (`xattr -d com.apple.quarantine`; imzo/notarizatsiya: sertifikat kelgach, ADR 0029) | pending |
| 25 | `sudo netschool-helper uninstall` | `bootout`, plist'lar, `/Library/NetSchool/{helper,companion}` olib tashlanadi; `/Library/Application Support/NetSchool/companion`, begona fayllar va MDM plist'i qoladi; NetSchool brauzer plist'lari va native host manifestlari o'chadi (`chrome://policy`da endi NetSchool yo'q) | pending |
| 26 | Uninstall, `bootout` ishlamasa | Xato bilan tugaydi, fayllar va holat saqlanadi | pending |
| 27 | Standart foydalanuvchi o'z sessiyasida `launchctl bootout gui/$(id -u)/uz.netschool.companion` | Companion to'xtaydi va keyingi kirishgacha qaytmaydi; helper `restarting`ni ko'rsatadi; baseline helper tomonidan qo'llanishda qoladi. Natija yoziladi (qabul qilinadigan bo'shliq yoki P2e'da yopiladi) | pending |
| 28 | Developer ID Installer bilan imzolangan `.pkg` (masalan nodejs.org) panel orqali yuborish | `pkgutil --check-signature` o'tadi, receipt `done`, `pkgutil --pkgs` yoki ilova o'rnatilgan; fayl helper papkasida qolmaydi | pending |
| 29 | Imzosiz va ad-hoc/o'z-o'zidan imzolangan `.pkg` yuborish | Receipt `failed/untrusted_publisher`, hech narsa o'rnatilmagan; Apple Root CA zanjirisiz Developer ID kerak ekani; boshqa noshir (Team ID pinlanmaydi) paketi ham o'tishi qayd etiladi | pending |
| 30 | O'rnatilgan `.pkg` uchun o'chirish amali | Receipt `failed/unsupported_os` (yuklashdan oldin); `.deb`/`.rpm` yuborilsa hub `failed/os_mismatch` beradi (Mac OS'ini hisobotda yuborgan bo'lsa), hisobot bo'lmasa helper `format_unsupported`; yangilash — yangi `.pkg` bilan | pending |
| 31 | Baseline `os.*` (standartUser, blockAppInstall, lockWallpaper) yoqilgach | Hammasi `unsupported`, kod `mdm_required`, panelda matn ko'rinadi; helper hech narsa yozmaydi (MDM profili kerak) | pending |
| 32 | `.pkg`ni o'rnatish: `sudo installer -pkg netschool-<ver>-<arch>.pkg -target /` (imzosiz paket, ad-hoc `.app`) | Chiqish kodi 0; `/Library/NetSchool/{companion,helper}` va `/Library/NetSchool/enroll` bor; `postinstall` helper `install`ini ishga tushirgan: `sudo launchctl print system/uz.netschool.helper` running, plist'lar yozilgan; `codesign --verify --deep --strict` `.app`da OK (paket tarkibida tekshirilgan, o'rnatilgan holda emas) | pending |
| 33 | `sudo NETSCHOOL_ENROLL_TOKEN=nse_... /Library/NetSchool/enroll --hub https://<hub> --ca <hub-ca.pem>`; xuddi shu buyruq `sudo`siz | `sudo` bilan kompyuter hub'da onlayn; `sudo`siz chiqish kodi 5; helper yo'q bo'lsa token sarflanmasdan kod 2 | pending |
| 34 | Companion GUI paketdan: grafik kirishdan keyin LaunchAgent ishga tushiradi; renderer/GPU/Plugin yordamchi ilovalari (qayta nomlangan `NetSchool Companion Helper*.app`) | Oyna/overlay ochiladi, Electron yordamchi ilovalarini topadi (nom `NetSchool Companion Helper` va identifikatorlar `uz.netschool.companion.helper*`); topolmasa xato matni yoziladi (qayta nomlash kodda @electron/packager tartibidan olingan, ishga tushirilib sinalmagan); Screen Recording so'rovi | pending |
| 35 | Yangilash: yangi `.pkg`ni ustidan o'rnatish | `helper.key` va `device.json` saqlanadi, qayta `enroll` kerak emas; `.app` `/Library/NetSchool/companion`da yangilanadi (relocatable emas); daemon qayta yuklanadi; ad-hoc imzo har yangilashda cdhash'ni o'zgartiradi, shuning uchun Screen Recording (TCC) ruxsati yangilashdan keyin qayta so'ralishi mumkin: haqiqiy Mac'da tekshirilsin va natija yozilsin | pending |
| 36 | O'chirish: `sudo /Library/NetSchool/helper/netschool-helper uninstall`, so'ng `sudo pkgutil --forget uz.netschool.pkg`, so'ng `sudo rm -rf /Library/NetSchool` (helper uninstall `enroll` va papkani qoldiradi) | 25-qator natijasi; `/Library/NetSchool` yo'q; `pkgutil --pkgs \| grep netschool` bo'sh; qayta `installer -pkg` toza o'rnatadi | pending |
| 37 | Gatekeeper: `.pkg`ni Finder'da ochish; boshqa Mac'dan yuklangan (quarantine) `.pkg` va `.app` | Imzosiz `.pkg`ni Finder to'sadi (shuning uchun `installer`/MDM); `installer` bilan o'rnatilgan ad-hoc `.app` ishga tushishi yoki to'silishi yoziladi; Developer ID/notarizatsiya P2e'da sertifikat kelgach | pending |
| 38 | Paneldan yangilash: `release.mjs build --os darwin` `.nsu`ini yuklash, "Yangilash" bitta Mac'ga | Natija `done`; `/Library/NetSchool/helper.old` yo'q, `companion.old` ataylab qoladi; o'rnatuvchi helper `bootout`idan omon qoladi (`Setsid`) — `update.log`da `install` oxirigacha | pending |
| 39 | Orqaga qaytish: ataylab buzilgan reliz | 3 daqiqadan keyin eski helper qaytadi (`bootout` → `*.old` → `bootstrap`), natija `rolled_back` | pending |
| 40 | Ishlayotgan Companion yangilangach | ~1 daqiqada yopiladi va LaunchAgent yangi versiyada ochadi; Screen Recording ruxsati saqlanadimi yozib qo'ying | pending |
| 41 | Aralash xona: Intel va Apple Silicon Mac, bitta arxitekturali `.nsu` | Mos kelmaydigan Mac `arch_mismatch`, rollout pauza qilmaydi | pending |

## Natijalar

Hamma qator `pending`. To'ldirilgach [capability matrix](../capability-matrix.md) dalil bilan yangilanadi; shu paytgacha macOS unda `not_tested`. Kutilgandan chetlanish bo'lsa shu yerga va [ADR 0027](../../adr/0027-unix-helper.md) va [ADR 0028](../../adr/0028-unix-software-restrictions.md)ga yoziladi.
