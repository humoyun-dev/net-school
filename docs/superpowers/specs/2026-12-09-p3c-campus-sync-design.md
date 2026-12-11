# P3c — Ko'p kampus: kampus hub'lari markazga holat va tarix yuboradi (1-bo'lak)

Sana: 2026-12-09 · Holat: egasi savollarsiz boshlashga ruxsat berdi ("ha"), qarorlar builder'niki va shu yerda yozilgan · Bog'liq: [ADR 0007](../../adr/0007-central-university-management.md), [spec 3-bosqich](../../architecture/NETSCHOOL_ARCHITECTURE_v1.md), [yo'l xaritasi P3c](../plans/2026-10-27-netschool-roadmap.md)

## 1. Maqsad va nima uchun

Hozir butun universitet bitta markaziy hub bilan boshqariladi, kampus — `site` (ADR 0007). Bu kampuslar markaz bilan barqaror tarmoqqa ega bo'lsa yetadi. Spec 3-bosqichi keyingi kengaytmani belgilaydi: **bir nechta kampus hub'i**, har site'ning bitta authoritative writer'i (o'z hub'i), markaz tarix va hisobotni **eventual sync** bilan oladi, aloqa yo'qda markaz faqat eskirgan holatni ko'rsatadi, dars buyrug'i markaz va LAN'dan bir vaqtda boshqarilmaydi.

Bu ish ikki bo'lakka bo'linadi. **1-bo'lak (shu hujjat):** kampus hub'i markazga holat va audit tarixini yuboradi, markaz uni faqat o'qish uchun "oxirgi sinxronlash" belgisi bilan ko'rsatadi. **2-bo'lak (keyin, egasi 1-bo'lakni ko'rgach):** markazdan kampusga amal (quvvat, dastur, siyosat) — kampus uni tortib oladi va o'zi tekshiradi.

## 2. Maqsadlar, maqsad emas, anti-maqsadlar

Maqsadlar:
- Markaziy IT admin bitta panelda hamma kampus hub'larini ko'radi: kampus nomi, oxirgi sinxronlash vaqti, eskirganmi, binolar/xonalar/kompyuterlar va ularning holati (onlayn, helper versiyasi, siyosat natijalari xulosasi), kampus audit tarixi.
- Kampus hub'i markazsiz to'liq ishlaydi; markaz bilan aloqa tiklanganda tarix yo'qolmasdan yetib boradi.
- Mavjud bitta hub o'rnatmalari (`standalone`) hech o'zgarmaydi.

Maqsad emas (1-bo'lakda):
- Markazdan kampus kompyuterlariga har qanday amal (2-bo'lak).
- Foydalanuvchilar, rollar, siyosat, dastur katalogini hub'lar orasida ko'chirish.
- Cloud (internetdagi) markaz uchun alohida o'rnatish: markaz — oddiy NetSchool hub'i, qayerda turishi o'rnatuvchining tanlovi.

Anti-maqsadlar (texnik ishlasa ham muvaffaqiyatsizlik):
- Markaz kampus site'iga yozadi yoki dars buyrug'i beradi (bitta writer qoidasi buziladi).
- Miniatura, ekran yoki boshqa media markazga yuboriladi (CLAUDE.md qattiq qoidasi).
- Sessiyalar, parollar, kalitlar, idempotency kalitlari, outbox markazga chiqadi.
- Markaz bilan TLS tekshiruvi o'chiriladi yoki kampus markazni "ishonchsiz" rejimda tanib qoladi.
- Markaz kampusga ulanadi (kampus NAT ortida bo'lishi mumkin; ulanish faqat kampusdan markazga).

## 3. Cheklovlar

- CLAUDE.md qattiq qoidalari: har yozuvda `organization_id` (va kerakli joyda `site_id`); TLS fail-closed (`rejectUnauthorized: false` yo'q); erkin buyruq API'da yo'q; media DB/outbox/audit'ga yozilmaydi; repo'da maxfiy kalit yo'q.
- Spec §13: dastlab ko'p servisli federatsiya, Kafka, Kubernetes yo'q — oddiy HTTPS so'rov va PostgreSQL yetadi.
- Universitet miqyosi (P2f): kampusda 3000 tagacha kompyuter bo'lishi mumkin — snapshot shu hajmda ishlashi kerak.

## 4. Yondashuvlar

| | Mohiyati | Afzallik / kamchilik |
|---|---|---|
| **A. Xuddi o'sha jadvallarga ko'chirish** | Kampus site/xona/kompyuterlari markazning `sites`, `rooms`, `devices` jadvallariga yoziladi, mavjud sahifalar ularni o'zi ko'rsatadi | UI tekin / markazning **har** yozish yo'li (quvvat, dastur, siyosat, dars, enrollment, xona tahriri…) kampus site'ini rad etishni o'rganishi shart — bittasi unutilsa bitta writer qoidasi buziladi |
| **B. Alohida faqat-o'qish modeli (tanlandi)** | Markazda `campus_hubs` va kampus snapshot/audit jadvallari; yangi "Kampuslar" sahifasi | Markazning mavjud yozish yo'llariga umuman tegmaydi, xavf kichik, 1-bo'lak hajmida / kampus ma'lumoti mavjud sahifalarda (masalan quvvat) ko'rinmaydi — 2-bo'lak shu yerga amal qo'shadi |
| C. PostgreSQL mantiqiy replikatsiyasi | Kampus DB'sidan markaz DB'siga jadval replikatsiyasi | Kod kam / markazdan kampus DB'siga ulanish, hamma jadval (sessiya, kalit) ko'chadi, NAT ortida ishlamaydi — anti-maqsadlarni buzadi |

**Tanlov: B** — bitta writer qoidasini kod tuzilishi bilan kafolatlaydi (markazda kampus uchun yozish yo'li umuman yo'q).

## 5. Qaror qilingan "qanday"

### 5.1. Hub roli
- `standalone` (standart, hozirgi xatti-harakat): hech qanday yangi narsa ishlamaydi.
- **Markaz:** alohida sozlama yo'q; markaziy IT admin juftlash tokeni yaratgani zahoti u kampuslarni qabul qila boshlaydi.
- **Kampus:** `CENTRAL_URL` va `CENTRAL_CA_FILE` (markaz CA'si, pin) berilgan va `netschool-admin campus-join` bajarilgan hub.

### 5.2. Juftlash (bitta writer)
1. Markaziy IT admin (faqat butun tashkilot bo'yicha IT admin) panelda kampus nomini kiritib bir martalik token oladi (24 soat, bir marta ishlatiladi, auditda; token faqat bir marta ko'rsatiladi).
2. Kampus hub'ida admin `netschool-admin campus-join --token …` bajaradi: kampus Ed25519 kalit juftini yaratadi, markazga `claim` (token + ochiq kalit) yuboradi, javobda `hubId` oladi. Maxfiy kalit repo'da emas, kampus hub'ining `secrets` joyida (compose secret yoki DB'da, builder tanlaydi; log'ga chiqmaydi).
3. Kampus o'z `organization_id`/`site_id`larini saqlaydi; markaz kampus ma'lumotini **o'z** `organization_id`si bilan, `source_hub_id` va `synced_at` bilan saqlaydi. ID'lar UUID, to'qnashmaydi; kampus site ID'si markazning o'z site'i yoki boshqa kampusniki bilan to'qnashsa sinxronlash rad etiladi (`site_conflict`).
4. Markaziy IT admin kampusni bekor qila oladi (revoke): kalit darhol ishlamaydi, saqlangan ma'lumot "bekor qilingan" deb qoladi (o'chirish alohida amal emas, 1-bo'lakda yo'q).

### 5.3. Ishonch
- Faqat kampus → markaz HTTPS; kampus markaz CA'sini pin qiladi, TLS fail-closed.
- Har sinxronlash so'rovi kampus kaliti bilan imzolanadi (mavjud qurilma imzosi naqshi: method, path, vaqt, tana; `SIGNATURE_WINDOW_MS` oynasi, qayta yuborish rad). Bekor qilingan yoki noma'lum hub — 401.

### 5.4. Nima ko'chadi
- **Snapshot** (har sinxronlashda to'liq, oxirgisi oldingisini almashtiradi): kampus site'lari (id, nom), xonalar (id, site, nom), kompyuterlar (id, site, xona, hostname, OS, onlayn/oxirgi signal, helper versiyasi, bazaviy siyosat natijalari xulosasi — har qoida holati), faol darslar soni, kampus hub versiyasi.
- **Audit**: kampus `audit_events` — o'zgarmas tarix, kursor bilan (vaqt + id), partiyalab; markaz qabul qilgan oxirgi kursorni qaytaradi; bir partiya ikki marta kelsa takrorlanmaydi.
- **Hech qachon**: miniatura/media, sessiyalar, parollar, kalitlar, enrollment tokenlari, idempotency, outbox, events, foydalanuvchilar va rollar jadvali. Audit yozuvidagi aktor kampus foydalanuvchisi ID'si sifatida qoladi (markazda u foydalanuvchi yo'q — panel "kampus foydalanuvchisi" deb ko'rsatadi; ism audit `details`da bo'lsa o'sha).
- Sxema qat'iy (zod `strictObject`): ro'yxatda yo'q maydon bilan kelgan so'rov rad etiladi.

### 5.5. Ritm va eskirish
- Kampus har 60 s va ishga tushganda sinxronlaydi; xato bo'lsa keyingi tick'da qayta urinadi, boshqa workerlarni to'xtatmaydi.
- Markaz: oxirgi muvaffaqiyatli sinxronlash 3 daqiqadan eski bo'lsa kampus "eskirgan" (panelda belgi va "holat HH:MM dagi"). Kampus `healthz`ida `central: ok | stale | disabled`.

### 5.6. Panel (markaz)
- Yangi "Kampuslar" sahifasi (faqat butun tashkilot IT admini; site IT admin, o'qituvchi, talaba — 403): kampuslar ro'yxati (nom, oxirgi sinxronlash, eskirgan belgisi, kompyuterlar onlayn/jami, siyosat xatolari soni), kampus tafsiloti (binolar → xonalar → kompyuterlar jadvali, faqat o'qish), kampus audit tarixi, juftlash tokeni yaratish va bekor qilish. Hech qanday amal tugmasi yo'q (2-bo'lak). uz/ru/en.

### 5.7. Dars buyruqlari
Markazdan hech qachon (spec). 1-bo'lakda markazda kampus uchun umuman yozish yo'li yo'q.

## 6. Tekshirish

- Bitta vitest'da ikki `createApp()` (markaz va kampus), har biri o'z PGlite bazasi bilan; kampus markaz sertifikatini pin qiladi va haqiqiy HTTPS orqali sinxronlaydi.
- Testlar: token bir martalik va muddatli; claim; imzosiz, eski vaqtli, qayta yuborilgan va bekor qilingan hub so'rovi rad; snapshot almashinadi; audit kursori takrorlanmaydi; eskirgan belgisi; site ID to'qnashuvi; RBAC (faqat butun tashkilot IT admini); noto'g'ri CA bilan sinxronlash yiqiladi (ishonchsiz rejim yo'q); snapshot sxemasida media maydoni yo'q; `standalone`da hamma mavjud testlar o'zgarishsiz o'tadi.
- Qo'lda: ikki compose hub bilan runbook (keyin, egasi xohlasa).

## 7. Builder'ga qoldirilganlar

Jadval, endpoint va kod nomlari, migratsiya; kampus maxfiy kalitining aniq saqlanish joyi (repo'da emas, log'da emas); snapshot hajmi uchun so'rov tanasi chegarasi (3000 kompyuter sig'ishi shart); audit partiya hajmi; panel joylashuvi; ADR raqami (keyingi bo'sh: 0023).
