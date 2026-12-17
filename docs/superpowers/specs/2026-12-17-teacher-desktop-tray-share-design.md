# O'qituvchi desktop ilovasi — tray va ekran ulashish — dizayn

Sana: 2026-12-17 · Holat: egasi tasdig'ini kutmoqda · Kontekst: P1f3/P2a · Qobiq: [apps/desktop/README.md](../../../apps/desktop/README.md) · Ekran ulashish: [ADR 0020](../../adr/0020-teacher-screen-share.md)

## Maqsad va nega

O'qituvchilar brauzer emas, desktop ilovasidan foydalanadi. Ularga: (1) o'z ekranini sinfga ilovadan ulash, (2) ilovani fonda ushlab turadigan va tez ochadigan tizim tray kerak. Sinflarda proyektor/ikkinchi monitor bo'ladi, shuning uchun bir nechta ekran bo'lsa o'qituvchi qaysi birini berishini tanlaydi.

## Maqsadlar

- **Tray:** ilova belgisi + menyu (Ko'rsatish/Yashirish, hub manzili, Chiqish). Oyna yopilsa ilova trayga tushadi (ulashish uzilmaydi); belgini bosish oynani ochadi; ilova faqat tray "Chiqish"i (yoki OS) bilan yopiladi.
- **Ekran ulashish qobiqdan:** `setDisplayMediaRequestHandler` orqali paneldagi mavjud `getDisplayMedia` ishlaydi. Bitta ekran → avtomatik o'sha; bir nechta ekran → kichik tanlov oynasi (ekran nomi + jonli nimcha), o'qituvchi bittasini tanlaydi; bekor qilsa → ulashish bo'lmaydi. Faqat video (ovozsiz, hozirgidek). So'rovni faqat hub origin'idagi freym qila oladi.

## Maqsad emas

- Panelning ulashish kodiga (`show-control.tsx`) tegmaymiz — faqat `apps/desktop`.
- v1'da faqat butun ekran ulashiladi (alohida oyna emas).
- Ovoz ulanmaydi.
- Imzolangan o'rnatuvchi (sertifikat kerak, alohida) va kirishda avtomatik ishga tushish (o'qituvchi ilovasi, Companion emas) — yo'q.

## Cheklovlar

- Fail-closed TLS o'zgarmaydi; asosiy oyna hub origin'idan chiqmaydi.
- Tanlov oynasi: sandbox, contextIsolation, CSP qulflangan, preload faqat minimal IPC'ni ochadi (ekranlar ro'yxatini oladi, tanlangan id yoki bekorni qaytaradi).
- `setDisplayMediaRequestHandler` faqat hub origin'idagi so'rovga xizmat qiladi (so'ragan freym origin'i tekshiriladi).
- Hujjat/izoh Uzbek.

## Yondashuv (yagona mantiqiy yo'l)

Panel ekran ulashishni allaqachon `getDisplayMedia` bilan qiladi; Electron qobig'ida u faqat `setDisplayMediaRequestHandler` ulansagina ishlaydi. Shuning uchun:

- `apps/desktop/src/main.ts`: `Tray` (menyu, close→hide, belgini bosish→show, Chiqish) va `session.defaultSession.setDisplayMediaRequestHandler(...)` qo'shiladi.
- Ekran manbalari `desktopCapturer.getSources({ types: ['screen'] })` bilan olinadi. Tanlov mantig'i toza funksiyaga ajratiladi (unit-test): `chooseScreenSource(sources, pick)` — 0 ta → null (rad); 1 ta → o'sha; ≥2 ta → `pick(sources)` (tanlov oynasi) natijasi yoki null.
- Tanlov oynasi: `apps/desktop/src/picker.html` + renderer skripti + `picker-preload`. Main ekranlar ro'yxatini (id, nom, nimcha dataURL) yuboradi; o'qituvchi tanlaydi yoki bekor qiladi; main `setDisplayMediaRequestHandler` callback'ini o'sha manba bilan (yoki rad bilan) chaqiradi.
- `apps/desktop/scripts/build.mjs` picker preload (CJS) va renderer skriptini ham quradi, `picker.html`ni ko'chiradi (Companion build naqshi).
- Tray belgisi: v1'da `extensions/chromeos/icon.png` qayta ishlatiladi (`apps/desktop/assets/tray.png`ga ko'chiriladi); to'g'ri brend belgisi — keyingi polish.

Boshqa yo'llar rad etildi: panelni o'zgartirish (kerak emas — ulashish kodi bor); OS'ning tizim pickeri (`useSystemPicker`) — Windows'da ishonchsiz va ko'p-ekran tanlovini kafolatlamaydi, shuning uchun o'z oynamiz.

## Kelishilgan qarorlar

- **Egasi:** proyektor/ko'p ekran bo'ladi → ko'p ekranda tanlov oynasi, bitta ekranda avtomatik.
- **Mening qarorlarim:** oyna yopilganda trayga tushadi; tray menyusi Ko'rsatish/Yashirish, hub manzili, Chiqish; faqat butun ekran (oyna emas); tray belgisi v1'da chromeos icon'idan.

## Builder'ga qoldirilgan

- Pickerdagi nimcha o'lchami/yangilanishi (statik bir martalik rasm yetadi).
- Tray menyusida hub manzilini ko'rsatish ko'rinishi (nofaol yorliq yoki nusxalash).

## Risklar

- Haqiqiy Windows kompyuterda (proyektor + ikkinchi monitor, tray) sinalmagan.
- `desktopCapturer` nimchalari HiDPI/ko'p monitorda to'g'ri nomlanishi — runbook'da tekshiriladi.

## Qo'shimcha (2026-12-17): trayda "ulashilmoqda" holati va to'xtatish — egasi (a) variantni tanladi

**Muammo:** ilova trayga yashirilganda ulashish davom etadi, lekin to'xtatish tugmasi ko'rinmaydi — o'qituvchi ekranini sinf sezdirmasdan ko'rib turishi mumkin (maxfiylik).

**Egasi qarori (a):** ulashish paytida tray belgisi o'zgaradi va menyuda "Ulashishni to'xtatish" paydo bo'ladi.

**Yechim (mening qarorlarim):**
- **Ko'prik:** asosiy oynaga minimal preload (`main-preload`) — `contextBridge` bilan faqat `window.netschoolDesktop = { sharing(on: boolean), onStop(cb): unsubscribe }`. IPC kanallari: `desktop:sharing` (sahifa → main), `desktop:stop` (main → sahifa). Main faqat asosiy oyna `webContents`idan kelganini qabul qiladi, qiymat boolean bo'lishi shart. Brauzerda `window.netschoolDesktop` yo'q — no-op.
- **Panel (kichik, ixtiyoriy hook):** `show-control.tsx` holat `showing` bo'lganda `sharing(true)`, `idle` bo'lganda `sharing(false)` chaqiradi; `onStop` orqali o'zining to'xtatish funksiyasini (`running.current`) ro'yxatdan o'tkazadi. Bu asl "panelga tegmaymiz" qoidasidan chetlashish — aniq holat va haqiqiy to'xtatish uchun shart.
- **To'xtatish trayning o'zidan:** "Ulashishni to'xtatish" → `desktop:stop` → panel o'z `stop()`ini bajaradi (trek, LiveKit, hub DELETE — hammasi to'g'ri yopiladi).
- **Belgi:** ulashish paytida alohida "ulashilmoqda" belgisi (qizil nuqtali, base64 PNG), tooltip "NetSchool — ekran ulashilmoqda".
- **Bildirishnoma:** ulashish paytida oyna trayga yashirilsa, bir marta OS bildirishnomasi: "Ekran hali ham sinfga ulashilmoqda. To'xtatish uchun tray belgisini bosing." (belgi Windows overflow'ida yashirin qolishi mumkin).
- **Holatni tiklash:** asosiy sahifa qayta yuklansa/navigatsiya qilsa yoki renderer o'lsa `sharing=false` (sahifa `pagehide` bilan ulashishni o'zi to'xtatadi).
- **Tray yaratilmasa (fallback):** oyna yopilganda yashirilmaydi, ilova yopiladi (aks holda qaytarib bo'lmas edi).
