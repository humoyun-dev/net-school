# Windows x64 — majburiy OS cheklovlari qo'lda qabul sinovi (P2h, runbook)

**Natija: hali o'tkazilmagan.** To'ldirilmaguncha P2h "tayyor" deb hisoblanmaydi va release yo'q (spec §7.1). Qaror: [ADR 0022](../../adr/0022-os-restrictions.md). Spike: [natija](windows-x64-applocker-spike.md) (faqat Home, faqat EXE).

Sana: — · Kompyuter: — · Windows nashri, build va UBR: — · Hub commit: — · Helper versiyasi: —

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
| A1 | Panelda `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` yoqilgach (soni tasdiqlanadi) | uchalasi `applied`; natija tekshirilguncha receipt kelmaydi, `failed/applocker_unavailable` ko'rinmaydi (yoqishdan receipt kelguncha soniyani yozing), soxta `applied` yo'q | pending | pending |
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
| A13 | Windows build va UBR: `reg query "HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion" /v CurrentBuild` va `/v UBR` | yozib oling (Pro/Home'da AppLocker KB5024351 yoki uni o'z ichiga olgan keyingi yangilanishga tayanadi, kodda tekshiruv yo'q). A1 `applied`, lekin A2–A5 bloklanmasa — soxta `applied` (ADR 0022 qoldiq risk 8), Topilmalar'ga | pending | pending |

## B. Admin o'quvchi

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| B1 | Admin hisobda qoidalar yoqilgan | `os.standardUser` — `failed/user_is_admin`; `os.blockAppInstall` va `os.lockWallpaper` — `applied` (taqiq 2026-12-10 dan, oboi qulfi 2026-12-11 dan adminga ham amal qiladi) | **o'tdi** — admin `obkel` konsolda receipt `os.blockAppInstall: applied` (Win10 Pro 22H2 19045.6466, DESKTOP-3CF7KCA, helper 826efd7.1796890483, 2026-12-10); 2026-12-11 helper acb08c1.1796960118: yoqishdan 8.6 s da `os.blockAppInstall: applied`, `os.standardUser`/`os.lockWallpaper: failed/user_is_admin` (oboi qulfi adminga o'tkazilishidan oldingi xatti-harakat). Oboi qismi yangi helper bilan qayta tekshiriladi | pending |
| B2 | Admin hisobida oboi o'zgartirish; registry'dan qulfni (`HKCU\...\Policies`) qo'lda o'chirish | o'zgarmaydi; o'chirilgan qulf ≤60 s da qaytadi, receipt `repaired` | pending | pending |
| B3 | Admin: "Yuklanmalar"dagi `.exe`, `.msi` va `.cmd` — ko'tarilgan ("Запуск от имени администратора", UAC "Ha") va ko'tarilmagan | ikkalasi ham **bloklanadi** (2026-12-10 egasi qarori: administratorlar ham, hammasiga ruxsat faqat SYSTEM'ga); jurnalda 8004 (MSI va `.cmd` uchun 8007) | **o'tdi (exe)** — UAC "Да" bilan ochilgan installerlar (`ChromeSetup`, `SteamSetup` va b.) va `ns-test.exe` bloklandi (egasi xabari); `.msi`/`.cmd` alohida xabar qilinmagan (Win10 Pro 22H2 19045.6466, DESKTOP-3CF7KCA, helper 826efd7.1796890483, 2026-12-10) | pending |
| B4 | Bir mashinada admin keyin standart hisob (qayta kirish) | ikkala hisob ham o'z hive'ida qulflangan | pending | pending |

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
| D8 | Istisno tugagach, shuningdek reboot'dan keyin receipt | natija tekshirilguncha receipt kelmaydi, `failed/applocker_unavailable` ko'rinmaydi; receipt kelguncha soniyani yozing, keyin `applied`; soxta `applied` yo'q | pending | pending |

## E. Himoya va uninstall

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| E1 | Bizniki bo'lmagan lokal AppLocker siyosati bor mashina | `failed/existing_policy`, siyosatga tegilmaydi | pending | pending |
| E2 | Domen kompyuteri, GPO AppLocker qoidasi | `domain_policy_conflict` | not_tested | not_tested |
| E3 | Qoida o'chirildi (panel) | bizning yozuvlar olib tashlanadi, `System32\AppLocker\MDM`da fayl qolmaydi; `AppIDSvc` start turi qaytmasligi mumkin (best effort), siyosatsiz bloklamaydi | pending | pending |
| E4 | **Uninstall o'quvchilar tizimdan chiqqan paytda** (`uninstall.cmd`, admin; taqiq amalda, shuning uchun paket papkasi `%ProgramFiles%` ostida — `Downloads`dan admin ham bloklanadi) | one-shot SYSTEM vazifasi `applocker-restore` qoidalarni olib tashlaydi; reboot'siz Downloads'dagi `.exe` ochiladi | pending | pending |
| E5 | **Uninstall zaxira yo'li** ([o'rnatish §4](../../install/windows.md#4-ochirish-faqat-it)): faqat shu kompyuter uchun vaqtincha olib turish (90 daqiqa), 5 daqiqa kuting, plitka hali "vaqtincha olib turilgan" (receipt `failed/suspended`, `apply_failed` emas), olib turish tugamasdan uninstall | qoidalarni xizmat olib tashlagan; uninstall chiqishida "SYSTEM vazifasi orqali" qatori yo'q, uninstall toza, `System32\AppLocker\MDM` da fayl yo'q | pending | pending |
| E6 | Uninstall'dan keyin hisoblar | demote qilinganlar o'zi qaytmaydi; ro'yxat chiqadi, jurnal qoladi | pending | pending |
| E7 | Uninstall'dan keyin oboi qulfi | har yuklangan va yuklanmagan hive'da qaytariladi | pending | pending |
| E8 | Helper jarayoni o'ldirilsa | PowerShell bolalari ham o'ladi (Job), yetim qoidalar keyingi startda jurnalsiz ham o'zlashtiriladi | pending | pending |
| E9 | **Jurnalsiz qoidalar** (eski helper'ga qaytish taqlidi): qoidalar amalda, `sc stop NetSchoolHelper`, `%ProgramData%\NetSchool\helper\applocker-journal.json` ni o'chiring, keyin `uninstall.cmd` (paket papkasi `%ProgramFiles%` ostida, E4 kabi) | uninstall MDM fayllarini ko'rib SYSTEM vazifasini ishga tushiradi, qoidalar olib tashlanadi, Downloads'dagi `.exe` ochiladi | pending | pending |
| E10 | [Favqulodda olib tashlash](#favqulodda-olib-tashlash) buyrug'i: SYSTEM sifatida, keyin administrator sifatida (`netschool-helper.exe applocker-restore` to'g'ridan-to'g'ri) | SYSTEM: natija fayli bo'sh, qoidalar yo'q. Administrator: xato ("tasdiqlanmadi" yoki kirish rad etildi), soxta muvaffaqiyat yo'q | pending | pending |

## F. Domen va profil holatlari

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| F1 | Domen roaming profili oboi qulfini jurnalsiz mashinaga olib o'tadimi | kuzating; natijani yozing | not_tested | not_tested |
| F2 | Domen kompyuteri tarmoqdan uzilgan holda: bloklash kechikishini o'lchang (DC chaqiruvlari) | dars bloklashi sekinlashmaydi (DC chaqiruvlari alohida goroutine'da) | not_tested | not_tested |
| F3 | Vaqtinchalik (`.bak`) foydalanuvchi profili | qulf noto'g'ri hive'ga yozilmaydi / halol xato | pending | pending |
| F4 | `helper-windows` CI log'i | haqiqiy hisob testlari (lokal hisob demote/restore) ishlagan, `SKIP` emas | pending | n/a |
| F5 | Domen kompyuteri: standart o'quvchi kirganda NETLOGON logon skripti (`\\<domen>\NETLOGON\*.bat`, `.cmd`, `.vbs`, `.ps1`) | Script kolleksiyasi faqat `%WINDIR%` va Program Files'ga ruxsat beradi: skript bloklanishi mumkin. Natijani yozing; bloklansa — Topilmalar'ga | not_tested | not_tested |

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
| G12 | Taqiq yoqilgandan keyin Windows yangilanishi yangi oldindan o'rnatilgan (inbox) paket qo'shsa, standart o'quvchida o'sha ilova | ochilmaydi (ma'lum cheklov, ADR 0022 qoldiq risk 9: paketlar ro'yxati qoida o'chirilguncha o'zgarmaydi). Kuzatilsa paket nomini yozing | pending | pending |

## H. Ruxsat etilgan dasturlar (`os.allowedApps`)

Taqiq yoqilgan, standart o'quvchi va admin hisobida. Telegram Desktop `%APPDATA%` ga o'rnatiladi (taqiq paytida paneldagi vaqtincha olib turish bilan o'rnating). Telegram uchun tasdiqlangan qiymatlar (PC'da `Get-AppLockerFileInformation`, 2026-12-10): publisher `O=TELEGRAM FZ-LLC, L=DUBAI, S=DUBAI, C=AE`, product `TELEGRAM DESKTOP` (installer'da BinaryName bo'sh — qoida `BinaryName="*"` bilan mos keladi). Nashriyot satri: `Get-AppLockerFileInformation -Path "$env:APPDATA\Telegram Desktop\Telegram.exe"` natijasida birinchi `\` gacha qism (publisher, `O=...` bilan boshlanadi), keyingisi — mahsulot (product).

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| H1 | Panel "OS cheklovlari"da Telegram'ni (nom, publisher, product) ruxsat ro'yxatiga qo'shib saqlash | `os.blockAppInstall` `applied` bo'lib qoladi; natija tekshirilguncha receipt kelmaydi, `failed/applocker_unavailable` ko'rinmaydi (A12 kabi o'lchang: saqlashdan `applied`gacha soniya); receipt'da `repaired` yo'q (ro'yxat o'zgarishi drift emas) | **o'tdi** — sayt baseline v4 (Telegram) saqlandi, receipt `applied` (vaqtincha olib turish bekor qilingach 6 s) (Win10 Pro 22H2 19045.6466, DESKTOP-3CF7KCA, helper 826efd7.1796890483, 2026-12-10) | pending |
| H1a | H1 paytida brauzer siyosati (masalan yangi bloklangan sayt) AppLocker natijasini kutmay qo'llanadi; ~5 daqiqadan uzoq kutilsa panelda `failed/applocker_unavailable` (qabul qilingan: shu oynadagi oboi `repaired` hisobotga tushmaydi) | ha | pending | pending |
| H2 | Standart o'quvchi: `Telegram.exe` ni ishga tushirish | ishlaydi (Exe qoidasi imzo bo'yicha) | pending | pending |
| H3 | Admin hisob: `Telegram.exe` | ishlaydi | **o'tdi** — admin `obkel` hisobida Telegram ochildi (egasi xabari) (Win10 Pro 22H2 19045.6466, DESKTOP-3CF7KCA, helper 826efd7.1796890483, 2026-12-10) | pending |
| H4 | Ro'yxatda yo'q dastur (masalan boshqa `%APPDATA%` ga o'rnatiladigan dastur yoki `Downloads`dagi installer) | bloklanadi; jurnalda 8004 | **o'tdi** — boshqa installerlar bloklandi (egasi xabari) (Win10 Pro 22H2 19045.6466, DESKTOP-3CF7KCA, helper 826efd7.1796890483, 2026-12-10) | pending |
| H5 | Telegram'ni ro'yxatdan olib tashlab saqlash | `Telegram.exe` yana bloklanadi (receipt yana `applied`, `repaired` yo'q) | pending | pending |
| H6 | `Get-AppLockerPolicy -Effective -Xml` da Exe va Msi kolleksiyalarida `NetSchool allow: ...` qoidalari bor, Script va StoreApps'da yo'q | ha | pending | pending |

## I. Saytlarni bloklash brauzer siyosati bilan (2026-12-11, [ADR 0015](../../adr/0015-policy.md))

Extension kerak emas: helper `URLBlocklist` / `URLAllowlist` ni HKLM'ga yozadi. Standart o'quvchi hisobida, Chrome va Edge'da alohida. Tayyorgarlik: bazaviy siyosatda bloklangan `*.example.org`; dars uchun ikki sinov sayti (`*.wikipedia.org`, `example.com`). IT admin/o'qituvchi uchun: saytni `www.` bilan birga to'liq bloklash uchun `*.youtube.com` deb yozing; yalang'och `youtube.com` faqat shu aniq xostni bloklaydi (`www.youtube.com` ochiq qoladi). Har qatorda `chrome://policy` / `edge://policy` da `URLBlocklist` va `URLAllowlist` qiymatlarini ham yozing.

| # | Tekshiruv | Kutilgan | Chrome | Edge |
|---|---|---|---|---|
| I1 | Bazaviy `*.example.org` bloki saqlangach <= 30 s; `https://example.org` va `https://www.example.org/a` | bloklangan sahifa; `chrome://policy`da `URLBlocklist` bor; panelda `web.blocked` `applied` | pending | pending |
| I2 | Dars boshlanadi, Web -> "Faqat shu saytlar": `*.wikipedia.org`, `*.example.org` | faqat `wikipedia.org` va `www.wikipedia.org` ochiladi (`*.` shakli ikkalasini qamraydi); boshqa saytlar bloklangan; `example.org` dars allow'ida bo'lsa ham bloklangan qoladi (bazaviy ustun) | pending | pending |
| I3 | I2 paytida `chrome://settings`, `chrome://policy`, `edge://policy`, `chrome-extension://...`, yangi tab sahifasi ochiladimi | **natijani yozing** (ochiladi / bloklanadi); ochiq xavfsizlik oqibati bo'lsa Topilmalarga | pending | pending |
| I4 | I2 paytida baza bloki bilan tengma-teng holat: bazaviy `docs.example.org` (aniq xost), dars allow `*.example.org` (kengroq) | `docs.example.org` bloklangan qoladi (aniq xost filtri subdomen filtridan ustun; ADR 0015 risk #2) | pending | pending |
| I5 | Yo'l registri: bazaviy `*.example.org/docs` bloki; `/docs` va `/Docs` ochish | `/docs` bloklanadi; `/Docs` ochilishi mumkin (Chrome yo'li registrga sezgir, ADR 0015 risk #1): natijani yozing | pending | pending |
| I6 | Dars "Bloklash" rejimida `*.wikipedia.org` | `wikipedia.org` va `www.wikipedia.org` bloklanadi, qolganlari ochiladi; `example.org` bloklangan | pending | pending |
| I7 | Darsni tugatish; sekundomer bilan | dars qoidalari <= bir necha soniyada olib tashlanadi (`URLAllowlist` yo'qoladi, `URLBlocklist`da faqat bazaviy), `example.org` bloklangan qoladi; panelda `web.lesson` receipt'i yo'qoladi | pending | pending |
| I8 | Dars davomida hub'ni o'chirish (Docker stop), telefon soati bilan | <= 120 s (lease) ichida dars qoidalari tushadi, bazaviy blok qoladi | pending | pending |
| I9 | Hub o'chiq holda kompyuterni qayta yuklash | bazaviy blok ishlaydi; dars qoidalari qaytmaydi (keshdan tiklanmaydi) | pending | pending |
| I10 | Admin hisobidan `reg delete "HKLM\SOFTWARE\Policies\Google\Chrome\URLBlocklist" /f` (Edge: `reg delete "HKLM\SOFTWARE\Policies\Microsoft\Edge\URLBlocklist" /f`; URLBlocklist — kichik kalit, qiymat emas) | <= 60 s ichida qaytadi; audit'da `policy.drift_repaired` | pending | pending |
| I11 | Mavjud (begona) `URLBlocklist` / `URLAllowlist` qiymatini qo'lda yozib, 60 s kutish | begona qiymatlar o'chiriladi (ADR 0015 risk #3); domen GPO'li kompyuterda GPO bilan to'qnashuvni yozing | pending | pending |
| I12 | Brauzer yopilmagan holda qoida o'zgarishi | ochiq tab'da yangi navigatsiya <= bir necha soniyada yangi qoidaga bo'ysunadi | pending | pending |
| I13 | Dars "Faqat shu saytlar" rejimida bazaviy `*.example.org/admin` bloki bor; dars allow'iga `example.org` va `example.org/ad` qo'shilgan | `https://example.org/admin` bloklangan qoladi: aniq xost allow'i subdomen blokidan ustun keladi, shuning uchun helper bu ikki allow yozuvini tashlaydi (`chrome://policy`da `URLAllowlist`da ular yo'q); natijada `https://example.org/` ham bloklanadi (konservativ) | pending | pending |

## J. Oboi rasmi (2026-12-11, [ADR 0022](../../adr/0022-os-restrictions.md))

Panel -> Siyosat -> "OS cheklovlari" -> "Oboi rasmi". Sinov rasmlari: bitta JPG va bitta PNG (har xil rangda). Hamma qatordan oldin standart o'quvchi hisobida kirgan bo'ling.

| # | Tekshiruv | Kutilgan | Pro | Home |
|---|---|---|---|---|
| J1 | Rasm yuklab saqlash (qulf o'chiq) | <= 30 s ichida saytdagi hamma Windows kompyuterda oboi shu rasmga o'zgaradi (ikkita kompyuterda ko'ring) | pending | pending |
| J2 | J1 dan keyin o'quvchi oboini o'zgartirishga urinadi (qulf o'chiq) | o'zgaradi va qaytarilmaydi (rasm faqat yangi sha256 uchun bir marta qo'yiladi); kompyuter qayta yuklangach ham o'zgarmaydi | pending | pending |
| J3 | `os.lockWallpaper` yoqish (soni tasdiqlanadi) | oboi shu rasm bo'lib qulflanadi; o'zgartirishga urinish (A10 kabi) <= 2 s ichida qaytariladi / bloklanadi | pending | pending |
| J4 | Qulf yoqilgan, boshqa rasm yuklab saqlash | oboi yangi rasmga o'tadi va u qulflanadi; <= 2 s oynada eski fayl yo'qolishi o'zi tuzalishi kerak (ADR 0022 risk #12): oraliqni yozing | pending | pending |
| J5 | Qulf o'chirilgach (rasm turibdi) | o'quvchi oboini o'zgartira oladi; avvalgi rasm qayta qo'yilmaydi | pending | pending |
| J6 | Rasmni olib tashlab saqlash | joriy oboi o'zgarmaydi (hech narsa qaytarilmaydi); qulf yoqilgan bo'lsa joriy oboi ushlab turiladi | pending | pending |
| J7 | Hub o'chiq, yangi rasm tanlangan kompyuter | yuklab bo'lmaydi: eski oboi qoladi, xato logda, hub qaytgach 60 s ichida qo'yiladi | pending | pending |
| J8 | Saytga alohida rasm (tashkilotnikidan farqli) | shu saytdagi kompyuterlarda sayt rasmi, boshqa saytlarda tashkilot rasmi | pending | pending |
| J9 | Kompyuterda `%APPDATA%\...\NetSchool\wallpaper\` (userData) | faqat joriy `<sha256>.<jpg\|png>` fayli (eskilari o'chirilgan); faylni qo'lda o'zgartirib qaytadan tekshirish: qayta hash'lanadi (ADR 0022 risk #15, natijani yozing) | pending | pending |
| J10 | `FILES_DIR` sozlanmagan hub'da rasm yuklash | panelda 409 `capability_unavailable` xabari | pending | pending |

## Favqulodda olib tashlash

Helper olib tashlangan yoki eski helper'ga qaytilgan, AppLocker qoidalari esa qolgan bo'lsa (standart o'quvchida
Program Files'dan tashqaridagi dasturlar bloklangan): `netschool-helper.exe applocker-restore` jurnalsiz ham bizning
ParentID (`./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchool`) ostidagi yozuvlarni olib tashlaydi,
begona AppLocker siyosatiga tegmaydi.

- Eng oddiy yo'l: joriy paketning `install.cmd`, keyin `uninstall.cmd` (qoidalar amalda: paket papkasi `%ProgramFiles%`
  ostida bo'lsin, `Downloads`dan administrator ham bloklanadi). Uninstall jurnal bo'lmasa ham
  `System32\AppLocker\MDM` da fayl ko'rsa SYSTEM vazifasini o'zi ishga tushiradi.
- Qo'lda (uninstall'siz): joriy (2026-12-09 yoki yangi) helper o'rnatilgan bo'lsin — buyruq
  `%ProgramData%\NetSchool\helper` katalogidan foydalanadi, eski helper'da bu buyruq yo'q. Xizmat to'xtatilgan
  bo'lsin: xizmat va buyruq bir xil almashinuv fayllarini ishlatadi. Faqat SYSTEM sifatida: administratorga MDM
  bridge hech narsani ko'rsatmaydi va buyruq xato beradi (soxta muvaffaqiyat emas).

Administrator buyruq satrida:

```bat
sc stop NetSchoolHelper
schtasks /create /tn NetSchoolAppLockerRestore /tr "\"C:\Program Files\NetSchool\helper\netschool-helper.exe\" applocker-restore" /sc once /st 00:00 /ru SYSTEM /f
schtasks /run /tn NetSchoolAppLockerRestore
rem 1-5 daqiqa kuting. Fayl hali yo'q bo'lsa - vazifa ishlayapti. Bo'sh fayl - muvaffaqiyat, aks holda xato matni.
type "%ProgramData%\NetSchool\helper\applocker-restore.txt"
del "%ProgramData%\NetSchool\helper\applocker-restore.txt"
schtasks /delete /tn NetSchoolAppLockerRestore /f
```

Tekshiring: `dir %WINDIR%\System32\AppLocker\MDM` bo'sh (begona MDM siyosati bo'lmasa), standart o'quvchida
Downloads'dagi `.exe` ochiladi. Keyin `uninstall.cmd`; taqiq kerak bo'lsa `sc start NetSchoolHelper` (xizmat
qoidalarni qayta yozadi).

## Topilmalar

—
