# P2g — markaziy dastur o'rnatish (Windows) — dizayn

Sana: 2026-12-08. Holat: egasi 2026-12-08'da `/goal` bilan rejadagi ishlarni bajarishni buyurdi. Bu dizayndagi
tanlovlar **mening qarorim** va egasi bilan hali tekshirilmagan.
Asos: spec §7.1, [ADR 0007](../../adr/0007-central-university-management.md), yo'l xaritasi P2g, ADR 0014 (helper).

## 1. Maqsad

IT admin dasturni markazdan bitta kompyuterdan butun universitetgacha o'rnatadi, yangilaydi va o'chiradi.
Faqat markaziy katalogdagi checksum'li va imzolangan paket; har qurilma natijasi ko'rinadi; ommaviy amal
bosqichma-bosqich; hammasi auditda.

**Maqsad emas:** macOS/Linux paketlari; winget; EXE o'rnatuvchilar; MSI parametrlari/transform'lari;
o'quvchi o'zi o'rnatishi; litsenziya hisobi.

**Anti-maqsadlar:** hub yoki panel orqali ixtiyoriy buyruq yoki argument bajarish; tekshirilmagan faylni SYSTEM
sifatida ishga tushirish; bitta xato bosish butun universitetga birdan tarqalishi.

## 2. Yondashuvlar

- **A — hub'ga yuklangan MSI (tanlandi).** Oflayn ishlaydi (hub — kesh), `msiexec` argumentlari qat'iy,
  o'chirish ham shu paket bilan. Cheklov: faqat MSI.
- B — winget ID'lari. Internet kerak, SYSTEM sessiyasida ishonchsiz, versiya hub nazoratida emas.
- C — ixtiyoriy EXE + argumentlar. Hub admini = har kompyuterda ixtiyoriy kod. Rad etildi.

## 3. Katalog

- Paket: `name`, `version`, `fileName`, `size`, `sha256`, `createdBy`, `createdAt`, `retiredAt`.
  Fayl hub'dagi `PACKAGES_DIR`da `sha256` nomi bilan (compose'da alohida volume).
- Yuklash: `POST /api/v1/software/packages?name=&version=&fileName=` (`application/octet-stream`, oqim bilan
  diskka, SHA-256 hisoblanadi). Chegara `SOFTWARE_MAX_BYTES` (default 2 GiB). Fayl boshi OLE compound
  (`D0 CF 11 E0 A1 B1 1A E1`) bo'lmasa rad. Faqat org admin (`software.publish`).
- Paket o'zgarmas. Yangi versiya — yangi paket. "Olib tashlash" (`retiredAt`) yangi amalda tanlanmaydi.
- Imzoni hub emas, **helper** tekshiradi (Authenticode, `WinVerifyTrust`): imzosiz paket qurilmada
  `unsigned` bilan rad etiladi. Katalogda `allowUnsigned` yo'q.
- Egasining 2026-12-08 qarori: faqat ruxsat berilgan noshirlar (`SOFTWARE_PUBLISHERS`, [ADR 0018](../../adr/0018-software-distribution.md)).

## 4. Amal va rollout

- Amal: `install` | `uninstall`, paket, ko'lam (`PowerScope`), `batchSize` (1–500, default 10),
  qurilmalar sonini tasdiqlash, `Idempotency-Key`. Huquq `software.deploy`: org admin, bino admini va
  `it_support` o'z binosida; o'qituvchi yo'q. Yangilash = yangi versiyani `install` (MSI major upgrade).
- Target holati: `queued → pending → done | failed | expired | cancelled`. Helper faqat `pending`ni oladi.
- Target'lar yaratilishda partiyalarga bo'linadi (helper holati yangi — ya'ni hozir yoqiq — kompyuterlar oldin).
  Birinchi partiya `pending`, qolgani `queued`.
- Partiya **tinchlandi**, agar har target yakuniy bo'lsa yoki helper uni 15 daqiqada olib ketmagan (oflayn)
  bo'lsa yoki olib ketib 60 daqiqada natija bermagan bo'lsa. Oflayn target `pending` qoladi (24 soatgacha
  yetkaziladi), lekin navbatni to'xtatmaydi.
- Tinchlangan partiyadan keyin amal `paused` bo'ladi, agar muvaffaqiyatsizlar muvaffaqiyatlilardan ko'p bo'lsa,
  yoki **birinchi** partiyada bitta ham muvaffaqiyat bo'lmasa. Admin "Davom etish" yoki "Bekor qilish" bosadi.
  Aks holda keyingi partiya ochiladi.
- Qurilma natijasi: bekor qilingan yoki muddati o'tgan target'ga kech kelsa ham yoziladi (amal bajarib bo'lingan).
- Natija: `done` | `failed` + `code` (`no_helper`, `unsigned`, `checksum_mismatch`, `download_failed`, `timeout`,
  `msi_<exit>`, `not_installed`) va `rebootRequired` (msiexec 3010).

## 5. Helper (Windows)

- Lock-state javobiga `softwareAction` ishorasi qo'shiladi (eski helper e'tiborsiz qoldiradi).
- `GET /api/v1/device/helper/software-action` → `{ action: { id, type, sha256, size } | null }`.
- `GET /api/v1/device/helper/packages/{sha256}` — faqat shu qurilmada pending amal bor paket.
- Yuklash `%ProgramData%\NetSchool\helper\packages` (faqat SYSTEM/Administrators) → SHA-256 → Authenticode →
  `msiexec /i|/x "<fayl>" /qn /norestart`. Fayl nomi hub'dan olinmaydi: `<sha256>.msi`.
- O'rnatish alohida worker'da (dars bloklashi va inventar kutmaydi); yuklash ham hub mijozining navbatini
  ushlab turmaydi. Bir vaqtda bitta amal; `msiexec` 30 daqiqa; tugagach fayl o'chiriladi.
- Exit 0 → done; 3010 → done + rebootRequired; 1605 (uninstall, o'rnatilmagan) → done `not_installed`;
  boshqasi → failed `msi_<exit>`.
- Natija jurnalga yozilgach amal qayta bajarilmaydi, yuborilmasa qayta yuboriladi. O'rnatish o'rtasida
  uzilsa (o'chirish, qulash) amal qayta bajariladi — MSI uchun bu xavfsiz.
- Yuklash xatosi 5 marta qayta uriniladi, keyin `download_failed`.

## 6. Panel

`Dasturlar` sahifasi: katalog (yuklash, olib tashlash), yangi amal (paket, ko'lam, partiya hajmi, tasdiq),
amallar ro'yxati va har kompyuter natijasi, `paused` amalda Davom etish / Bekor qilish.

## 7. Qabul

API unit (ruxsat, checksum, rollout bosqichlari, pauza, muddat, qurilma faqat o'z paketini oladi), helper Go
testlari (argumentlar, exit kodlari, checksum/imzo rad), web unit, e2e. **Haqiqiy Windows kompyuterida
qo'lda sinov egasida** — u o'tmaguncha P2g "tayyor" deb belgilanmaydi.
