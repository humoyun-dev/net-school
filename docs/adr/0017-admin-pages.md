# ADR 0017: IT admin sahifalari

Sana: 2026-12-08 · Holat: qabul qilingan · Kontekst: P1f2 · Dizayn: [p1f2-admin-pages](../superpowers/specs/2026-11-24-p1f2-admin-pages-design.md) · Reja: [p1f2-admin-pages](../superpowers/plans/2026-12-08-p1f2-admin-pages.md)

## Maqsad

Yangi hub'ni (faqat `bootstrap` qilingan) IT admin brauzerdan, API yoki CLI'ga tegmasdan ishga tushira olsin.

## Qaror

- Sahifalar mavjud `apps/web` ichida (`src/admin`): Binolar va xonalar, Foydalanuvchilar, Kompyuterlar (va tokenlar), Audit.
- Ruxsatlar faqat `authorize` qoidalari; panel yashirishi chegara emas. Yagona yangi action — `site.update` (faqat org admin).

| Sahifa | Org admin | Bino admini | `it_support` | `teacher` |
|---|---|---|---|---|
| Binolar va xonalar | hammasi | o'z binosi: xona, o'qituvchi | yo'q | yo'q |
| Foydalanuvchilar | hammasi | o'z binosi; admin rolini bera olmaydi | yo'q | yo'q |
| Kompyuterlar | hammasi | o'z binosi | ro'yxat va tokenlar | yo'q |
| Audit | tashkilot yoki bino | o'z binosi | yo'q | yo'q |

- **Ko'p token:** `POST /enrollments/batch` — 1–60 ta bir martalik token, bitta tranzaksiya, bitta audit yozuvi, default muddat 24 soat. Ko'p martalik xona tokeni rad etildi (ADR 0005 xavfsizlik modeli o'zgarardi).
- **Parol tiklash:** `POST /users/{id}/password-reset`. Faqat foydalanuvchining hamma rolini olib tashlay oladigan aktor; o'ziga qo'llanmaydi. CLI'dan farqi: o'chirilgan hisobni **yoqmaydi**.
- **Yangi hisob paroli** panelda yaratiladi (16 belgi) va bir marta ko'rsatiladi.
- Token va bir martalik parol: faqat javob tanasida (`Cache-Control: no-store`) va dialog ochiqligida xotirada.
- **`409` sabablari:** `conflict` kodi o'zgarmaydi, ixtiyoriy `error.reason` qo'shildi (`CONFLICT_REASONS`), panel tarjima qiladi.
- **Foydalanuvchi auditida bino:** `user.*`, `role.*`, `auth.password_reset` har tegishli bino uchun alohida yozuv — bino admini o'z jurnalida ko'radi.

## Cheklovlar

- Bino va xona o'chirilmaydi (arxivlash alohida qaror).
- Foydalanuvchi yaratishda bitta rol tanlanadi; qolganlari "Rollar" dialogida qo'shiladi.
- Foydalanuvchi va audit ro'yxatlari server tomonida qidirilmaydi; foydalanuvchilar sahifalanmaydi.
- MeshAgent installer'i paneldan yuklanmaydi (`netschool-admin mesh-agent-installer`).
- Haqiqiy MeshAgent va Windows kompyuterida qo'lda sinov qilinmagan; e2e soxta MeshCentral bilan.
