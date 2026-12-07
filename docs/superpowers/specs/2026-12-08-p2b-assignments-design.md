# P2b — topshiriq fayllari: tarqatish va yig'ish — dizayn

Sana: 2026-12-08. Holat: egasi `/goal` bilan rejadagi ishlarni buyurdi; tanlovlar **mening qarorim**, tekshirilmagan.
Asos: spec §2 ("Topshiriq va ish yig'ish"), §8 (Assignments, StoragePort, kvota, checksum), yo'l xaritasi P2b.

## 1. Maqsad

O'qituvchi darsda fayl tarqatadi — u har kompyuterga tushadi. O'quvchi ishini Companion'dan topshiradi — o'qituvchi
panelda ko'radi va yuklab oladi. Dars tugab kompyuter qayta yuklansa ham fayllar joyida.

**Maqsad emas:** o'quvchi hisoblari va baholash; muddatli topshiriqlar; darsdan tashqari yuborish; papka yuborish;
antivirus tekshiruvi.

## 2. Qarorlar

- Muallif — **kompyuter** (darsdagi), o'quvchi emas: o'quvchi hisoblari tizimda yo'q.
- Fayllar hub diskida (`FILES_DIR`) yozuv id'si bilan; DB'da faqat metadata. `StoragePort` — lokal katalog.
- Chegaralar: bitta fayl 100 MiB (`FILES_MAX_BYTES`), tashkilot jami 20 GiB (`FILES_QUOTA_BYTES`), saqlash 30 kun
  (`FILES_RETENTION_DAYS`); eskirganini fon tsikli o'chiradi.
- Huquq: dars egasi yoki shu bino admini (`command.issue` bilan bir xil doira). Boshqa o'qituvchi ko'rmaydi.
- **Tarqatish:** `POST /lessons/{id}/files?name=` (oqim) → `file.deliver` buyrug'i (payload: fileId, name, size,
  sha256; TTL 10 daqiqa). Capability `classroom.files`. Companion fonda yuklab oladi (keyingi buyruqlar kutmaydi),
  SHA-256 tekshiradi va `Documents\NetSchool\`ga yozadi: nom tozalanadi, **hech qachon ustidan yozilmaydi**
  (`nom (2).ext`), fayl avtomatik ochilmaydi. O'quvchiga "Fayl keldi" xabari.
- **Topshirish:** Companion oynasida "Ishni topshirish" → fayl tanlash → imzolangan `POST /device/files`
  `{name, size, sha256}` → `PUT /device/files/{id}/content` (ikkilik). Hub tanani e'lon qilingan o'lcham va
  SHA-256 bilan solishtiradi; mos kelmasa hech narsa qolmaydi. Faqat faol darsda.
- **Qurilma yuklashidagi imzo:** `PUT .../content` imzosi bo'sh tana ustida (yo'lda yozuv id'si bor), tana esa
  imzolangan e'londagi SHA-256 bilan bog'lanadi. Alohida guard; boshqa qurilma marshrutlari o'zgarmaydi.
- Panel: dars sahifasida "Fayllar" — tarqatish, topshirilganlar ro'yxati (kompyuter, nom, hajm, vaqt) va yuklab
  olish. Dars tugagach ham oxirgi darsning fayllari ko'rinadi.

## 3. Xavfsizlik

- Fayl nomi hech qachon hub yoki kompyuterda yo'lga aylanmaydi: hub id bilan saqlaydi; Companion nomni tozalaydi
  (ajratgichlar, `..`, Windows zaxira nomlari, oxirgi nuqta/bo'shliq, boshqaruv belgilari, 150 belgidan uzuni).
- Panel yuklab olishi doim `Content-Disposition: attachment` va `application/octet-stream` — brauzerda ochilmaydi.
- Audit: kim, qaysi dars, fayl nomi va hajmi; mazmuni yo'q.

## 4. Qabul

API (ruxsat, chegara, kvota, mos kelmagan tana, boshqa qurilma), Companion (nom tozalash, ustidan yozmaslik,
checksum), web unit. Haqiqiy kompyuterda qo'lda sinov egasida.
