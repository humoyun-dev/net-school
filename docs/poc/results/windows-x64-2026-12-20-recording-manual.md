# Windows x64 — dars ekran yozuvi, qo'lda qabul sinovi (runbook)

**Natija: qisman (2026-12-20).** Sinov Wi-Fi orqali hubga ulangan Windows x64 noutbukida boshlandi; laboratoriya kompyuterida hali o'tkazilmagan. Har qator to'ldiriladi ([ADR 0030](../../adr/0030-screen-recording.md)).

Sana: 2026-12-20 · Kompyuter: `DESKTOP-JGOCM2D` (sinov noutbuki, Wi-Fi) · Windows nashri (`winver`): — · Hub: main `7f31df3` (Mac, Docker) · Companion versiyasi: `c0572ca.1797746668` (`fix/recording-failure-reason`)

## Shartlar

- Hubda `RECORDINGS_DIR` o'rnatilgan (compose'da standart), Companion o'rnatilgan Windows ilovasi (zip yoki paneldan yangilangan), kompyuter xonada.
- Windows'ga o'quvchi kirgan (ekran ochiq). Hub bazasi: `select seq, size, status, created_at from lesson_recordings order by created_at desc;`.

## Natijalar

Holat ustuni: `pending` | `ha` | `yo'q` | `qisman`. Hozir hammasi `pending`.

| # | Band | Kutilgan natija | Holat | Izoh / dalil |
|---|---|---|---|---|
| 1 | Xonada dars boshlash | ~1–2 daqiqada `lesson_recordings`da shu kompyuterdan birinchi bo'lak (~60 s, `ready`); plitkada "Yozuv to'xtadi" yo'q | ha | Avval `capture_failed:gum_NotAllowedError` (Electron 45 `display-capture` ruxsati, ADR 0030 qo'shimchasi) va hubda `EACCES` (volume egasi) topildi va tuzatildi. Keyin "Yozuv sinovi 4": har daqiqada bitta bo'lak, ~185 KB, 1280×720 WebM/VP8, 60 s, kadrda ekran tasviri (qora emas, Electron bilan dekodlab tekshirildi) |
| 2 | Panel → **Yozuvlar** → dars → kompyuter → Ijro | video ochiladi, faqat ekran (ovoz yo'q), bo'laklar ketma-ket o'ynaydi | ha | Avval video ochilmadi: panel CSP'da `media-src` yo'q edi (`blob:` bloklandi). PR #52 (`c0f6519`) dan keyin egasi tasdiqladi: video ochildi, ekran ko'rinadi |
| 3 | Dars paytida o'quvchi Win+L bosadi, 2 daqiqa kutadi | ≤ 30–60 s ichida plitkada "Yozuv to'xtadi"; audit `device.capabilities_changed` | pending | |
| 4 | O'quvchi qayta kiradi | ≤ 30–60 s ichida yozuv o'sha darsda davom etadi (yangi bo'laklar keladi), belgi yo'qoladi; Yozuvlar sahifasida qulf davri "uzilish" bo'lib ko'rinadi | pending | |
| 5 | Dars paytida kompyuter tarmoq kabelini 2 daqiqaga chiqarish, keyin qaytarish | bo'laklar yo'qolmaydi: qaytgach hammasi yuklanadi (uzilish yo'q yoki faqat qayta ulanish soniyalari) | pending | Qisman: hub ~3 daqiqa yuklashni rad etganda (`EACCES`, 500) bo'laklar kompyuter diskida kutdi va tuzatilgach hammasi uzilishsiz yuklandi. Kabelni chiqarish hali sinalmagan |
| 6 | Dars paytida o'quvchi tizimdan chiqadi (logoff), keyin qayta kiradi | chiqishgacha yozilgan bo'laklar keyin yuklanadi (profil saqlanadigan kompyuterda) | pending | |
| 7 | Darsni tugatish | yangi bo'lak kelmaydi (oxirgi to'liq bo'lmagan bo'lak bir marta keladi); plitkada belgi yo'q | pending | |
| 8 | Proyektor/ikkinchi monitor ulash yoki ekran o'lchamini o'zgartirish dars paytida | yozuv to'xtasa ≤ 60 s ichida qayta tiklanadi | pending | |
| 9 | Kompyuterda `%APPDATA%\\netschool-companion\\recordings-archive` papkasini ochish (dars o'quvchisi hisobida) | hubga yuborilgan bo'laklar shu yerda, "Kino va TV" yoki brauzerda ochiladi, 1280×720 (yoki 720 balandlikdagi boshqa nisbat); 7 kundan eskilari yo'q | pending | |
