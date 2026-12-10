# P2h — Majburiy OS cheklovlari (Windows): standart foydalanuvchi, dastur o'rnatish taqiqi, oboi qulfi

Sana: 2026-12-04. Holat: egasi tasdiqlagan (2026-12-04). Reja: [p2h-os-restrictions](../plans/2026-12-04-p2h-os-restrictions.md).
Asos: spec §7.1, §9, §10; yo'l xaritasi P2h; ADR 0007, 0010, 0013, 0014, 0015.

"**Mening qarorim**" deb belgilangan joylar egasi bilan kelishilmagan — o'qishda tekshirilishi kerak.

## 1. Maqsad va nima uchun

Universitet talabi (spec §7.1): talaba dastur o'rnata va o'chira olmaydi, oboi va desktop sozlamalarini
o'zgartira olmaydi. Siyosatni o'qituvchi bekor qila olmaydi, u oflayn ham amalda qoladi, buzilsa qayta qo'llanadi.
P2c siyosat sxemasida `os.standardUser`, `os.blockAppInstall`, `os.lockWallpaper` va panelda ularning
belgilari bor, lekin Helper hozir `unsupported` deb javob beradi. P2h ularni Windows'da haqiqiy qiladi.

Shuningdek P2c/P2d1'ning qoldiqlari yopiladi: standart hisobdagi talaba portable yoki foydalanuvchi papkasiga
o'rnatiladigan boshqa brauzerni ishga tushira olmaydi (ADR 0015 qoldiq risk 3).

Muvaffaqiyat (standart o'quvchi hisobida): "Yuklanmalar"dagi installer yoki portable `.exe` ishga tushmaydi;
dasturni o'chirish admin huquqini so'raydi; oboi o'zgarmaydi; panelda har qurilma har qoida bo'yicha haqiqiy
holatni ko'rsatadi; IT admin butun xonadagi `student` hisobini standartga bir amal bilan o'tkazadi.

## 2. Maqsadlar, maqsad emas, anti-maqsadlar

**Maqsadlar**
- Uch `os.*` qoidasini Windows Helper qo'llaydi, tekshiradi va receipt yuboradi.
- Ikkala holat (egasi talabi, 2026-12-04): o'quvchi hisobi admin yoki standart; kompyuter domenda yoki domenda emas.
- Lokal admin hisobni standartga o'tkazish va qaytarish — faqat IT adminning tasdiqlangan amali bilan.

**Maqsad emas**
- macOS, Linux (mashina yo'q). Ular `unsupported` bo'lib qoladi.
- Hisob yaratish, parol berish yoki o'zgartirish. Zaxira IT admin hisobini IT yoki o'rnatuvchi (P2e) yaratadi.
- Domen/Entra hisoblari, guruhlari va GPO'larini boshqarish.
- WDAC, BIOS/UEFI, disk shifrlash, Ctrl+Alt+Del (P2d2).
- Oboi rasmini markazdan tarqatish; ruxsat etilgan papkalar ro'yxati; xona yoki qurilma darajasidagi doimiy
  override (faqat 5.5 dagi vaqtincha olib turish bor).

**Anti-maqsadlar**
- Kompyuterda ishlaydigan admin hisobi qolmasligi.
- Qoida aslida amal qilmayotganda `applied` ko'rsatish.
- Windows, NetSchool, MeshAgent yoki Program Files'dagi o'quv dasturlarining bloklanib qolishi.
- Hisob huquqining odam tasdig'isiz o'zgarishi.
- Mavjud lokal yoki domen siyosatini jimgina bosib ketish.

## 3. Cheklovlar

- CLAUDE.md qattiq qoidalari: `organization_id`/`site_id`, TLS fail-closed, teacher API'da erkin skript yo'q,
  capability matrix'da dalilsiz `passed` yo'q.
- Helper faqat `/api/v1/device/helper/*` yo'llarida, o'z kaliti bilan (ADR 0014).
- Mavjud mexanizm qayta ishlatiladi: bazaviy siyosat, oflayn kesh, 60 s drift tekshiruvi, receipt, audit (ADR 0015);
  preview, `confirmDeviceCount`, `Idempotency-Key`, har qurilma natijasi (ADR 0010).
- P2d1 helper'ining qo'lda qabul sinovi hali o'tkazilmagan. P2h shu helper ustiga quriladi (xavf).

## 4. Yondashuvlar

**Lokal admin hisob** (egasi A'ni tanladi, 2026-12-04):

| | Mohiyati | Afzalligi / kamchiligi |
|---|---|---|
| **A. Admin buyrug'i bilan** (tanlandi) | Helper aniqlaydi, IT admin panelda ko'lam tanlab tasdiqlaydi | Markazdan, tasodifsiz / yangi amal va panel kerak |
| B. Avtomatik | Siyosat yoqilsa helper o'zi huquqni oladi | Qo'l mehnatisiz / IT xodimi ham huquqdan ayrilishi mumkin |
| C. Faqat ogohlantirish | IT qo'lda o'zgartiradi | Eng oddiy / ko'p kompyuterda juda ko'p ish |

**Dastur taqiqi** (**mening qarorim**: AppLocker):
- AppLocker (tanlandi): Windows ichida bor, adminni istisno qilish oson. KB5024351'dan keyin Windows 10 2004+ va
  Windows 11'da nashrga bog'liq emas (Microsoft hujjati; o'zimiz sinamadik).
- WDAC: kuchliroq, lekin butun mashinaga amal qiladi, noto'g'ri siyosat kompyuterni yuklanmaydigan qilishi mumkin.
- Helper'ning process guard'ini doimiy yoqish: mavjud kod, lekin 250 ms skanlash oynasi bor va yo'l ro'yxatini
  o'zimiz yuritishimiz kerak bo'ladi.

**Program Files'dan tashqaridagi dasturlar** (masalan dasturlash darsi; egasi 1-variantni tanladi, 2026-12-04):

| Variant | Mohiyati | Afzalligi / kamchiligi |
|---|---|---|
| **1. Qat'iy, kerak paytda vaqtincha olib turiladi** (tanlandi) | Doimiy istisno yo'q | Himoya butun qoladi / har kerak paytda IT admin amali |
| 2. Tanlangan xonalarda ruxsatli papka | Doimiy papka | Qo'l mehnatisiz / papkaga qo'yilgan istalgan dastur ochiladi |
| 3. Tanlangan xonalarda taqiq o'chiq | AppLocker qo'llanmaydi | Oddiy / o'sha xonalar doim himoyasiz |

## 5. Qaror qilingan "qanday"

### 5.1. Qoidalar va receipt

"Konsol foydalanuvchisi" — faol konsol sessiyasiga kirgan hisob. Uning admin ekanligi ichma-ich guruhlar bilan
birga tekshiriladi.

| Qoida | Helper nima qiladi | `applied` sharti |
|---|---|---|
| `os.standardUser` | Faqat tekshiradi, hisobni o'zi o'zgartirmaydi | konsol foydalanuvchisi admin emas |
| `os.blockAppInstall` | AppLocker qoidalari | qoidalar amaldagi (effective) siyosatda tekshirildi, xizmati ishlayapti va konsol foydalanuvchisi admin emas |
| `os.lockWallpaper` | admin bo'lmagan foydalanuvchining registry siyosati: oboi, tema va fon sozlamalarini o'zgartirish taqiqi | qiymatlar yozilgan va tekshirilgan, konsol foydalanuvchisi admin emas |

- Konsol foydalanuvchisi admin bo'lsa: receipt `failed/user_is_admin` (`os.blockAppInstall` bundan mustasno 2026-12-10 dan: egasi taqiqni administratorga ham yoydi, qoidalar tasdiqlangan bo'lsa `applied`). AppLocker qoidalari (mashina darajasida,
  admin istisno) baribir yoziladi; admin hisobining registry'siga oboi qulfi **yozilmaydi**. IT admin texnik
  xizmat uchun kirganda ham receipt shunday ko'rinadi (rost holat).
- Oboi qulfi (**mening qarorim**) faqat konsolga kirgan admin bo'lmagan foydalanuvchilarning hive'iga yoziladi,
  jurnal har SID uchun alohida. Hisob keyin admin bo'lib qolsa, keyingi kirishida o'z yozuvi qaytariladi.
- Hech kim kirmagan bo'lsa (**mening qarorim**): oxirgi konsol foydalanuvchisi uchun oxirgi tekshirilgan natija;
  hali foydalanuvchi bo'lmagan bo'lsa uchala qoida — `failed/no_user_yet`.
- `os.blockAppInstall`ni yoqish ommaviy xavfli amal (spec §7.1): saqlashda ta'sirlanadigan qurilmalar soni
  ko'rsatilib tasdiq so'raladi (**mening qarorim**).
- Qoida o'chirilsa Helper faqat o'zi yozganini jurnal bo'yicha qaytaradi. `os.standardUser` o'chirilishi hisoblarni
  o'zi qaytarmaydi (5.3).
- **Oboi** (**mening qarorim**): rasm tarqatilmaydi, o'sha paytda turgan oboi qulflanadi. Bloklash (P2d1)
  siyosati ishlatadigan registry qiymatlari bilan to'qnashmasligi shart.

### 5.2. AppLocker

- Standart o'quvchi uchun ruxsat: `%WINDIR%` va `%ProgramFiles%` (ikkala bitlik). `%WINDIR%` ichidagi foydalanuvchi
  yoza oladigan papkalar istisno qilinadi. ~~Administrators — hammasi.~~ **2026-12-10, egasi o'zgartirdi** (Windows 10
  Pro'dagi jonli sinovdan keyin): administratorlar ham bloklanadi, hammasiga ruxsat faqat SYSTEM (S-1-5-18) ga
  (helper, MeshAgent, Windows Update, antivirus). IT dasturni panel orqali yoki shu kompyuter uchun taqiqni vaqtincha
  olib turib o'rnatadi. Qoldiq risk va sabab: [ADR 0022](../../adr/0022-os-restrictions.md).
- Installer (MSI) va skriptlar ham shu chegarada. Do'kon/paketli ilovalar: oldindan o'rnatilganlari ishlaydi,
  o'quvchi yangisini o'rnata olmaydi.
- Qo'shimcha ruxsat etilgan papkalar ro'yxati yo'q (egasi qarori). O'quv dasturlari Program Files'ga o'rnatiladi;
  o'quvchi kompilyatsiya qilgan dastur, `D:\` yoki foydalanuvchi papkasidagi dasturlar faqat taqiq vaqtincha
  olib turilganda ishlaydi (5.5).
- Qo'llab bo'lmaydigan holatlar halol xabar qilinadi: Windows eski (`unsupported/os_version`); AppLocker'ni
  sozlab bo'lmadi (`failed/applocker_unavailable`); bizniki bo'lmagan lokal AppLocker siyosati bor
  (`failed/existing_policy`, unga tegilmaydi); domen GPO'sining qoidalari bor yoki bizning qiymatlarni qayta
  yozyapti (`failed/domain_policy_conflict`).
- `uninstall` Helper qo'ygan qoidalarni va xizmat sozlamasini avvalgi holiga qaytaradi.

### 5.3. Hisoblarni standartga o'tkazish

**Inventar.** Helper status hisobotiga qo'shiladi (eski helper uchun ixtiyoriy maydonlar): Administrators
a'zolari (SID, nom, turi `local|domain|group`, yoqilganmi), konsol foydalanuvchisi va u adminmi, domenga
ulanganmi, Windows nashri va build.

**Amal** (`demote` yoki `restore`):
- IT admin ko'lam (tashkilot / site / xona / qurilmalar) va **hisob nomlarini** tanlaydi (masalan `student`).
  Nom panelda inventardan yig'ilgan ro'yxatdan tanlanadi. Hisob hech qachon taxmin bilan tanlanmaydi.
- Preview: nechta qurilmada shu hisob lokal admin, nechtasida boshqa admin yo'q, nechtasi oflayn. Bir nechta
  qurilmada `confirmDeviceCount` majburiy (P1h qoidasi).
- Huquq: mavjud `policy.manage` (**mening qarorim**): markaziy admin hamma joyda, site admin va `it_support` o'z
  site'ida; o'qituvchi va talaba — yo'q.
- Yetkazish: `lock-state` javobida ishora, so'ng `/device/helper/*` ostidagi yangi yo'llar bilan olish va natija.
  Oflayn qurilma 24 soat ichida olmasa — `expired` (**mening qarorim**).
- Har so'rov va har qurilma natijasi auditda.

**Qurilmadagi himoya (Helper bajarish paytida o'zi tekshiradi, hub inventariga ishonmaydi):**
- faqat lokal hisoblar; domen/Entra hisoblari va guruhlariga tegilmaydi (`not_local`);
- ichki `Administrator` (RID 500) nishon bo'lmaydi (`builtin_account`);
- o'tkazilmaydigan, yoqilgan, Administrators'ning bevosita a'zosi bo'lgan kamida bitta **lokal** hisob qolishi
  shart, aks holda `no_other_admin`. Uning parolini IT bilishini Helper tekshira olmaydi — preview qaysi hisob
  qolishini ko'rsatadi;
- hisob Users guruhiga qo'shiladi, Administrators'dan chiqariladi; Helper jurnalga yozadi;
- ochiq sessiya admin tokenini kirishdan chiqquncha saqlaydi. Majburiy logoff yo'q (saqlanmagan ish):
  natija `done/relogon_required`, receipt qayta kirishgacha `user_is_admin`;
- `restore` faqat Helper jurnalidagi (o'zi o'tkazgan) hisoblarni qaytaradi.
- `uninstall` (**mening qarorim**) hisoblarni o'zi qaytarmaydi (talaba yana admin bo'lib qolmasin): o'tkazilgan
  hisoblar ro'yxatini chiqaradi va jurnalni saqlab qoladi, qayta o'rnatilganda `restore` ishlaydi.

### 5.4. Panel

Mavjud siyosat sahifasi belgilari ishlaydi. Qurilma holatida `os.*` natijalari sabab kodi bilan (uz/ru/en).
Yangi "Hisoblar" amali: inventar, preview, tasdiq, har qurilma natijasi. Dastur taqiqini vaqtincha olib turish:
ko'lam, muddat, tasdiq, faol istisnolar ro'yxati va muddatidan oldin bekor qilish.

### 5.5. Dastur taqiqini vaqtincha olib turish

- Faqat `os.blockAppInstall`. `os.standardUser` va oboi qulfi amalda qoladi, ya'ni admin huquqi talab qiladigan
  o'rnatish va o'chirish baribir mumkin emas.
- **Mening qarorim:** faqat `policy.manage` egasi (IT admin); o'qituvchi emas (spec §7.1: o'qituvchi bazaviy
  siyosatni bekor qila olmaydi). Ko'lam: xona yoki tanlangan qurilmalar (butun bino kerak bo'lsa — siyosatning
  o'zi o'zgartiriladi).
- **Mening qarorim:** muddat majburiy, ko'pi bilan 12 soat; tugagach taqiq o'zi qaytadi. Bir nechta qurilmada
  `confirmDeviceCount`; yoqish, bekor qilish va tugash auditda.
- Qurilma muddatni lease sifatida oladi va monoton taymer bilan hisoblaydi (dars lease'i kabi, spec §10): hub
  yo'qolsa ham muddat tugagach taqiq qaytadi; reboot'dan keyin istisno keshdan tiklanmaydi, hub qayta
  tasdiqlamaguncha taqiq amalda. O'zgarish ≤30 s ichida yetib boradi.
- Istisno paytida receipt `os.blockAppInstall`: `failed/suspended`; panel buni "vaqtincha olib turilgan,
  HH:MM gacha" deb ko'rsatadi, `applied` demaydi.
- Taqiq qaytganda ochiq turgan dasturlar yopilmaydi, faqat yangi ishga tushirish bloklanadi.

## 6. Tekshirish va qabul

- Toza mantiq (Go) soxta portlar bilan har OS'da; API PGlite testlari; panel testlari.
- `helper-windows` CI: vaqtinchalik lokal hisob bilan o'tkazish/qaytarish va `no_other_admin`, AppLocker
  qoidalarini yozish va qaytarish.
- Qo'lda runbook: standart va admin hisob, Pro va Home, imkon bo'lsa domen kompyuteri. Sinalmagani `not_tested`
  bo'lib qoladi. Qabuldan o'tmaguncha release yo'q.

## 7. Builder'ga qoldirilganlar

- AppLocker'ni qo'llash usuli (PowerShell cmdlet, WMI/CSP yoki boshqa). Laboratoriyalarda Windows 10/11 Pro va
  Home (ADR 0013), shuning uchun **birinchi vazifa** — Home mashinasida sinov (spike); ishlaydigan usul
  topilmasa, qolgan AppLocker ishi to'xtatilib egasiga qaytiladi.
- Aniq AppLocker qoidalari va istisno papkalar, registry kalitlari.
- Jadval, endpoint va kod nomlari, migratsiyalar; helper ichki paketlari; panel joylashuvi.
