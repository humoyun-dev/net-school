# P3c — Ko'p kampus, 3-bo'lak: markazdan kampusga dastur tarqatish

Sana: 2026-12-10 · Holat: egasi savollarsiz davom etishni so'ragan (`/goal`), qarorlar builder'niki · Bog'liq: [2-bo'lak spec](2026-12-10-p3c-campus-actions-design.md), [ADR 0024](../../adr/0024-campus-actions.md), [ADR 0018](../../adr/0018-software-distribution.md), [ADR 0007](../../adr/0007-central-university-management.md)

## 1. Maqsad

ADR 0007: markaziy IT admin butun universitetda dastur o'rnatadi, yangilaydi va o'chiradi. 2-bo'lakdan keyin markaz kampusga quvvat va siyosat yubora oladi, dastur — yo'q: paket fayli markaz katalogida, kampus kompyuterlari esa faqat o'z hub'idan yuklaydi (P2g). **3-bo'lak:** yangi amal turi `software` — kampus paketni markazdan o'zi yuklab oladi, o'z qoidalari bilan tekshirib o'z katalogiga qo'shadi va mavjud rollout xizmati bilan tarqatadi.

## 2. Maqsadlar va anti-maqsadlar

Maqsadlar: markaz panelidan kampus kompyuterlariga markaz katalogidagi paketni o'rnatish / yangilash / o'chirish; kampusda paket va amal natijasi ko'rinadi; natija (rollout jarayoni) markazga qaytadi.

Anti-maqsadlar:
- Kampus o'z qoidalari (MSI tekshiruvi, NetSchool yangilanishining reliz imzosi, katalog chegarasi) bilan rad etadigan paket o'rnatiladi.
- Markaz paketi yo'lda o'zgaradi va kampus buni sezmaydi (SHA-256 mos kelishi shart).
- Kampus markaz katalogidagi ixtiyoriy faylni yuklay oladi (faqat shu hub'ga yuborilgan amaldagi paket).
- Katta faylni yuklash sinxronlashni to'xtatib qo'yadi (holat va audit kechikmaydi).
- Bitta amal ikki marta rollout yaratadi.

## 3. Yondashuvlar

| | Mohiyati | Afzallik / kamchilik |
|---|---|---|
| **A. Kampus paketni markazdan tortadi (tanlandi)** | Amalda paket metadata va SHA-256; kampus imzolangan `GET` bilan faylni oladi, o'z `CatalogService.upload` qoidalari bilan katalogga qo'shadi, keyin `RolloutService.create` | Mavjud ishonch kanali, kampus qoidalari saqlanadi / katta fayl kampus → markaz yo'nalishida |
| B. Fayl `sync` javobida | Paket baytlari sinxronlash javobiga qo'shiladi | Bitta so'rov / yuzlab MB javob, sinxronlash bloklanadi, 8 MiB chegarasi |
| C. Kampus admini paketni qo'lda yuklaydi | Markaz faqat "shu SHA-256 li paketni tarqat" deydi | Kod kam / markaziy boshqaruv emas (ADR 0007 talabi buziladi) |

**Tanlov: A.**

## 4. Qaror qilingan "qanday"

### 4.1. Amal
- `software`: `{ type: install | uninstall | update, package: { id, kind: msi | netschool, name, version, fileName, size, sha256 }, scope: sites | rooms | devices (snapshot'dan), batchSize: 1..500, confirmDeviceCount }`. `netschool` paket faqat `update` bilan (P2g qoidasi). Ruxsat: tashkilot ko'lamida `software.deploy`.
- Markaz yaratishda: paket markaz katalogida bor va eskirmagan (`retired` emas), turi mos; ko'lam snapshot'dan; qurilmalar soni tasdig'i — 2-bo'lak qoidalari.

### 4.2. Paketni yuklash
- Markazda `GET /api/v1/campus/packages/:sha256` — hub imzosi bilan (`sync` kabi, tana bo'sh); faqat shu hub'ga yuborilgan, tugamagan (`pending | delivered`) yoki oxirgi 24 soatda yaratilgan `software` amalidagi paket; aks holda 403. Javob — fayl oqimi.
- Kampusda: katalogda shu SHA-256 li eskirmagan paket bo'lsa — qayta yuklanmaydi. Aks holda kampus faylni CA-pin qilingan HTTPS bilan vaqtinchalik faylga oladi, SHA-256 va hajmni tekshiradi (mos kelmasa `failed/hash_mismatch`), keyin mavjud `CatalogService.upload` (xizmat foydalanuvchisi nomidan) bilan o'z qoidalari bo'yicha katalogga qo'shadi; rad etilsa `rejected/<kod>` (masalan `package_invalid`).
- Yuklash `sync` tick'ini bloklamaydi: executor amalni `running` (`summary.stage: 'downloading'`) qilib qabul qiladi, yuklash va import alohida davom etadi; kampus qayta ishga tushsa tugallanmagan yuklash qaytadan boshlanadi (receipt bo'yicha).

### 4.3. Tarqatish va natija
- Import tugagach `RolloutService.create(serviceCtx, { type, packageId: <kampus paketi>, scope, batchSize, confirmDeviceCount }, key = amal ID'si)` — bitta amal bitta rollout. Tekshiruvlar 2-bo'lak tartibida (muddat yuklashni boshlashdan oldin tekshiriladi; boshlangan yuklash muddat o'tsa ham tugaydi).
- `summary`: `{ stage: 'downloading' | 'deploying', total, done, failed, pending }`; rollout `completed` — `done` (kamida bitta `failed` bo'lsa ham `done`, sonlar summary'da), `cancelled` — `failed/cancelled`.

### 4.4. Panel (markaz)
- Kampus "Amallar"ida "Dastur": markaz katalogidan paket, tur, ko'lam, partiya hajmi, tasdiq; ro'yxatda bosqich va sonlar. uz/ru/en.

## 5. Tekshirish
Ikki `createApp()` bilan: MSI (OLE sarlavhali sinov fayli) va test reliz kaliti bilan imzolangan `.nsu`; markaz amal → kampus yuklaydi, katalogga qo'shadi, rollout yaratadi → natija markazga; SHA-256 mos kelmasa `failed/hash_mismatch`, katalogga tushmaydi; kampus qoidasi rad etsa `rejected`; paket allaqachon bor — qayta yuklanmaydi; boshqa hub'ning yoki amalda yo'q paketni yuklash 403; takroriy yetkazish ikkinchi rollout yaratmaydi; yuklash paytida sinxronlash davom etadi; qayta ishga tushgandan keyin yuklash tugaydi.

## 6. Builder'ga qoldirilganlar
Nomlar, yuklashning ichki tuzilishi (tick'dan tashqari ish), vaqtinchalik fayl joyi, `summary` maydonlarining aniq to'plami, panel joylashuvi, ADR (0024ga bo'lim yoki yangi 0025).
