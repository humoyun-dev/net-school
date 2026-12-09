# P3c — Ko'p kampus, 2-bo'lak: markazdan kampusga amal

Sana: 2026-12-10 · Holat: egasi savollarsiz davom etishni so'ragan (`/goal`: rejadagi hamma ish), qarorlar builder'niki va shu yerda yozilgan · Bog'liq: [1-bo'lak spec](2026-12-09-p3c-campus-sync-design.md), [ADR 0023](../../adr/0023-campus-hubs.md), [ADR 0007](../../adr/0007-central-university-management.md)

## 1. Maqsad va nima uchun

ADR 0007: markaziy IT admin butun universitetda quvvat, siyosat va dasturni boshqaradi. 1-bo'lakdan keyin kampus hub'lari markazga faqat holat yuboradi; markaz kampus kompyuterlarini boshqara olmaydi. Spec 3-bosqichi: "remote cloud action shu hub orqali validatsiyadan o'tadi", har site'ning bitta writer'i — kampus hub'i.

**2-bo'lak:** markaziy IT admin kampus binolari, xonalari yoki kompyuterlariga **quvvat amali** (o'chirish, qayta yuklash, uxlatish, yoqish) va kampus binosining **bazaviy siyosati**ni yuboradi; kampus uni o'zi tekshiradi va o'z mavjud xizmatlari bilan bajaradi; natija markazga qaytadi.

**3-bo'lak (keyin):** dastur o'rnatish — paket baytlarini kampusga tarqatishni talab qiladi.

## 2. Maqsadlar, maqsad emas, anti-maqsadlar

Maqsadlar:
- Markaz panelidan kampus tafsilotida: quvvat amali (ko'lam snapshot'dagi bino/xona/kompyuterlardan, qurilmalar soni tasdig'i bilan) va bino bazaviy siyosatini o'zgartirish; amallar ro'yxati va har birining kampusdagi holati.
- Kampus amalni o'z qoidalari bilan tekshiradi va o'z auditiga "markaz nomidan" deb yozadi.

Maqsad emas: dastur amallari (3-bo'lak); dars buyruqlari; markazdan kampus foydalanuvchilari, xonalari, enrollment'ini boshqarish.

Anti-maqsadlar:
- Eskirgan amal kech bajariladi (masalan aloqa uzilgandan bir soat keyin kampus kompyuterlari o'chadi).
- Markaz kampus bazasiga to'g'ridan yozadi yoki kampus tekshiruvini chetlab o'tadi.
- Bitta amal ikki marta bajariladi (qayta yuborish, qayta urinish).
- Markazdan dars buyrug'i yoki ro'yxatda yo'q amal turi bajariladi.

## 3. Yondashuvlar

| | Mohiyati | Afzallik / kamchilik |
|---|---|---|
| **A. Kampus sinxronlashda tortadi (tanlandi)** | Markaz amalni navbatga qo'yadi; kampus har sinxronlashda (`sync` javobida) kutayotgan amallarni oladi, tekshiradi, bajaradi, natijani keyingi `sync` so'rovida qaytaradi | Mavjud kanal va ishonch (kampus → markaz, CA pin, imzo); NAT ortida ishlaydi / kechikish ≤ 60 s |
| B. Markaz kampusga ulanadi | Markaz kampus API'siga to'g'ridan so'rov yuboradi | Tez / kampus kirish nuqtasini ochish, NAT, ikki tomonlama ishonch — 1-bo'lak anti-maqsadi |
| C. Markaz amalni alohida kalit bilan imzolaydi | A + har amalga markaz Ed25519 imzosi | TLS proksida ochilsa ham himoya / markazda yangi kalit va kalit almashish; CA pin allaqachon markazni tasdiqlaydi — hozir ortiqcha |

**Tanlov: A.** Markaz haqiqiyligini pin qilingan CA kafolatlaydi (1-bo'lak); amal tekshiruvi — kampusda.

## 4. Qaror qilingan "qanday"

### 4.1. Amal turlari (yopiq ro'yxat)
- `power`: `{ type: shutdown | reboot | sleep | wake, scope: sites | rooms | devices (faqat shu kampus snapshot'idagi ID'lar), confirmDeviceCount }`.
- `baseline`: `{ siteId, expectedVersion: int | null, document: BaselineDocument, confirmDeviceCount?: int }` — kampus binosining bazaviy siyosatini almashtiradi. `confirmDeviceCount` ixtiyoriy: kampus uni faqat o'zgarish dastur o'rnatishni bloklashni (`os.blockAppInstall`) yoqsa talab qiladi (mavjud `PolicyService` qoidasi).
- Boshqa har qanday tur — kampus `rejected/unsupported_action`.

### 4.2. Markaz
- `campus_actions(id, organization_id, hub_id, kind, payload jsonb, requested_by, created_at, expires_at, delivered_at, status, result jsonb, updated_at)`. Holatlar: `pending → delivered → done | failed | rejected | expired`, va `cancelled` (faqat `pending`da).
- Yaratish faqat butun tashkilot IT admini (`power` uchun `power.manage`, `baseline` uchun `policy.manage`, tashkilot ko'lamida); bekor qilingan yoki eskirgan (sinxronlanmagan > 3 daqiqa) kampusga yaratib bo'lmaydi — 409 `campus_stale`; ko'lam snapshot'dagi ID'lardan; `confirmDeviceCount` snapshot bo'yicha (bir nechta qurilmada majburiy, 409 `confirmation_required`). `Idempotency-Key`. Audit `campus.action_created`, `campus.action_cancelled`.
- `expires_at = created_at + 10 daqiqa`. Shu vaqtgacha yetkazilmasa — `expired` (maintenance tick, audit).
- `sync` javobi kutayotgan (`pending`, muddati o'tmagan) amallarni qaytaradi (ko'pi bilan 20 ta) va ularni `delivered` qiladi. Kampus natija yubormaguncha `delivered` amal keyingi javoblarda yana keladi (kampus ID bo'yicha takrorlamaydi).
- `sync` so'rovi `actionResults` olib keladi: `{ id, status: done | failed | rejected, code: string | null, summary }`; markaz natijani yozadi (faqat shu hub'ning amali), audit `campus.action_result`.

### 4.3. Kampus
- `campus-join` paytida (va eski join qilingan kampusda birinchi tick'da) kampus bazasida **markaz xizmat foydalanuvchisi** yaratiladi: parolsiz (login qila olmaydi), kampus tashkiloti bo'yicha IT admin roli. Amallar shu foydalanuvchi nomidan mavjud xizmatlar (`PowerService.create`, `PolicyService.putBaseline`) orqali bajariladi; audit `details`ga markaz aktorining ID va ismi yoziladi.
- Tekshiruv (birinchisi yiqilsa — `rejected` va kod): tur ro'yxatda; `expires_at` o'tmagan (kampus soati bo'yicha, 30 s tolerantlik); ko'lamdagi har ID shu kampusniki; `baseline.expectedVersion` joriy versiyaga teng (aks holda `conflict`); `confirmDeviceCount` kampusning o'z hisobiga teng (aks holda `confirmation_required`). Mavjud xizmat qaytargan xato kodi natijaga ko'chadi (`failed`).
- `campus_action_receipts(id PK = markaz amal ID'si, received_at, status, code, summary, local_ref, reported_at)` — bir amal bir marta bajariladi; natija markaz `200` qaytarguncha har sinxronlashda yuboriladi.
- Quvvat natijasi: kampus quvvat amali yakunlanguncha `summary` (`{ total, succeeded, failed, unknown }`) keyingi sinxronlashlarda yangilanadi; terminal holatda `done` yoki `failed`.

### 4.4. Snapshot kengaytmasi
- `sites[].baseline: { version: int, document } | null` — markaz panelida tahrirlash uchun joriy hujjat va `expectedVersion`.

### 4.5. Panel (markaz)
- Kampus tafsilotida "Amallar": quvvat amali dialogi (ko'lam snapshot'dan, soni va tasdiq — mavjud quvvat sahifasi naqshi), bino siyosati tahriri (mavjud bazaviy siyosat tahririni qayta ishlatib, faqat yuborish markazga), amallar ro'yxati (holat, natija xulosasi, `pending`ni bekor qilish). Eskirgan yoki uzilgan kampusda tugmalar o'chiq va sababi ko'rsatiladi. uz/ru/en.

## 5. Tekshirish
- Ikki `createApp()` (markaz + kampus) bilan: quvvat amali markazda yaratiladi → keyingi tick'da kampusda o'z quvvat amali paydo bo'ladi (soxta DeviceManagement) → natija markazga qaytadi; bitta amal ikki marta kelganda bir marta bajariladi; muddati o'tgan amal rad etiladi; begona ID, ro'yxatda yo'q tur, noto'g'ri `confirmDeviceCount`, eskirgan `expectedVersion` — `rejected` kodlari bilan; bekor qilingan `pending` kampusga yetmaydi; eskirgan kampusga yaratish 409; dars buyrug'i turi rad etiladi; RBAC (site IT admin, o'qituvchi — 403); standalone o'zgarmaydi.

## 6. Builder'ga qoldirilganlar
Endpoint, kod va jadval nomlari; xizmat foydalanuvchisi nomi va uni qayta ishlatish; `summary` aniq shakli; panel joylashuvi; ADR 0023ga qo'shimcha bo'lim yoki yangi ADR (keyingi bo'sh: 0024).
