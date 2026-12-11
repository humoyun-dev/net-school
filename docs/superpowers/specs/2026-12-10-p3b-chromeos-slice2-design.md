# P3b — ChromeOS kengaytmasi, 2-bo'lak: miniatura, web siyosati, o'qituvchi xabari

Sana: 2026-12-10 · Holat: egasi savollarsiz davom etishni so'ragan (`/goal`), qarorlar builder'niki · Bog'liq: [1-bo'lak spec](2026-12-10-p3b-chromeos-design.md), [ADR 0026](../../adr/0026-chromeos-extension.md), ADR 0015 (P2c brauzer siyosati)

## 1. Maqsad
1-bo'lakdan keyin Chromebook panelda ko'rinadi, bloklanadi va yordam so'raydi. Sinf setkasida esa uning ekrani yo'q, maktab web siyosati unga yetmaydi va o'qituvchi xabari ko'rinmaydi. **2-bo'lak** shu uchtasini brauzer doirasida qo'shadi.

## 2. Maqsadlar va anti-maqsadlar
Maqsadlar: darsda Chromebook plitkasida faol tab miniaturasi; maktab va dars web siyosati (bloklangan saytlar / ruxsat ro'yxati) Chromebook'da amal qiladi va receipt bilan halol xabar qilinadi; o'qituvchi xabari Chromebook'da bildirishnoma bo'lib chiqadi.

Anti-maqsadlar:
- Panel faol tab miniaturasini "butun ekran" deb ko'rsatadi (capability `degraded`, sabab `active_tab_only`).
- Miniatura dars yo'qligida yoki hub so'ramaganda yuboriladi; miniatura saqlanadi (CLAUDE.md: media DB'ga yozilmaydi — hub mavjud ingest yo'li bilan).
- Kengaytma bajara olmaydigan siyosat bandi (`browser.incognito`, `browser.devTools`) "qo'llandi" deb xabar qilinadi.
- Web siyosati qoidalari blok redirect qoidasi bilan to'qnashadi.

## 3. Yondashuv
Hammasi mavjud Companion qurilma yo'llari orqali (A): heartbeat'dagi miniatura direktivasi va `PUT/POST /api/v1/device/thumbnails`, `GET /api/v1/device/policy` + `PUT /api/v1/device/policy/receipt` (reporter `companion`), buyruq `message.show`. Muqobillar: helper yo'li (Chromebook'da helper yo'q), alohida ChromeOS endpoint'lari (takror) — rad.

## 4. Qarorlar
- **Miniatura:** heartbeat direktivasi (interval, `maxWidth`) bo'yicha; `chrome.tabs.captureVisibleTab` (sekundiga ≤2 chaqiruv cheklovi; interval Companion'ning `THUMBNAIL_CLIENT_MIN_INTERVAL_MS`dan kichik emas), `OffscreenCanvas` bilan `maxWidth`ga kichraytirib JPEG, `THUMBNAIL_MAX_BYTES` chegarasi; `chrome://` va boshqa capture qilib bo'lmaydigan sahifada kadr o'tkazib yuboriladi. Capability `classroom.thumbnails`: `degraded`, sabab `active_tab_only`.
- **Web siyosati:** `GET /api/v1/device/policy` (o'zgarishda va har heartbeat'dagi revision bo'yicha), `EffectiveWeb` → P2c `extensions/browser/src/rules.ts` `toDnrRules` (import, nusxa emas), DNR **dynamic** qoidalar alohida ID diapazonida (blok redirect — session qoida, to'qnashmaydi); bloklangan sahifa — kengaytma `blocked.html` (P2c naqshi, uz/ru/en). Receipt: web qoidalari `applied` faqat DNR yozilib qayta o'qilgandan keyin; `browser.incognito`/`browser.devTools` — `unsupported` (Google Admin siyosati bilan boshqariladi, runbook). OS qoidalari (`os.*`) — `unsupported`.
- **Xabar:** `message.show` buyrug'i → `chrome.notifications` (ruxsat `notifications`), popup'da oxirgi xabar; receipt `succeeded`. Payload `@netschool/contracts`dan.
- Manifest'ga faqat `notifications` qo'shiladi.

## 5. Tekshirish
Vitest (soxta `chrome.*`, soxta hub): direktiva bo'yicha miniatura yuboriladi/to'xtaydi, kichraytirish va bayt chegarasi; web siyosati DNR qoidalariga aylanadi, receipt halol, blok qoidasi bilan ID to'qnashuvi yo'q; `message.show` bildirishnoma chiqaradi. Playwright (1-bo'lak harness'i): darsda miniatura hub'ga yetadi, bloklangan saytga kirish `blocked.html`ga tushadi, o'qituvchi xabari receipt `succeeded`. Haqiqiy Chromebook — runbook qatorlari `pending`.

## 6. Builder'ga qoldirilganlar
Fayl nomlari, siyosat yangilash ritmi, DNR ID diapazoni, bildirishnoma ko'rinishi.
