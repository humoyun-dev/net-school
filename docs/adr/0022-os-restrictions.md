# ADR 0022: Majburiy OS cheklovlari (Windows): standart foydalanuvchi, dastur taqiqi, oboi qulfi

Sana: 2026-12-09 · Holat: qabul qilingan (kod bajarildi; qo'lda qabul sinovi kutilmoqda) · Kontekst: P2h · Dizayn: [p2h-os-restrictions-design](../superpowers/specs/2026-12-04-p2h-os-restrictions-design.md) · Reja: [p2h-os-restrictions](../superpowers/plans/2026-12-04-p2h-os-restrictions.md) · Oldingi: [ADR 0014](0014-windows-helper.md), [ADR 0015](0015-policy.md) · Spike: [natija](../poc/results/windows-x64-applocker-spike.md) · Qabul sinovi: [runbook](../poc/results/windows-x64-p2h-manual.md)

## Kontekst

Universitet talabi (spec §7.1): talaba dastur o'rnata va o'chira olmaydi, oboi va desktop sozlamalarini o'zgartira olmaydi, siyosatni o'qituvchi bekor qila olmaydi. P2c siyosat sxemasida `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` bor edi, lekin Helper ularga `unsupported` javob berardi. P2h shularni Windows'da haqiqiy qiladi (macOS va Linux — mashina yo'q, `unsupported` bo'lib qoladi).

## Qarorlar

1. **Receipt halol bo'ladi.** `os.standardUser` faqat tekshiradi, hisobni o'zi o'zgartirmaydi. `os.blockAppInstall` faqat qoidalar qaytib o'qilgan, `AppIDSvc` ishlayotgan, MDM fayllari paydo bo'lgan va konsol foydalanuvchisi admin bo'lmaganda `applied`. `os.lockWallpaper` faqat admin bo'lmagan foydalanuvchining hive'iga, jurnal har SID uchun alohida. Konsol foydalanuvchisi admin bo'lsa `failed/user_is_admin` (qoidalar mashina darajasida baribir yoziladi, admin registry'siga oboi qulfi yozilmaydi). Natija ustuvorligi: `suspended`, keyin AppLocker kodi, keyin `user_is_admin` / `no_user_yet` / `detect_failed`, keyin `applied`.
2. **Dastur taqiqi AppLocker, bitta usul: MDM bridge WMI** (`root\cimv2\mdm\dmmap`, ParentID `./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchool`; kolleksiyalar EXE, MSI, Script, StoreApps; DLL yo'q). Home va Pro uchun bir xil yo'l, cmdlet yo'li yozilmagan. Skript matni Go'da qat'iy (hub'dan hech narsa tushmaydi), `powershell.exe` SYSTEM sifatida mutlaq yo'ldan ishlaydi. Ruxsat: `%WINDIR%` (yozish mumkin papkalar istisno) va `%ProgramFiles%`; Administrators — hammasi; do'kon ilovalari — o'rnatilganlari, ro'yxati snapshot qilinadi. Qo'shimcha ruxsat etilgan papkalar yo'q (egasi qarori): Program Files'dan tashqaridagi dastur faqat vaqtincha olib turilganda ishlaydi.
3. **Begona siyosatga tegilmaydi.** Boshqa ParentID'li AppLocker yozuvi yoki `SrpV2` qoidasi: `failed/existing_policy` (domenda — `domain_policy_conflict`). Jurnalda biz hali yozmagan bo'lsak, MDM fayllari ham begona. Jurnalsiz, lekin bizning ParentID ostidagi yozuvlar bizniki deb olinadi (helper yiqilgan paytdan qolgan).
4. **Ish `Step` siklidan tashqarida.** PowerShell chaqiruvlari alohida goroutine'da, barqaror holatda o'qish ko'pi bilan 5 daqiqada bir marta; PowerShell bolalari kill-on-close Job'da (helper o'lsa ular ham o'ladi). Dars bloklashi sekin CIM chaqiruviga kutmaydi.
5. **`uninstall`** qoidalarni SYSTEM huquqida bir martalik rejalashtirilgan vazifa (`applocker-restore`) bilan olib tashlaydi; hisoblar va oboi qulfi qoidalari ADR 0014/spec 5.3 bo'yicha. Zaxira yo'li: paneldagi qoidani o'chirish, receipt'ni kutish, keyin uninstall.
6. **Yoqishda tasdiq.** `os.blockAppInstall`ni yoqish ommaviy xavfli: ta'sirlanadigan qurilmalar soni ko'rsatilib `confirmDeviceCount` so'raladi (talab faqat joriy versiyada o'chiq, yangisida yoqiq bo'lganda; o'chirib-tiklash ham).
7. **Vaqtincha olib turish.** Faqat xona yoki tanlangan qurilmalar, `policy.manage` egasi (o'qituvchi emas), 1–720 daqiqa, `confirmDeviceCount`, audit (`policy.app_block_suspended`, `_resumed`, `_expired`). Qurilma muddatni lease sifatida oladi va monoton soat bilan sanaydi; reboot'dan keyin keshdagi istisno tiklanmaydi (hub qayta tasdiqlamaguncha taqiq amalda). Receipt `failed/suspended`, panel "vaqtincha olib turilgan, HH:MM gacha".
8. **Hisoblarni standartga o'tkazish** (`demote`/`restore`): faqat IT admin tasdig'i bilan, lokal hisoblar, ichki `Administrator` va oxirgi lokal admin himoyalangan, `uninstall` hisoblarni o'zi qaytarmaydi (spec 5.3).

## Spike natijasi va spec'dan chetlanishlar

2026-12-08, Windows 11 Home (build 26300): Home'da AppLocker cmdlet'lari yo'q (`Get-AppLockerPolicy` topilmadi), shuning uchun cmdlet yo'li tashlandi. MDM bridge SYSTEM vazifasi bilan EXE qoidasini yozdi, standart o'quvchida `Downloads`dagi `.exe` bloklandi (8004), olib tashlangach reboot'siz ochildi, `System32\AppLocker\MDM`da fayl qolmadi. **Faqat EXE sinaldi.** MSI, Script va StoreApps kolleksiyalari va Windows Pro birinchi marta noutbuk qabul sinovida isbotlanadi.

- **Spec 5.2 dan chetlanish: `AppIDSvc` start turini qaytarib bo'lmaydi.** Siyosat qo'yilgach admin `sc config` ham, SYSTEM vazifasi ham start turini o'zgartira olmadi (`AUTO_START` qoldi). Qaytarish best effort: xato logga yoziladi, `Restore` yiqilmaydi. Qoidasiz `AUTO_START` hech narsani bloklamaydi, shuning uchun amaliy zarar yo'q.
- **Administrators istisnosi faqat ko'tarilgan jarayonga.** UAC filtrlangan tokenda Administrators SID deny-only, shuning uchun adminning ko'tarilmagan jarayonlari (masalan admin `AppData`sidagi tray dasturi) ham bloklanadi (spike'da kuzatildi).

## Qoldiq risklar

1. **Parolni tekshirib bo'lmaydi.** Helper "qolgan lokal admin" hisobining paroli IT'da borligini bila olmaydi; preview qaysi hisob qolishini ko'rsatadi, javobgarlik IT'da.
2. **Ochiq dasturlar yopilmaydi.** Taqiq qaytganda (yoki yoqilganda) ishlab turgan dasturlar o'z holicha qoladi, faqat yangi ishga tushirish bloklanadi.
3. **Yo'l istisnolari to'liqligi isbotlanmagan.** `%WINDIR%` ichidagi foydalanuvchi yoza oladigan papkalar ro'yxati (`%SYSTEM32%\com\dmp\*`, `%SYSTEM32%\FxsTmp\*` va boshqalar) qo'lda `accesschk` natijasiga tayanadi; har build'da qo'shimcha papka chiqishi mumkin ([runbook](../poc/results/windows-x64-p2h-manual.md)).
4. **Kechikishli `applied`.** Yoqilgandan, olib turish tugagandan va har reboot'dan keyin receipt kutilgan ~60 s gacha (o'lchanmagan; runbook A1, D8 o'lchaydi) `failed/applocker_unavailable` bo'lishi mumkin; hech qachon soxta `applied` emas.
5. **Olib turish lease'i uyquni hisobga olmaydi.** Monoton soat uyqu vaqtini sanamaydi: oflayn va uxlagan qurilmada olib turish tugash vaqtidan uyqu vaqtiga kechroq tugaydi (dars lease'i bilan bir xil).
6. **CSP/MDM bilan bog'liq noma'lumlar** (laptop sinovida): MDM yozuvi `SrpV2` registry'ni to'ldirsa, bizning qoidalar begona ko'rinadi; StoreApps siyosatining 100–300 KB hajmi; Script ConstrainedLanguage ostida; Task Scheduler ostida PowerShell Job'ga biriktirilishi; olib tashlangandan keyin MDM fayllari kechikishi.
7. **Sinalmagan:** Windows Pro, domen kompyuteri (`not_tested`), qo'shimcha nashrlar va ARM64, macOS, Linux.

## Natijalar

Capability matrix'ga yangi `passed` qo'shilmaydi: dalil faqat qo'lda runbook to'ldirilgach.
