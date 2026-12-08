# Windows x64 — majburiy OS cheklovlari qo'lda qabul sinovi (P2h, runbook)

**Natija: hali o'tkazilmagan.** To'ldirilmaguncha P2h "tayyor" deb hisoblanmaydi va release yo'q (spec §7.1). Qaror: [ADR 0022](../../adr/0022-os-restrictions.md). Spike: [natija](windows-x64-applocker-spike.md) (faqat Home, faqat EXE).

Sana: — · Kompyuter: — · Windows nashri va build: — · Hub commit: — · Helper versiyasi: —

## Tayyorgarlik

1. Hub yangilangan, helper kompyuterda **qayta o'rnatilgan** (yangi `netschool-helper.exe`), kompyuter panelda `online`.
2. Ikki hisob: **standart** o'quvchi va **admin** o'quvchi (ikkalasi ham kamida bir marta kirgan), alohida **zaxira lokal admin** (parolini IT biladi).
3. Tiklash nuqtasi. Muhim ish kompyuterida sinamang.
4. "Yuklanmalar"da: oddiy `.exe` installer, `.msi`, `.cmd`/`.ps1` va portable brauzer (Chrome portable yoki foydalanuvchi papkasiga o'rnatiladigan boshqa brauzer).
5. Natija: `pending` | `ha` | `yo'q` | `qisman` | `not_tested` (mashina yo'q). Domen kompyuteri bo'lmasa shu qatorlar `not_tested`, `pending` qoldirilmaydi.

## A. Standart o'quvchi

Har qator Pro va Home uchun alohida. Standart hisobda.

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| A1 | Panelda `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` yoqilgach (soni tasdiqlanadi) | uchalasi `applied`; yoqilgandan keyin ~60 s gacha `failed/applocker_unavailable` bo'lishi mumkin, soxta `applied` yo'q | pending | pending |
| A2 | "Yuklanmalar"dagi `.exe` installer | "заблокировано вашим системным администратором"; jurnalda 8004 | pending | pending |
| A3 | "Yuklanmalar"dagi `.msi` | bloklanadi (MSI kolleksiyasi isboti) | pending | pending |
| A4 | "Yuklanmalar"dagi `.cmd` va `.ps1` | bloklanadi (Script kolleksiyasi isboti) | pending | pending |
| A5 | Portable brauzer / foydalanuvchi papkasidagi brauzer | ochilmaydi | pending | pending |
| A6 | Program Files'dagi Chrome, Companion, Helper, MeshAgent (paneldan masofaviy ekran) | ishlaydi | pending | pending |
| A7 | Start menyu, qidiruv, Sozlamalar, Explorer, Kalkulyator va Do'kon'dagi oldindan o'rnatilgan ilovalar | ochiladi (StoreApps kolleksiyasi Windows'ni yopib qo'ymaydi) | pending | pending |
| A8 | Do'kondan yangi ilova o'rnatib ochish | ochilmaydi | pending | pending |
| A9 | Dasturni o'chirish (Sozlamalar → Ilovalar) | admin huquqi so'raydi, o'quvchi parolsiz o'chira olmaydi | pending | pending |
| A10 | Oboi o'zgartirish (Sozlamalar → Shaxsiylashtirish, ish stoli kontekst menyusi, tema) | o'zgarmaydi / sozlama bloklangan | pending | pending |
| A11 | Qulf paytida ham ishlaydi: bloklash (P2d1) overlay'i va oboi qulfi bir-biriga xalaqit bermaydi | ikkalasi ishlaydi | pending | pending |
| A12 | Bloklash qo'llanishidan blokgacha vaqt (qoida yozilgandan `bloklandi`gacha, soniya) | yozib oling | pending | pending |

## B. Admin o'quvchi

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| B1 | Admin hisobda qoidalar yoqilgan | `os.standardUser` va `os.lockWallpaper` — `failed/user_is_admin`; `os.blockAppInstall` ham `user_is_admin` (qoidalar mashina darajasida yoziladi); `applied` yo'q | pending | pending |
| B2 | Admin hisobining registry'siga oboi qulfi yozilmagan (`HKCU\...\Policies`) | yozilmagan | pending | pending |
| B3 | Admin: "Yuklanmalar"dagi `.exe` — ko'tarilgan ("Запуск от имени администратора") va ko'tarilmagan | ko'tarilgan ishlaydi; ko'tarilmagan bloklanishi mumkin (spike: admin `AppData` tray dasturi bloklandi), natijani yozing | pending | pending |
| B4 | Bir mashinada admin keyin standart hisob (qayta kirish) | standartda qulf o'z hive'ida, admin hive'i toza | pending | pending |

## C. Hisoblarni standartga o'tkazish (demote / restore)

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| C1 | Panel "Hisoblar": preview (nechta qurilmada shu hisob admin, qaysi hisob qoladi, oflayn) | to'g'ri; bir nechta qurilmada `confirmDeviceCount` majburiy | pending | pending |
| C2 | `student`ni demote | `done/relogon_required`; qayta kirguncha receipt `user_is_admin`, keyin `applied` | pending | pending |
| C3 | Ichki `Administrator` (RID 500) nishon | `builtin_account`, o'zgarmaydi | pending | pending |
| C4 | Qolgan hamma lokal adminni nishon qilish | `no_other_admin`, o'zgarmaydi | pending | pending |
| C5 | Domen/Entra hisobi nishon | `not_local` | not_tested | not_tested |
| C6 | Restore | faqat helper o'zi o'tkazgan hisob qaytadi | pending | pending |
| C7 | Helper natija yuborolmagan, o'sha `id` yana keladi | qayta bajarilmaydi, saqlangan natija yuboriladi | pending | pending |
| C8 | Oflayn qurilma 24 soat ichida olmasa | `expired` | pending | pending |

## D. Vaqtincha olib turish (istisno)

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| D1 | IT admin xona uchun 45 daqiqaga | ≤30 s ichida `Downloads`dagi `.exe` ishlaydi; receipt `failed/suspended`, panel "HH:MM gacha"; `applied` yo'q | pending | pending |
| D2 | O'qituvchi olib tura olmaydi | 403 | pending | pending |
| D3 | Muddatidan oldin bekor qilish | taqiq ≤30 s ichida qaytadi; ochiq turgan dastur yopilmaydi, yangisi bloklanadi | pending | pending |
| D4 | Muddati tugashi (hub ulangan) | taqiq o'zi qaytadi, audit bitta `policy.app_block_expired` | pending | pending |
| D5 | **Oflayn tugashi:** istisno paytida tarmoqni uzing, muddat o'tishini kuting | hub'siz ham muddat tugagach taqiq qaytadi; vaqtni yozing | pending | pending |
| D6 | Istisno paytida kompyuter reboot (oflayn) | istisno tiklanmaydi, taqiq amalda | pending | pending |
| D7 | Uyqu: istisno paytida uyquga yuborish | tugash uyqu vaqtiga kechikadi (ma'lum cheklov, ADR 0022 #5); kechikishni yozing | pending | pending |
| D8 | Istisno tugagach, shuningdek reboot'dan keyin receipt | ~60 s gacha `failed/applocker_unavailable`, keyin `applied`; soxta `applied` yo'q | pending | pending |

## E. Himoya va uninstall

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| E1 | Bizniki bo'lmagan lokal AppLocker siyosati bor mashina | `failed/existing_policy`, siyosatga tegilmaydi | pending | pending |
| E2 | Domen kompyuteri, GPO AppLocker qoidasi | `domain_policy_conflict` | not_tested | not_tested |
| E3 | Qoida o'chirildi (panel) | bizning yozuvlar olib tashlanadi, `System32\AppLocker\MDM`da fayl qolmaydi; `AppIDSvc` start turi qaytmasligi mumkin (best effort), siyosatsiz bloklamaydi | pending | pending |
| E4 | **Uninstall o'quvchilar tizimdan chiqqan paytda** (`uninstall.cmd`, admin) | one-shot SYSTEM vazifasi `applocker-restore` qoidalarni olib tashlaydi; reboot'siz Downloads'dagi `.exe` ochiladi | pending | pending |
| E5 | **Uninstall zaxira yo'li:** panelda qoidani o'chiring, receipt'ni kuting, keyin uninstall | qoidalar allaqachon yo'q, uninstall toza | pending | pending |
| E6 | Uninstall'dan keyin hisoblar | demote qilinganlar o'zi qaytmaydi; ro'yxat chiqadi, jurnal qoladi | pending | pending |
| E7 | Uninstall'dan keyin oboi qulfi | har yuklangan va yuklanmagan hive'da qaytariladi | pending | pending |
| E8 | Helper jarayoni o'ldirilsa | PowerShell bolalari ham o'ladi (Job), yetim qoidalar keyingi startda jurnalsiz ham o'zlashtiriladi | pending | pending |

## F. Domen va profil holatlari

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| F1 | Domen roaming profili oboi qulfini jurnalsiz mashinaga olib o'tadimi | kuzating; natijani yozing | not_tested | not_tested |
| F2 | Domen kompyuteri tarmoqdan uzilgan holda: bloklash kechikishini o'lchang (DC chaqiruvlari) | dars bloklashi sekinlashmaydi (DC chaqiruvlari alohida goroutine'da) | not_tested | not_tested |
| F3 | Vaqtinchalik (`.bak`) foydalanuvchi profili | qulf noto'g'ri hive'ga yozilmaydi / halol xato | pending | pending |
| F4 | `helper-windows` CI log'i | haqiqiy hisob testlari (lokal hisob demote/restore) ishlagan, `SKIP` emas | pending | n/a |

## G. Laptopda tekshiriladigan MDM bridge noma'lumlari (faqat haqiqiy Windows isbotlaydi)

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| G1 | MDM yozuvi `HKLM\SOFTWARE\Policies\Microsoft\Windows\SrpV2`ni to'ldiradimi (to'ldirsa bizning qoidalar begona ko'rinadi) | to'ldirmaydi; to'ldirsa — xato, yozib oling | pending | pending |
| G2 | `Policy` xususiyatini qaytib o'qish formati (HTML-encode, bo'shliqlar, tartib) | yozilgan bilan tenglashtiriladi; formatni yozing | pending | pending |
| G3 | StoreApps siyosati 100–300 KB (ko'p paketli mashina) CSP qabul qiladimi | qabul qiladi; qiymat chegarasini yozing | pending | pending |
| G4 | Script kolleksiyasi amalda bo'lganda PowerShell ConstrainedLanguage ostida yozish va olib tashlash | ishlaydi (skriptda faqat cmdlet) | pending | pending |
| G5 | `schtasks /tr` qo'shtirnoq/yo'l bilan quoting (Program Files bo'shliq) | vazifa to'g'ri ishga tushadi | pending | pending |
| G6 | Bir martalik SYSTEM vazifasi batareyada ishlaydimi (noutbuk batareyada uninstall) | ishlaydi | pending | pending |
| G7 | Task Scheduler ostida ishlagan PowerShell kill-on-close Job'ga tushadimi | tushadi; tushmasa yozing | pending | pending |
| G8 | Qoida olib tashlangach MDM policy fayllari kechikadimi | kechikmaydi; kechiksa soniyani yozing | pending | pending |
| G9 | Apply'dan keyin `%WINDIR%\System32\AppLocker\MDM` ostidagi fayllar | ro'yxatini yozing | pending | pending |
| G10 | StoreApps kolleksiyasi bilan standart o'quvchida Start menyu va Do'kon ilovalari ochiladi | ochiladi | pending | pending |
| G11 | `%WINDIR%` ichida `Users` yoza oladigan papkalar (`accesschk64 -w -s -d Users C:\Windows`) | hammasi istisnolarda; yo'qlari "Topilmalar"ga | pending | pending |

## Topilmalar

—
