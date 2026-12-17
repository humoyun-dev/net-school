# Admin uchun doimiy jonli xona va masofaviy boshqaruv — dizayn

Sana: 2026-12-11. Egasi tasdiqlagan ("ha, boshla").

## Maqsad va sabab

Hozir xona sahifasida kompyuter ekrani rasmi va masofaviy ulanish faqat dars boshlanganda paydo bo'ladi (ADR 0008,
ADR 0009: miniatura va remote sessiya faol darsga bog'langan). Egasi: "default doim stream bo'lishi va control doim
ochiq bo'lishi kerak admin uchun". IT/maktab admini darssiz ham xonadagi kompyuterlarni ko'rishi va boshqarishi kerak
(sinov, nosozlik, nazorat).

## Maqsadlar

- `school_admin` (butun tashkilot yoki shu site) xona sahifasini ochganda dars bo'lmasa ham har bir online kompyuterning
  jonli miniaturasi ko'rinadi.
- Admin istalgan paytda xonadagi kompyuterga "Ko'rish" yoki "Boshqarish" sessiyasini ochadi (dars shart emas).
- Bir qurilmani bir vaqtda bitta odam boshqaradi (mavjud control lease).

## Maqsad emas

- Teacher huquqlari o'zgarmaydi: u faqat o'z darsida ko'radi/boshqaradi. it_support va student — remote'siz.
- ~~Xonaga biriktirilmagan qurilma uchun darssiz sessiya (Computers sahifasi) — keyinroq.~~ 2026-12-13 bajarildi: [devices-page-remote](2026-12-13-devices-page-remote-design.md).
- O'quvchidan rozilik so'rash — egasi rad etgan (2026-12-08).

## Anti-maqsadlar

- Hech kim qaramayotganda kompyuterlar rasm yubormaydi (30 PC × 1 kadr/s tarmoq va CPU yuki bo'lmasin).
- Kadr DB, outbox, audit yoki logga yozilmaydi (qat'iy qoida).
- Teacher dars oynasida darsdan tashqari olingan kadrni ko'rmaydi.

## Yondashuvlar

1. **Tanlangan: dars ixtiyoriy.** Miniatura va remote sessiya "faol dars YOKI admin" bilan ishlaydi: admin uchun xona
   oqimi (`/rooms/{id}/thumbnails/stream`) va qurilma bo'yicha sessiya (`POST /devices/{id}/remote-sessions`);
   `remote_sessions.lesson_id` nullable.
2. Yashirin "admin darsi" — rad etildi: dars ekran qulfi, dars web siyosati, yordam so'rovi va dars tugashida restart
   kabi yon ta'sirlarni yoqadi, o'qituvchi darsi bilan to'qnashadi.
3. Admin'ga MeshCentral UI'ni to'g'ridan-to'g'ri ochish — rad etildi: brauzer MeshCentral credential'ini ko'rmasligi
   kerak (ADR 0003), audit va lease chetlab o'tiladi.

## Dizayn

- **Ko'rish talabi (watch).** Admin xona oqimiga ulanganda shu xonadagi (retire qilinmagan) qurilmalar "kuzatilmoqda"
  deb belgilanadi (API xotirasida, jarayon ichida; ulanish soni bo'yicha). Heartbeat javobi: qurilma faol darsda bo'lsa
  mavjud `lesson.thumbnails`; darsda bo'lmasa va kuzatilsa — yangi yuqori darajadagi `thumbnails` yo'riqnomasi
  (`{ intervalMs, maxWidth }`, eski hub yubormaydi — optional). Oqim yopilgach heartbeat yo'riqnomani bermaydi va
  Companion to'xtaydi (≤ 10 s).
- **Qabul (ingest).** Qurilma WS/HTTP kadri: faol dars a'zosi YOKI kuzatilmoqda bo'lsa qabul qilinadi. Kadr qaysi
  darsda olinganini (`lessonId | null`) saqlaydi. 5 s qayta tekshiruvda holat o'zgarsa (dars boshlandi/tugadi, kuzatuv
  tugadi) soket `4409` bilan yopiladi, Companion qayta ulanadi.
- **Admin xona oqimi.** `GET /api/v1/rooms/{roomId}/thumbnails/stream` (WS): cookie sessiya, Origin = PUBLIC_ORIGIN,
  `remote.view` xona target'ida **ownerUserId'siz** (amalda faqat school_admin). A'zolar — xonadagi qurilmalar;
  davriy qayta tekshiruv (sessiya, ruxsat, a'zolar). Admin har qanday kadrni oladi (dars kadri ham). Teacher dars oqimi
  faqat o'sha dars kadrini oladi (o'zgarishsiz).
- **Darssiz sessiya.** `POST /api/v1/devices/{deviceId}/remote-sessions` (`Idempotency-Key`, `{ mode }`): qurilma shu
  tashkilotda, retire qilinmagan va xonaga biriktirilgan; ruxsat `remote.view|control` (`organizationId, siteId, roomId`,
  ownerUserId yo'q); qolgan darvozalar (MeshCentral bog'lanishi, capability, agent online, lease) dars yo'li bilan bir
  xil. Sessiya `lesson_id = null`; dars tugashi uni yopmaydi; renew/ticket/close/get mavjud endpointlar orqali
  (dars yo'q — owner yo'q, faqat admin). Qurilma retire/unbind — `device_left` (mavjud).
- **Panel.** Admin xona sahifasida: dars yo'q bo'lsa ham setka xira emas, xona oqimi jonli rasm beradi, har kartada
  "Ko'rish"/"Boshqarish". Admin uchun oqim va sessiya har doim xona/qurilma yo'li orqali (dars bor-yo'qligidan qat'i
  nazar). Teacher uchun hammasi avvalgidek.
- **Companion.** `hb.lesson?.thumbnails ?? hb.thumbnails ?? null`. Eski Companion yangi hub bilan: darssiz rasm
  yubormaydi (zarar yo'q).

## Cheklovlar

- Kuzatuv ro'yxati jarayon xotirasida (API bitta jarayon; miniatura do'koni ham shunday).
- `remote_sessions.room_id` NOT NULL qoladi: darssiz sessiya faqat xonadagi qurilmaga.
- Migratsiya drizzle-kit bilan; mavjud `(site_id, lesson_id)` FK NULL'da tekshirilmaydi (MATCH SIMPLE).

## Quruvchiga qoldirilgan

- Kuzatuv registri qaysi servisda yashashi (modul sikli bo'lmasin), WS kodlari matni, i18n kalit nomlari.
- Dars paytida admin setkasi xonadagi hamma qurilmani ko'rsatadi; darsdan tashqaridagi kartada tanlash va dars buyruqlari yo'q, faqat "Ko'rish"/"Boshqarish" (2026-12-12, ADR 0011). Teacher setkasi — faqat dars a'zolari.
