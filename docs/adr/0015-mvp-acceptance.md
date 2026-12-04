# ADR 0015: MVP qabul e2e

Sana: 2026-12-04 · Holat: qabul qilingan · Kontekst: P1g · Reja: [p1g-mvp-acceptance](../superpowers/plans/2026-12-04-p1g-mvp-acceptance.md)

## Maqsad

Spec §15.1 va yo'l xaritasidagi "P1 qabul" mezonlarining har biri butun stek ustida isbotlansin yoki yiqilsin: `pnpm test:e2e`.

## Qaror

- `tests/e2e` — alohida vitest loyihasi va CI ishi. Stek: pin qilingan real MeshCentral, real API va session gateway (workerlar yoqiq), real `enroll` CLI, admin REST orqali MeshCentral bog'lash, Companion yadrosi (Electron'siz), boshqariladigan soat.
- `tests/contracts/harness` qayta ishlatiladi.
- Haqiqiy MeshAgent yo'q. "Agent online" holatini harness ko'rsatadi. Desktop relay'ning agent tomonini test o'zi bajaradi: sessiya principal'ining relay cookie'si bilan ulanadi (MeshCentral ikki tomon bir foydalanuvchiniki bo'lishini talab qiladi).

## Natija

| # | Mezon | Test | Holat |
|---|---|---|---|
| A1 | Markaziy IT admin universitet / bino / xonani o'chiradi, qayta yuklaydi, yoqadi; har qurilma natijasi ko'rinadi | `power.e2e.ts`: `org admin shuts down…`, `building and room scopes…`, `reboot succeeds only after…`, `wake on a device without network information…`, `the same Idempotency-Key sends once`, `a teacher and another building's IT support are denied` | o'tdi; **muvaffaqiyatli yoqish isbotlanmagan** |
| A2 | Boshqa xona / maktab qurilmasiga kirish rad | `access.e2e.ts`: 22 endpoint va miniatura WS oqimi × (boshqa xona o'qituvchisi; boshqa bino o'qituvchisi, admini va IT xodimi; boshqa tashkilot admini), o'z darsidan begona qurilma, qurbon xona o'zgarmagani | o'tdi |
| A3 | View-only'da klaviatura ishlamaydi | `remote.e2e.ts`: `view-only: no input command reaches the agent` va ijobiy nazorat | o'tdi |
| A4 | Bitta qurilmada ikki control lease yo'q | `remote.e2e.ts`: `two simultaneous control requests…`, `another teacher of the same room…` | o'tdi |
| A5 | End-lesson faol controlni muddatda (≤ 2 s) uzadi | `remote.e2e.ts`: `ending the lesson cuts the live relay…`, `a hub restart cuts the live relay` | o'tdi |
| A6 | Server o'chsa overlay cheksiz qolmaydi | `overlay.e2e.ts`: `with the hub down…`, `moving the wall clock back…` | o'tdi |
| A7 | Reboot / reconnectdan keyin eskirgan lock qaytmaydi | `overlay.e2e.ts`: reboot, offline unlock, offline lock+unlock (ikki xil javob tartibi), offline end-lesson, ijobiy nazorat | o'tdi (quyidagi tuzatishdan keyin) |

"Tish tekshiruvi": quyidagi himoyalar vaqtincha buzilganda tegishli testlar qizargan — ruxsat tekshiruvi (A2, quvvat rad etilishi), miniatura oqimining rad etishi, bino ko'lami, view-only filtri, overlay lease va boot tekshiruvi. Control lease poygasi, end-lesson va restart uzilishi, quvvat idempotency'si va har qurilma natijasi uchun bunday tekshiruv o'tkazilmagan.

## Topilgan va tuzatilgan xato

Qurilma qayta ulanganda hub eski `overlay.lock`ni va uni bekor qilgan `overlay.unlock`ni bitta paketda beradi. Buyruqlar javobi birinchi heartbeat'dan oldin kelsa, Companion lock'ni qo'llab, ikki receipt so'rovi davomida ekranni qulflab turardi. Endi paketda keyingi unlock bekor qilgan lock qo'llanmaydi (`apps/companion/src/core/commands.ts`, [ADR 0009](0009-companion.md)).

## Isbotlanmagan qismlar

- **A2 ro'yxatdan tashqari yo'llar:** foydalanuvchi, rol, bino, xona, enrollment va audit boshqaruvi API unit testlarida qoladi.
- **Haqiqiy MeshAgent:** ekran tasviri, kiritishni OS darajasida qabul qilish, haqiqiy o'chirish va qayta yuklash. Windows x64 bo'yicha dalillar [capability matrix](../poc/capability-matrix.md)da (P0c); boshqa OS'lar `not_tested`.
- **Wake-on-LAN:** e2e faqat MAC'siz qurilmada `wake_unsupported`ni ko'rsatadi. `power.wake` matrix'da `not_tested`, shuning uchun A1'ning "yoqa oladi" qismi ochiq.
- **Companion oynalari:** overlay Electron'da `pnpm test:e2e:companion`da tekshiriladi.
- **Windows kuchli bloklash (helper):** P2d1 qo'lda qabul sinovi hali o'tkazilmagan.
