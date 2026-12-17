# Dars ekran yozuvi — dizayn

Sana: 2026-12-17 · Holat: egasi tasdig'ini kutmoqda · Kontekst: monitoring (egasi so'rovi, 2026-12-16/17)

## Maqsad va nega

Admin dars paytida o'quvchi kompyuterida nima bo'lganini keyin tekshira olishi uchun ekran yozuvi. Kompyuter maktab mulki, monitoringga ruxsat bor (egasi qarori). Yozuvlar hubda (maktab serveri) saqlanadi; faqat admin ko'radi.

## Maqsadlar

- Dars davomida har bir kompyuter ekranini video qilib yozish; natija hubda fayl bo'lib saqlanadi.
- Saqlash joyi, muddati va disk kvotasi server sozlamasidan belgilanadi.
- Faqat admin panel orqali ko'radi; kim qaysi yozuvni ochgani auditga yoziladi.
- Tarmoq uzilsa yozuv yo'qolmaydi (kompyuterda kutib turadi); kelmagan bo'laklar panelda "uzilgan" ko'rinadi.
- 100 kompyuterli kichik serverga og'ir kelmasligi: server videoni qayta ishlamaydi, faqat tayyor faylni diskka yozadi.

## Maqsad emas (non-goals)

- Kamera/mikrofon yozuvi — **qat'iy yo'q** (egasi rad etdi, maxfiylik/huquqiy xavf).
- Jonli, past kechikishli tomosha — bu P2a (LiveKit) ishi; yozuv undan alohida.
- O'quvchiga ko'rinadigan "yozilmoqda" belgisi — egasi xohlamadi (pastda, cheklovlar).
- O'qituvchiga yozuvni ko'rsatish — faqat admin (v1).
- Linux/macOS — laboratoriyalar faqat Windows ([[labs-windows-only]]); yozuv ham faqat Windows.

## Cheklovlar

- Media baytlari **hech qachon** DB, outbox yoki auditga yozilmaydi (loyiha qoidasi). Faqat diskka fayl; DB'da metadata (dars, kompyuter, tartib, vaqt, hajm).
- TLS tekshiruvi almashtirilmaydi; yuklash Companion'ning hozirgi fail-closed kanali orqali.
- Teacher API'da ixtiyoriy shell yo'q.
- Standart holda o'chiq: `RECORDINGS_DIR` sozlanmaguncha yo'riqnoma ham, yuklash yo'li ham, panel ma'lumoti ham yo'q (xuddi `FILES_DIR`/`PACKAGES_DIR` kabi).

## Yondashuvlar (ko'rib chiqilgan)

1. **Hozirgi miniatura oqimini diskka saqlash.** Eng oson, lekin slayd-shou; sifatni oshirsa disk tez to'ladi.
2. **LiveKit Egress (serverda yozish).** Yaxshi sifat + jonli ko'rish, lekin Egress+Redis qo'shiladi, server protsessorini yeydi, tarmoq uzilsa bo'shliq qoladi, jarayon o'lsa 0-baytli fayl.
3. **Kompyuterda yozib, bo'laklab hubga yuborish** ← **tanlangan**. Haqiqiy video, yangi server qismi yo'q, tarmoq uzilsa yo'qolmaydi, kichik serverga eng yengil.
4. **MeshCentral o'z yozuvi.** Faqat masofadan boshqarish paytini yozadi, butun darsni emas; bonus sifatida alohida yoqsa bo'ladi (bu dizayn doirasida emas).

Egasi 3-ni tanladi (kichik server, tarmoq uzilishi, serverga qism qo'shmaslik sabab).

## Yechim (3-yondashuv)

### Oqim

```
O'quvchi PC (Companion)                 Hub (API)                      Admin panel
  dars faol + yo'riqnoma kelgan
  ekranni yozadi, 60s bo'laklar
   [seq=1] --declare--> yozuv qatori (pending)
           --PUT bytes--> RECORDINGS_DIR/<id>, status=ready
           <--204-- ack
  bo'lakni o'chiradi                                                   Yozuvlar sahifasi:
   [seq=2] ...                                                          dars/kompyuter tanlab
                                                                        bo'laklarni ketma-ket ko'radi
```

### Hub yo'riqnomasi (heartbeat)

- `heartbeatLessonSchema`ga `recording` maydoni qo'shiladi (miniatura `thumbnails` kabi): faqat faol darsda va funksiya yoqilgan bo'lsa, aks holda `null`.
- Maydonlar: `segmentSeconds` (60), `fps` (2), `maxWidth` (1280), `bitrateKbps` (250). Serverdan keladi (mijoz qotirmaydi).
- Funksiya yoqilgani: `RECORDINGS_DIR` sozlangan bo'lsa. v1'da hub bo'yicha yagona; xona bo'yicha tanlov — keyingi ish.
- Eski Companion maydonni e'tiborsiz qoldiradi (yo'riqnoma `optional`).

### Companion (faqat Windows, `app.isPackaged`)

- `src/core/recording.ts` (platformadan mustaqil, unit test): bo'lak hayotiy sikli, yuklash navbati, backoff, lokal bufer chegarasi. Shartnoma: `RecordingSink` (bo'lakni boshla/tugat/bayt oladi) va `RecordingUploader`.
- `src/main` (Electron): ekranni olish `present.ts`dagi `getUserMedia({chromeMediaSource:'desktop'})` bilan, ustiga `MediaRecorder` (VP8/WebM) 60s `timeslice`siz, har bo'lak uchun yangi recorder. Kadr tezligi `maxFrameRate: fps`, bitrate `videoBitsPerSecond`.
- Lokal bufer (yangilandi: [disk bufer dizayni](2026-12-17-recording-disk-buffer-design.md)): bo'laklar PC'dagi doimiy spool papkasiga yoziladi, yuborilgach o'chadi; dars tugashi/logoff/qayta ishga tushish ularni yo'qotmaydi. Chegara 1 GiB: oshsa eng eski o'chadi (tarmoq uzoq uzilsa PC to'lmasin).
- Yozuv faqat yo'riqnoma bor + dars faol + ekran capture ruxsati bor bo'lsa. Overlay/bloklash yozuvni to'xtatmaydi.
- Holat (`status.recording`): `off | on | uploading | buffering | unsupported`.

### API — qurilmadan yuklash

Dars fayllari (`lesson-files`) naqshini qayta ishlatadi (`receiveFile`, declare→PUT, `DeviceUploadGuard`):

- `POST /api/v1/device/recordings` — e'lon: `{ seq, startedAt, durationMs, size, sha256 }`; dars faol kompyuterdan. Javob `{ id }`. Dars yo'q bo'lsa `scope_denied`.
- `PUT /api/v1/device/recordings/:id/content` — ikkilik (imzo bo'sh tana ustida, `DeviceUploadGuard`); `Content-Length` = e'lon `size`; `receiveFile` sha256/size tekshiradi, `RECORDINGS_DIR/<id>`ga `rename`.
- Kvota/muddat: yuklashda bitta bo'lak `RECORDINGS_MAX_SEGMENT_BYTES`dan oshmaydi; umumiy kvota sweep'da ushlab turiladi (pastda). Audit **yozilmaydi** (heartbeat-shovqin, media qoidasi).

DB jadvali `lesson_recordings`:

```
id, organization_id, site_id, lesson_id, device_id,
seq (int), started_at (tz), duration_ms (int),
size (int), sha256 (text), status ('pending'|'ready'), created_at (tz)
```
Indekslar: `(lesson_id, seq)`, `(organization_id)`, `(created_at)`. `TABLES` reset ro'yxatiga qo'shiladi.

### API — admin ko'rish

- `GET /api/v1/rooms/:roomId/recordings` — shu binodagi darslar ro'yxati, har darsda kompyuter bo'yicha bo'laklar (seq, vaqt, davomiylik, "uzilgan" oraliqlar). Huquq: maktab admini (remote-sessions admin bilan bir xil doira, `{organizationId, siteId}`).
- `GET /api/v1/recordings/:id/content` — `attachment` + `application/octet-stream`; huquq o'sha; ochish auditga yoziladi (`recording.view`, media baytisiz: `{recordingId, lessonId, deviceId, seq}`).
- Eski/bo'lmagan: `RECORDINGS_DIR` yo'q bo'lsa yo'llar `404`/bo'sh.

### Web panel

- Yangi "Yozuvlar" bo'limi (admin, `canManageSite`). Xona → dars → kompyuter tanlanadi.
- Oddiy HTML5 `<video>` pleeri bo'laklarni ketma-ket qo'yadi (seq bo'yicha); kelmagan bo'laklar kulrang "uzilgan" ko'rinadi. i18n uz/ru/en.

### Saqlash: muddat va kvota

- `src/config`: `RECORDINGS_DIR` (null = o'chiq), `RECORDINGS_QUOTA_BYTES` (default 1 TiB), `RECORDINGS_RETENTION_DAYS` (default 14), `RECORDINGS_MAX_SEGMENT_BYTES` (default 32 MiB). `files`/`software` naqshi bilan tekshiriladi.
- `maintenance.worker`ga `recordings.purge(now)` qo'shiladi (`files.purge` yonida):
  1. `retentionDays`dan eski yozuvlarni o'chiradi (DB qatori + fayl);
  2. `pending`, baytlari kelmagan e'lonlarni TTL'dan keyin o'chiradi;
  3. kvota oshsa, eng eski `ready` yozuvlarni kvotadan pastga tushguncha o'chiradi.

## Egasi qaroridan kelib chiqqan ("ko'rinadigan belgi")

Arxitektura spec'i (`NETSCHOOL_ARCHITECTURE_v1.md`, ~354-qator) hozir "yoqilsa ko'rinadigan holat" deydi. Egasi o'quvchiga belgi ko'rsatishni xohlamadi; asos — bir martalik yozma qoida / kirish ogohlantirishi (korparativ monitoring). Spec'ning shu qatori shunga mos yangilanadi, ADR yoziladi. [[screen-recording-decisions]].

## Builder'ga qoldirilgan

- `MediaRecorder` codec tanlovi (VP8 vs VP9) va aniq `videoBitsPerSecond`/`maxFrameRate` moslashuvi (sifat/hajm o'lchangach).
- ~~Lokal bufer papkasi joyi va aniq chegara qiymati.~~ Hal qilindi: `userData/recordings-spool/`, 1 GiB.
- "Yozuvlar" sahifasining aniq joylashuvi (alohida sahifami yoki `devices`/`room` ichidami).

## Qoldiq risklar / tekshirilmaganlar

- Windows kompyuterda ekranni `MediaRecorder` bilan olish sinalmagan (sinfga ko'rsatish ham hali sinalmagan).
- Disk/CPU/tarmoq sonlari taxminiy, haqiqiy kompyuterda o'lchanmagan.
- Bo'laklar o'quvchi hisobidan yoziladi: o'quvchi yuborilmagan bo'lakni o'chirsa, o'sha daqiqa yo'qoladi (panelda "uzilgan"). Keyingi ish: helper (SYSTEM) papkasiga o'tkazish.
- ~~Yozuv dars tugashi/logoff/o'chirishda yo'qoladi; bufer RAM'da (~30 daqiqa); oxirgi bo'lak tashlanadi.~~ Hal qilindi: yozuv diskka spool qilinadi va keyin yuklanadi, oxirgi bo'lak ham yoziladi. Hub endi a'zo kompyuterdan tugagan dars uchun ham yuklashni qabul qiladi.
- Qoldiq: PC'dagi 1 GiB spool chegarasidan oshadigan juda uzoq oflayn davrda eng eski footage baribir tashlanadi; haqiqiy Windows kompyuterda hali sinalmagan.
- Juda eski kompyuterlarda 2 fps yozuv CPU'ni qancha yuklashi o'lchanmagan.

## Migratsiya eslatmasi

Yangi migratsiya PR #43/#44/#45 migratsiyalaridan keyin keladi; merge tartibiga qarab raqam qayta yaratiladi.
