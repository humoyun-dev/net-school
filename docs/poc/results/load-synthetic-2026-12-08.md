# Sintetik yuk sinovi — 2026-12-08 (P2f, qisman)

**Bu real sinf sinovi emas.** Hub va "kompyuterlar" bitta mashinada (Apple M2 Pro, 12 yadro, 32 GB), PostgreSQL 17
Docker'da, tarmoq — loopback. Ekran olish, Windows, MeshCentral va maktab tarmog'i qatnashmagan. Capability matrix
o'zgarmaydi.

Takrorlash: `TEST_DATABASE_URL=postgres://... pnpm test:load` (`apps/api/load/`).

## Bitta dars (haqiqiy Companion yadrosi, 20 s, har soniyada bitta xabar buyrug'i, miniatura 20 KB)

| Kompyuter | Buyruq tasdig'i p95 | Miniatura p95 | Kadr/s | §11 maqsadi |
|---|---|---|---|---|
| 30 | 373 ms | 13 ms | 31 | ≤1 s / ≤2 s — bajarildi |
| 60 (stress) | 449 ms | 105 ms | 63 | bajarildi |

## Universitet miqyosi (3000 kompyuter yozuvi, qurilmalar ulanmagan)

| O'lchov | Natija |
|---|---|
| Dastur tarqatishni oldindan ko'rish / yaratish | 33 / 165 ms |
| 500 kompyuter natijasi bir vaqtda, p95 | 0.8–1.2 s (qayta o'lchovlarda) |
| Shu paytda boshqa kompyuterlarning lock-state so'rovi p95 | 0.4–1.1 s (o'lchovdan o'lchovga farq qiladi; test chegarasi 2 s) |
| Quvvat amali oldindan ko'rish / yaratish | 26 / 160 ms |

**Topilgan va tuzatilgan muammo:** har natija amal qatorini qulflab 3000 qatorni o'qirdi: natija p95 4637 ms,
lock-state p95 4819 ms (rollout paytida dars bloklashi sekinlashardi).

## O'lchanmagan

- LAN'da masofaviy boshqaruv input-to-display p95 ≤250 ms (haqiqiy MeshAgent kerak).
- Tarmoq uzilib qaytgandan keyin reconcile ≤30 s.
- Real sinfda bir dars davomida 30 kompyuter; Windows endpoint CPU/xotira.
- 3000 kompyuter bir vaqtda ulangan holat (heartbeat va long-poll yuki).
