# "Kompyuterlar" sahifasidan masofaviy ko'rish/boshqarish (admin) — dizayn

Sana: 2026-12-13. Kontekst: [admin-live-room dizayni](2026-12-11-admin-live-room-design.md) "Maqsad emas" bandidagi
"xonaga biriktirilmagan qurilma uchun darssiz sessiya (Computers sahifasi) — keyinroq". Egasi kod bo'yicha davom etishni
so'radi ("davom et kod bo'yicha", 2026-12-13); bu band ilgari taklif qilingan ro'yxatdagi 3-variant.

## Maqsad

`school_admin` (butun tashkilot yoki qurilma site'i) "Kompyuterlar" sahifasida istalgan (retire qilinmagan) kompyuterga
"Ko'rish"/"Boshqarish" ochadi, kompyuter xonaga biriktirilmagan bo'lsa ham.

## Maqsad emas

- `it_support`, teacher, student huquqlari o'zgarmaydi (remote yo'q / faqat o'z darsida).
- Xonasiz qurilma uchun jonli miniatura (faqat sessiya).

## Dizayn

- **API.** `POST /api/v1/devices/{id}/remote-sessions` xonasiz qurilmani ham qabul qiladi: ruxsat target'i
  `{ organizationId, siteId }` (ownerUserId'siz, amalda faqat school_admin), sessiya `room_id = null`. Tranzaksiyadagi
  qayta tekshiruv: qurilma retire emas va `roomId` o'qilgandagidek (null ham). Migratsiya: `remote_sessions.room_id`
  DROP NOT NULL; `(site_id, room_id)` FK NULL'da tekshirilmaydi (MATCH SIMPLE). Xona voqealari (`events.room_id` NOT
  NULL) va `notify.rooms` faqat `room_id` bor sessiyalar uchun yoziladi; audit, outbox `remote.revoke`, lease, renew
  (60 daqiqa chegara), gateway avvalgidek. Qurilma keyin xonaga biriktirilsa, mavjud "xona o'zgarishi → `device_left`"
  sessiyani yopadi.
- **Panel.** "Kompyuterlar" sahifasi `useRemoteViewer()`dan foydalanadi: maktab admini (tashkilot yoki shu site) har
  qatorda "Ko'rish"/"Boshqarish" (`renderActions(deviceId, null, hostname)`), bitta ochiq viewer paneli. `it_support`
  tugmalarni ko'rmaydi.

## Cheklovlar

- Xonasiz sessiya xona voqealar oqimida ko'rinmaydi (xona yo'q); audit jurnalida bor.
