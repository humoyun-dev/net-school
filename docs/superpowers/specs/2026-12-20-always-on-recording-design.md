# Doimiy ekran yozuvi va kompyuterdagi nusxa D: diskda — dizayn

Sana: 2026-12-20 · Egasi so'rovi va dizayn tasdig'i (shu kun; keyin "savolsiz qil" — tekshiruvchining savollari bo'yicha qarorlar bajaruvchiniki, pastda) · Amalga oshirilgani: [ADR 0030 qo'shimchasi](../../adr/0030-screen-recording.md) · Oldingi: [ADR 0030](../../adr/0030-screen-recording.md), [disk bufer](2026-12-17-recording-disk-buffer-design.md)

## Maqsad va sabab

Egasi o'quvchilar kompyuterda **dars bo'lmagan paytda ham** nima qilganini keyin ko'rib chiqmoqchi. Hozir yozuv faqat faol darsda olinadi. Ikkinchi muammo: laboratoriya kompyuterlarida C: disk to'lgan, Companion esa spool (1 GiB) va 7 kunlik nusxani (2 GiB) o'quvchi profilida, ya'ni C: da saqlaydi.

## Maqsadlar

1. Hub'da yozuv yoqilgan bo'lsa (`RECORDINGS_DIR`), Companion foydalanuvchi Windows'ga kirgan butun vaqt davomida ekranni yozadi, dars bo'lmasa ham. Darsdagi bo'laklar avvalgidek darsga bog'lanadi; darssizlari faqat kompyuterga.
2. Kompyuterda D: (doimiy lokal disk, yozish mumkin) bo'lsa spool va 7 kunlik nusxa `D:\NetSchool\yozuvlar\<Windows foydalanuvchi nomi>\` ostida turadi; papkani faqat shu foydalanuvchi, Administrators va SYSTEM ko'radi. D: bo'lmasa — avvalgidek `userData` (C:).
3. Panel **Yozuvlar** sahifasida yangi ko'rinish: xona → kompyuter → sana → shu kunning barcha bo'laklari (darsdagi va darssiz) ketma-ket ijro.

## Maqsad emas

- Kompyuter yoqilib, hali hech kim kirmagan paytni (kirish ekrani) yozish: Companion foydalanuvchi sessiyasida ishlaydi, kirish ekrani (secure desktop) baribir olinmaydi. "Yoqilishi bilan" amalda "foydalanuvchi kirishi bilan".
- Doimiy yozuv uchun alohida yoqish/o'chirish sozlamasi (yozuv `RECORDINGS_DIR` bilan butunlay yoqiladi/o'chiriladi).
- Ovoz, kamera (ADR 0030 o'zgarmaydi).
- Spool joyini paneldan yoki hubdan sozlash.

## Anti-maqsad

- Boshqa o'quvchi bir kompyuterdagi boshqa foydalanuvchining videolarini ko'ra olmasin (D: ildizidagi standart ruxsatlar `Users`ga o'qishni beradi — shuning uchun papka ACL'i majburiy).
- Darsdagi mavjud yozuv, uning auditi va pleyeri buzilmasin; eski Companion yangi hub bilan ishlashda davom etsin.

## Cheklovlar va hisob

- Bitlik: 2 fps, ~250 kbps → bir kompyuter ~110 MB/soat, 8 soatda ~0,9 GB. 30 kompyuter ~27 GB/kun. Hub kvotasi (`RECORDINGS_QUOTA_BYTES`, init.sh 50 GiB) bilan ~2 kun; retention 7 kun bo'lsa kvota ~200 GB bo'lishi kerak. Kvota — deployment qiymati (hub diskiga qarab), kod o'zgarmaydi; README'da hisob yoziladi.
- Media qoidasi o'zgarmaydi: baytlar faqat diskda, DB/outbox/auditda yo'q.
- Har yozuvda `organization_id` va `site_id` (darssiz bo'lakda `site_id` qurilmadan).
- Yangilash tartibi: avval hub, keyin kompyuterlar (ADR 0030). Heartbeat javob sxemasi `z.object` (strict emas): eski Companion yangi yuqori darajadagi kalitni tashlab yuboradi.

## Yondashuvlar

**Doimiy yozuv:**
1. **(Tanlandi)** Heartbeat'da yuqori darajadagi `recording` yo'riqnomasi (mavjud darssiz `thumbnails` naqshi kabi) va `lesson_recordings.lesson_id` nullable. Yuklash, retention, kvota, audit va pleyer bitta jadval va yo'ldan foydalanadi.
2. Alohida `device_recordings` jadvali va endpoint'lari — rad: yuklash, retention, kvota va pleyer kodi ikki marta.
3. Har kompyuter uchun "doimiy dars" — rad: darsning qulf, o'qituvchi, xona ma'nolari buziladi.

**Kompyuterdagi joy:**
1. **(Tanlandi)** Companion (o'quvchi huquqida) D: da foydalanuvchi papkasini yaratib, merosni uzib faqat foydalanuvchi + Administrators + SYSTEM ga ruxsat beradi (`icacls`).
2. SYSTEM egaligidagi umumiy papka (helper orqali) — himoyaliroq, ko'proq ish; ADR 0030 da ham kechiktirilgan.
3. Hub/panel sozlaydigan yo'l — hozir kerak emas.

## Qaror qilingan qismlar (egasi tasdiqlagan dizayn)

**Hub.**
- `lesson_recordings.lesson_id` NULL bo'lishi mumkin. Darssiz bo'laklar uchun `(device_id, seq)` bo'yicha qisman unique indeks (`where lesson_id is null`); darsdagi `(lesson_id, device_id, seq)` qoladi. drizzle-kit qisman indeksni chiqara olmasa — alohida qo'lda yozilgan migratsiya (CLAUDE.md).
- Heartbeat: qurilma darsda emas va `config.recordings` yoqiq — javobda yuqori darajadagi `recording` (darsdagi bilan bir xil qiymatlar). Darsda yo'riqnoma `lesson.recording`da qoladi.
- `declare`: `lessonId` ixtiyoriy. Berilsa — mavjud a'zolik tekshiruvi. Berilmasa — qurilma faol (chiqarilmagan) va yozuv yoqiq; `site_id` qurilmadan; idempotentlik `(device_id, seq)` bo'yicha.
- Admin endpoint: shu qurilmaning `[from, to)` oralig'idagi `ready` bo'laklari (darsdagi va darssiz), `startedAt` bo'yicha. Sana chegarasini brauzer mahalliy vaqtda hisoblaydi. Ruxsat — mavjud `recording.view` (qurilma sayti doirasida); har bo'lak ko'rish auditlanadi (mavjud content endpoint).
- Retention va kvota worker'i darsga bog'liq bo'lmasligi tekshiriladi (bo'lsa — darssiz qatorlar ham qamraladi).

**Companion.**
- Heartbeat: `lesson.recording` bo'lsa — darsga bog'langan yozuv; aks holda yuqori darajadagi `recording` bo'lsa — `lessonId: null` bilan yozuv; ikkalasi ham bo'lmasa — to'xtatadi. Dars boshlanishi/tugashi yangi sessiya (avval `stop()`), mavjud qoida kabi.
- Spool fayl nomidagi lessonId o'rniga darssizda belgilangan so'z (masalan `none`); `declare`da `lessonId` yuborilmaydi.
- Joy: ishga tushishda D: doimiy lokal disk va yoziladigan bo'lsa `D:\NetSchool\yozuvlar\<foydalanuvchi>\{recordings-spool,recordings-archive,recordings-upload-tmp}`; papka yaratilganda ACL bir marta o'rnatiladi; xato bo'lsa `userData`ga qaytadi (log). Eski `userData` dagi spool va arxiv fayllari yangi joyga ko'chiriladi (ko'chirib bo'lmaganlari joyida yuklanaveradi yoki keyingi ishga tushishda qayta uriniladi — builder hal qiladi).
- D: dagi arxiv chegarasi: 7 kun, ko'pi bilan 8 GiB (7 × ~0,9 GB); C: da avvalgidek 2 GiB. Spool 1 GiB o'zgarmaydi.

**Panel.** Yozuvlar sahifasida "Darslar" (mavjud) va "Kompyuterlar" (yangi) tanlovi. Kompyuterlar: xona → kompyuterlar ro'yxati → sana (standart bugun) → bo'laklar ro'yxati va mavjud ketma-ket pleyer, uzilishlar mavjud `recordings.gap` bilan. uz/ru/en matnlar.

**Hujjatlar.** ADR 0030'ga qo'shimcha (doimiy yozuv, D: joyi, huquqiy asos: foydalanish qoidasi dars tashqarisidagi kuzatuvni ham qamrashi kerak); compose README'da kvota hisobi; runbook qatorlari (haqiqiy Windows'da `pending`).

## Bajaruvchi qarorlari (egasi savolsiz bajarishni so'radi)

- Hub'ga ulanmasdan ham oxirgi yo'riqnoma bilan yozuv boshlanadi (keshda); rad etilgan qurilmada kesh tozalanadi.
- D: papka nomi tasodifiy qo'shimchali, ruxsatlar har ishga tushishda qayta qo'yiladi (helper o'zgarmaydi); egasi tekshirilmaydi (qoldiq risk).
- Umumiy o'quvchi hisobida kompyuterdagi nusxani shu hisobga kirgan har kim ko'radi (avvalgi `%APPDATA%` qarori kabi).
- Arxiv chegarasi 2 GiB qoladi: o'lchangan oqim (~19 kbit/s) bilan 7 kunga yetadi; 8 GiB kerak emas.
- Sifat: 1080p qutisi, 600 kbit/s cheklov, `contentHint = 'detail'`, VP8 (o'lchov: xiralik kichraytirishdan, siqishdan emas).

## Builder'ga qoldirilgan

- D: ni "doimiy lokal disk" deb aniqlash usuli (masalan `GetDriveTypeW` koffi orqali yoki PowerShell), fallback tafsilotlari.
- `icacls` buyrug'ining aniq ko'rinishi (foydalanuvchi SID'i bilan), ACL xatosida nima qilish.
- Endpoint yo'li va javob sxemasi nomlari, panel komponentlarini qayta ishlatish darajasi.
- Migratsiya: nullable + qisman indeks qanday chiqarilishi.
