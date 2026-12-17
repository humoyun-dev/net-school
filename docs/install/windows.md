# Windows kompyuterni NetSchool'ga o'rnatish (IT admin uchun)

Holat: tartibning bir qismi bitta Windows 11 Home x64 laptopda sinalgan
([2026-12-07 natijasi](../poc/results/windows-x64-2026-12-07-home-manual.md)). Qayta yuklash, dastur o'rnatish va
dars fayllari hech qaysi kompyuterda sinalmagan. Imzolangan installer yo'q.

## 0. Kompyuterni tayyorlash (majburiy)

Dasturiy cheklovlarni jismoniy kirish bilan chetlab o'tish mumkin (boshqa diskdan yuklash, diskni olish). Shuning
uchun har kompyuterda:

1. **BIOS/UEFI administrator paroli** — o'quvchi sozlamalarni o'zgartira olmasin.
2. **Yuklash tartibi:** faqat ichki disk; USB, CD va tarmoqdan yuklash o'chiq (yoki parol bilan). Secure Boot yoqiq.
3. **Disk shifrlash:** BitLocker (Pro/Education) yoki "Шифрование устройства" (Home). Tiklash kalitini IT saqlaydi.
4. **O'quvchi hisobi standart** (administrator emas). Administrator hisobining paroli faqat IT'da.
5. Wake-on-LAN kerak bo'lsa BIOS va tarmoq kartasida yoqiladi.
6. **Uyqu.** Uyqudagi kompyuterni ko'rish, boshqarish va bloklash ishlamaydi. Helper Windows'dan bo'sh turgan kompyuterni
   uxlatmaslikni so'raydi (ekran o'chishi mumkin). **Haqiqiy kompyuterda hali sinalmagan**; Modern Standby noutbukda va
   batareyada Windows so'rovni cheklashi mumkin. So'rov "Sleep" tugmasi, quvvat tugmasi va qopqoq yopilishini to'xtatmaydi. Noutbukda
   administrator PowerShell'ida: `powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0` va
   `powercfg /setactive SCHEME_CURRENT`.

## 1. Tayyorgarlik

- Panelda bino va xona yaratilgan (**Binolar va xonalar**), bino uchun MeshCentral domeni belgilangan.
- Hub CA sertifikati (`hub-ca.pem`), agar hub sertifikati ommaviy CA'dan bo'lmasa.
- Companion paketi (dasturchi yig'adi): `pnpm build:helper && pnpm --filter @netschool/companion pack:win --arch x64`.
- MeshAgent o'rnatuvchisi: `docker compose exec api node dist/cli.mjs mesh-agent-installer --site "<bino>" --arch x64 --out /tmp/agent.exe`, keyin `docker compose cp api:/tmp/agent.exe .`.

## 2. Har kompyuterda

1. Panelda **Kompyuterlar → Ro'yxatdan o'tkazish tokenlari → Token chiqarish** (xona va soni). Har kompyuterga bitta token.
2. Paketni o'quvchi yoza olmaydigan papkaga yoying (masalan administratorning `Downloads`).
3. Administrator buyruq satrida (token buyrug'i paneldan nusxalanadi):
   ```bat
   set "NETSCHOOL_ENROLL_TOKEN=nse_..."
   enroll.cmd --hub https://<hub> --ca <hub-ca.pem>
   ```
4. O'qituvchi ekranini uzatish ishlatilsa, hub CA'sini Windows ishonch omboriga qo'shing (administrator):
   `certutil -addstore -f Root hub-ca.pem`. Bu qadamsiz tomosha oynasi ulanmaydi (sertifikat tekshiruvi
   chetlab o'tilmaydi).
5. MeshAgent'ni administrator sifatida o'rnating (`agent.exe` → Install).
6. Panelda **Kompyuterlar** sahifasida kompyuter paydo bo'lgach **Bog'lash** tugmasi bilan MeshAgent'ga bog'lang.
7. Tekshiring: Companion "online", MeshAgent "onlayn", yonida **Helper <versiya>**.

**Dars ekran yozuvi** (monitoring) kompyuterda alohida sozlashni talab qilmaydi: hub'da yoqilgach (`RECORDINGS_DIR`) Companion darsda ekranni o'zi yozadi va yuboradi, mavjud Companion'dan boshqa hech narsa o'rnatilmaydi. Yoqish, disk va saqlash muddati: [compose README](../../infra/compose/README.md#dars-ekran-yozuvi-monitoring). Yoqishdan oldin o'quvchi va o'qituvchilar yozma foydalanish qoidasi yoki kirish xabarini qabul qilgan bo'lishi shart.

## 3. Yangilash va orqaga qaytarish

- **Paneldan** (bosh administrator): [compose README](../../infra/compose/README.md#netschoolni-markazdan-yangilash). Darsdagi kompyuter dars tugagach yangilanadi; yangi Helper 3 daqiqada hub'ga yetmasa eskisi o'zi qaytadi.
- Yangi paketni yoyib `install.cmd` (administrator). Qayta ro'yxatdan o'tkazish shart emas.
- **Dastur taqiqi (`os.blockAppInstall`) amalda bo'lgan kompyuterda administrator ham bloklanadi** (2026-12-10):
  `Downloads`dagi paketning `.cmd` va `.exe` fayllari ishlamaydi. Paketni `%ProgramFiles%` ostidagi papkaga yoying
  (masalan `C:\Program Files\NetSchool-paket`) yoki avval faqat shu kompyuter uchun taqiqni vaqtincha olib turing
  (§4 dagi 2–3-qadamlar). Bu §4 dagi `uninstall.cmd` va MeshAgent `agent.exe` ga ham tegishli. Boshqa dasturlarni
  o'rnatish — faqat panel orqali yoki shu kompyuter uchun vaqtincha olib turib.
- O'rnatish yarmida yiqilsa helper eski nusxaga **o'zi qaytadi** va eski xizmatni qayta ishga tushiradi.
- Muvaffaqiyatli o'rnatilgan versiyadan qaytish: oldingi paketning `install.cmd` ini ishga tushiring (oldingi
  paket zip'ini saqlab qo'ying).
- **Dastur taqiqi (`os.blockAppInstall`) bo'lgan kompyuterda AppLocker'ni bilmaydigan (2026-12-08 dan oldingi)
  helper'ga qaytmang** yoki avval faqat shu kompyuterlar uchun taqiqni vaqtincha olib turing (§4 dagi 2–3-qadamlar)
  va receipt `failed/suspended` bo'lgach qayting. Eski helper qoidalarni olib tashlamaydi (`unsupported` deydi) va
  o'z uninstall'ida jurnalni o'chiradi. Paneldan yangilashdagi avtomatik qaytish oldidan olib turib bo'lmaydi:
  shunday bo'lsa joriy paketning `install.cmd` ini qayta ishga tushiring (yangi helper qoidalarni yana boshqaradi),
  kerak bo'lsa keyin `uninstall.cmd`.

## 4. O'chirish (faqat IT)

**Ma'lum cheklov:** `uninstall.cmd` brauzer siyosatini (Chrome/Edge reyestr qiymatlari) va native host manifestini olib tashlamaydi: o'chirilgan kompyuterda Chrome/Edge siyosat bo'yicha kengaytmalarni cheklashda davom etadi. Kerak bo'lsa `HKLM\SOFTWARE\Policies\{Google\Chrome,Microsoft\Edge}` ostidagi NetSchool qiymatlarini qo'lda olib tashlang (Unix'da `uninstall` ularni o'zi olib tashlaydi, [ADR 0027](../adr/0027-unix-helper.md)).

`uninstall.cmd` (paket papkasidan, administrator; taqiq amalda bo'lsa paket `%ProgramFiles%` ostida bo'lsin, §3): xizmat, Companion va siyosatlar olib tashlanadi. MeshAgent:
`agent.exe` → Uninstall. Keyin panelda kompyuterni **chiqarish**. O'quvchi fayllari o'chirilmaydi.

Dastur taqiqi (`os.blockAppInstall`) yoqilgan bo'lsa, `uninstall.cmd` AppLocker qoidalarini SYSTEM huquqida bir
martalik vazifa bilan olib tashlaydi (jurnal yo'qolgan bo'lsa ham, `System32\AppLocker\MDM` da fayl bo'lsa).
Vazifa yiqilsa uninstall xato beradi va helper jurnallarini saqlaydi. Zaxira yo'li — **faqat shu kompyuter** uchun
vaqtincha olib turish ([ADR 0022](../adr/0022-os-restrictions.md)). Paneldagi qoidani o'chirish emas: u butun bino
yoki tashkilotdagi kompyuterlarga ta'sir qiladi, tashkilot bazasida yoqilgan qoidani bino IT'si o'chira olmaydi va
o'chirilgan qoidaning receipt'i yo'q (olib tashlash yiqilgani ko'rinmaydi).

1. Helper'ni `install.cmd` bilan qayta o'rnating (yiqilgan uninstall xizmatni o'chirgan; qayta ro'yxatdan o'tkazish
   shart emas).
2. Panelda **Siyosat → Dastur taqiqini vaqtincha olib turish**: faqat shu kompyuterni tanlang, muddat uninstall
   tugaguncha yetsin (masalan 90 daqiqa). Muddat tugasa xizmat qoidalarni qayta yozadi.
3. 5 daqiqa kuting: olib tashlash fonda ishlaydi, receipt esa darhol `failed/suspended` deydi; olib tashlash
   yiqilsa (har PowerShell chaqiruvi 2 daqiqagacha) receipt `failed/apply_failed` ga o'zgaradi. Xona sahifasida
   plitka "vaqtincha olib turilgan, HH:MM gacha" desin. "Siyosat qo'llanmadi" (izohda "Sozlamani qo'llab
   bo'lmadi") bo'lsa — qoidalar olib tashlanmadi, uninstall qilmang
   ([runbook, favqulodda olib tashlash](../poc/results/windows-x64-p2h-manual.md#favqulodda-olib-tashlash)).
4. Olib turish tugamasdan `uninstall.cmd`: qoidalarni xizmat allaqachon olib tashlagan, MDM bridge kerak emas.

Standart qilingan hisoblar o'zi admin bo'lib qaytmaydi.

## 5. Moslik

Yangilash tartibi: avval hub, keyin kompyuterlar. Eski komponent bilan quyidagicha bo'ladi.

| Hub funksiyasi | Kompyuterda kerak | Eski komponentda nima bo'ladi |
|---|---|---|
| Xabar, bloklash, miniatura | Companion | — |
| Dars fayllari (tarqatish, topshirish) | `classroom.files` bildiradigan Companion | buyruq natijasi "bajarilmadi" (qo'llanmaydi) |
| Dastur o'rnatish (P2g) | `software` bildiradigan Helper | darhol "Helper eskirgan" |
| Lokal hisob amallari (P2h) | Helper (2026-12-07 yoki yangi) | amal 24 soatda eskiradi |
| Oboi qulfi (P2h siyosati) | Helper (2026-12-07 yoki yangi) | siyosat qo'llanmaydi |
| Dastur o'rnatish taqiqi (P2h `os.blockAppInstall`) | Helper (2026-12-08 yoki yangi) | receipt `unsupported`, qoidalar yozilmaydi; yangi helper yozib qo'ygan qoidalar olib tashlanmaydi (§3) |
| Dastur taqiqini vaqtincha olib turish (P2h) | Helper (2026-12-09 yoki yangi) | olib turish e'tiborsiz qoldiriladi; panelda "vaqtincha olib turilgan" ko'rinmaydi (taqiq qo'llangan kompyuter "Siyosat kutilmoqda") |
| O'qituvchi ekrani (P2a) | yangi Companion va Windows'dagi hub CA | eski Companion: oyna ochilmaydi; CA yo'q: oyna ochilib o'zi yopiladi |
| Dars oxirida qayta yuklash, quvvat | MeshAgent bog'langan | natijada "bog'lanmagan" |
