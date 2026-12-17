# Dars ekran yozuvi — diskka yozadigan bufer (qo'shimcha)

Sana: 2026-12-17 · Holat: egasi tasdig'ini kutmoqda · Kontekst: ekran yozuvi ([asosiy dizayn](2026-12-17-screen-recording-design.md), [ADR 0030](../../adr/0030-screen-recording.md)) · Egasi so'rovi: "o'sha qismni ham saqlaymiz, diskka yozadigan bufer qil" (2026-12-17)

## Muammo

v1'da bo'laklar kompyuter **xotirasida** (RAM, ~30 daqiqa) kutadi va `stop()` ularni tashlaydi. Shu sabab dars tugaganda, o'quvchi tizimdan chiqqanda yoki kompyuter o'chganda hali yuborilmagan bo'laklar yo'qoladi. Tarmoq darsning oxirida uzilsa, o'sha qism saqlanmaydi — bu "tarmoq uzilsa yozuv yo'qolmaydi" maqsadiga zid. Egasi o'sha qismni ham saqlashni so'radi.

## Maqsad

- Bo'laklar olinishi bilan **diskka** yoziladi (RAM'da emas).
- Yuborilmagan bo'laklar dars tugashi, tizimdan chiqish, Companion qayta ishga tushishi va o'chirishdan **omon qoladi** va keyin yuklanadi.
- Bufer kattaroq (disk bilan chegaralangan, taxminan soatlar), RAM bilan emas.

## Maqsad emas

- Capture hamon faqat faol darsda ishlaydi (yo'riqnoma faqat darsda keladi). O'zgarish faqat **saqlash va yuklash**da.
- Cheksiz saqlash: disk buferi chegarasidan oshsa (masalan juda uzoq oflayn), eng eski bo'laklar baribir tushadi.

## Yondashuv (yagona mantiqiy yo'l)

### Companion

- **Spool papka** (`app.getPath('userData')/recordings-spool/`): sink har bo'lakni shu papkaga fayl qilib yozadi. Fayl nomi declare uchun kerakli maydonlarni saqlaydi: `<lessonId>-<seq>-<startedAt>-<durationMs>.webm` (size va sha256 fayldan hisoblanadi). `lessonId` heartbeat'dan (`hb.lesson.id`) sink'ning `start()` opsiyasiga uzatiladi.
- **SpoolUploader** (Companion umri davomida yashaydi, darsdan mustaqil): spool papkani ro'yxatlaydi, eng eskisidan (startedAt/seq bo'yicha) birma-bir yuklaydi, ack'dan keyin faylni o'chiradi. Ishga tushganda mavjud fayllarni oladi (crash/logoff/o'chirishdan keyin tiklanish). Doimiy 4xx (masalan a'zo bo'lmagan dars; 401/408/409/429 dan tashqari — 409 `capability_unavailable` hub'da yozuv o'chirilganda keladi, bo'lak saqlanadi) — bo'lakni tashlaydi; faqat ENOENT bo'lsa o'qib bo'lmagan yozuv tashlanadi (EBUSY/EACCES/EIO — qayta uriniladi); vaqtinchalik (5xx/tarmoq) — backoff bilan qayta urinadi (F1 bilan bir xil).
- **Capture sessiyasi** (`ScreenRecorder`): faqat yozib olishni boshqaradi (start/stop, holat). `stop()` endi spool'ni **tozalamaydi** — faqat capture'ni to'xtatadi. Holat (`recording`) capture + drainer holatidan hisoblanadi.
- **Disk chegarasi:** spool ~1 GiB dan oshsa eng eski fayllar o'chadi (bu qarorim; disk arzon, ~9 soatlik oflayn; uzoqroq oflayn eng eskisini tashlaydi). RAM buferi olib tashlanadi.
- **Maxfiylik:** bo'laklar o'quvchining o'z kompyuterida, app papkasida, qisqa muddat (yuklanguncha) turadi va ack'dan keyin o'chadi. Hujjatda aytiladi.

### Hub (kichik, lekin xavfsizlikka taalluqli)

- `declareRecordingRequestSchema`ga `lessonId: uuid` qo'shiladi.
- `declare` bo'lakni `lessonId` uchun qabul qiladi, agar qurilmaning o'sha darsда `lesson_devices` a'zolik qatori bo'lsa (bo'shatilgan bo'lsa ham) va dars org/site qurilmaga mos bo'lsa — **dars holati (active/ended) muhim emas**. Faol-dars sharti yuklash uchun olib tashlanadi.
- **Xavfsizlik:** qurilma faqat **o'zi qatnashgan** darslarга yuklay oladi; ixtiyoriy darsга emas. Yangi yordamchi: `lessonMembershipOf(db, deviceId, lessonId)` (status/released filtri yo'q), dars org/site'ini qaytaradi yoki null.
- Capture hamon faqat faol darsda (yo'riqnoma orqali) — o'zgarmaydi.

### O'zgarmaydigan narsalar

- Idempotentlik `(lessonId, deviceId, seq)`; kvotada eng eskisini evict; `ready`-flip + rename bitta tranzaksiyada; media faqat diskda, DB/outbox/auditda emas; admin ko'rish `recording.view`.

## Oqibat

- Dars oxiri / logoff / o'chirish / qayta ishga tushishdagi bo'laklar endi saqlanadi va keyin yuklanadi.
- Qoldiq cheklov: disk buferi chegarasidan uzoqroq oflayn bo'lsa eng eski bo'laklar tushadi (haqiqiy sinfda kamdan-kam).

## Builder'ga qoldirilgan

- Spool fayl nomi formatining aniq kodlanishi (ajratuvchi, UUID ichidagi `-` bilan to'qnashmasin — masalan maydonlarni boshqa tartibda yoki `_` bilan ajratish).
- Startup tiklanishida buzuq/chala fayllarni (o'lcham 0, nom formati noto'g'ri) tashlash.

## Risklar

- Haqiqiy Windows kompyuterda sinalmagan (asosiy funksiya kabi).
- Spool foydalanuvchi profili ostida (`userData`): logoff'da profilni tozalaydigan (mandatory/temporary/roaming) lab PC'larda yuborilmagan yozuv yo'qoladi. Davomi: spool'ni kompyuter bo'yicha umumiy / SYSTEM egalik joyga (helper orqali) ko'chirish.
- A'zolik tekshiruvi: `lesson_devices` qatori o'chirilgan (dars o'chirilgan) bo'lsa yuklash rad etiladi — bu to'g'ri (dars yo'q bo'lsa yozuvning uyi yo'q).
