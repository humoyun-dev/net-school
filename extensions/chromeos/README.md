# NetSchool ChromeOS kengaytmasi (P3b)

Boshqariladigan Chromebook uchun MV3 kengaytma: Google Admin orqali majburan o'rnatiladi, hub'da qurilma sifatida
ro'yxatdan o'tadi ([spec](../../docs/superpowers/specs/2026-12-10-p3b-chromeos-design.md)). 1-bo'lak: ro'yxatdan
o'tish, imzolangan hub mijozi, heartbeat, halol capability hisoboti, yumshoq dars bloki va yordam so'rovi. 2-bo'lak:
faol tab miniaturasi, hub'dan web siyosati (DNR) va o'qituvchi xabarlari.

```bash
pnpm build:extension:chromeos                     # dist/ — unpacked, do'konga yuklash uchun
pnpm vitest run --project unit extensions/chromeos
pnpm test:e2e:chromeos                            # test build + haqiqiy Chromium (yangi headless) + haqiqiy hub
```

## Sozlama (faqat Google Admin)

Kengaytma sozlamani faqat `chrome.storage.managed`dan o'qiydi (sxema: `managed_schema.json`); o'quvchi uni
o'zgartira olmaydi, boshqa manbaga qaytilmaydi. Google Admin → Apps & extensions → kengaytma → Policy for extensions:

```json
{ "hubOrigin": { "Value": "https://hub.maktab.uz" }, "enrollmentToken": { "Value": "nsk_..." } }
```

- `hubOrigin` — faqat `https://host[:port]` (yo'lsiz). Hub sertifikati Chrome ishonch omboridan tekshiriladi;
  maktab CA'si Google Admin → Devices → Certificates orqali tarqatiladi. TLS tekshiruvi o'chirilmaydi.
- `enrollmentToken` — panelda IT admin yaratgan ko'p martalik ChromeOS tokeni (site'ga bog'liq, muddatli).

## Kimlik va ro'yxatdan o'tish

- Ed25519 kalit WebCrypto'da yaratiladi; maxfiy kalit eksport qilinmaydigan `CryptoKey` sifatida IndexedDB'da.
- Claim `machineId` bilan: `chrome.enterprise.deviceAttributes.getDirectoryDeviceId()` (faqat boshqariladigan
  qurilmada majburan o'rnatilgan kengaytmaga beriladi). Bo'lmasa ro'yxatdan o'tilmaydi, sabab `no_machine_id`.
- Hostname: admin hostname siyosati, bo'lmasa asset id, seriya raqami, bo'lmasa `chromebook`.
- So'rov imzosi ADR 0005 (`x-ns-device-id`, `x-ns-timestamp`, `x-ns-signature`); timestamp `chrome.storage.local`da
  saqlanadi va service worker qayta tug'ilsa ham qat'iy o'sadi.
- Claim o'tkinchi radda (`conflict`, `device_active`, `rate_limited`) qisqa kutish bilan qayta urinadi. Boshqa har
  qanday rad (`not_configured` va `no_machine_id`dan tashqari) keyingi claim'ni kechiktiradi: 30 s dan ikki baravar,
  10 daqiqagacha; `unauthenticated` (token muddati o'tgan yoki bekor qilingan) — 1 soatgacha. `device_retired`
  (qurilma panelda hisobdan chiqarilgan) — shu profil uchun yakuniy, boshqa claim yuborilmaydi.

## Test build

Faqat qabul testi uchun: sozlama va qurilma id'si bundle'ga yoziladi (managed storage va `chrome.enterprise` o'rniga),
natija `dist-test/`ga (yoki `NETSCHOOL_CHROMEOS_OUT`) chiqadi:

```bash
NETSCHOOL_TEST_BUILD='{"hubOrigin":"https://127.0.0.1:8443","enrollmentToken":"nsk_...","machineId":"test-1"}' \
  pnpm build:extension:chromeos
```

Oddiy build'da bu yo'l bundle'da yo'q.

## Presence, dars bloki, yordam

- Heartbeat har 10 s; SW o'lsa `netschool-loop` alarm'i (30 s) siklni qayta boshlaydi. Hisobot: `os: chromeos`,
  `classroom.overlay` yumshoq, `classroom.help` va `classroom.message` bor; `classroom.thumbnails` `degraded` (`active_tab_only`); masofaviy ekran, quvvat,
  dastur, OS cheklovlari va fayl `unsupported` (sababi bilan).
- Xabar: `message.show` (`{ text }`, 1..500) → `chrome.notifications` (`notifications` ruxsati, `icon.png`) va popup'da oxirgi xabar
  (`lastMessage`); noto'g'ri payload yoki Chrome rad etsa receipt `failed`/`error`, sikl davom etadi.
- Ruxsatlar: `host_permissions: ["<all_urls>"]` — `captureVisibleTab` aynan shuni talab qiladi (`activeTab` foydalanuvchi jestisiz berilmaydi, fon oqimi uchun yaroqsiz), `https://*/*` yetmaydi. Amaldagi doira http/https bilan birga ws/wss/ftp va (fayl kirishi yoqilgan bo'lsa) `file://`ni ham qamraydi.
- Miniatura: heartbeat direktivasi (`intervalMs`, `maxWidth`) bo'lsa `chrome.tabs.captureVisibleTab` → `OffscreenCanvas`
  bilan kichraytirilgan JPEG, imzolangan `POST /api/v1/device/thumbnails` (brauzer WS sarlavhalarini qo'ya olmaydi).
  Kadr ≤ 256 KiB, interval ≥ 500 ms; `chrome://` kabi sahifa o'tkazib yuboriladi; direktiva yo'qolsa darhol to'xtaydi.
- Web siyosati: heartbeat'dagi `policy` ishorasi (revision) o'zgarsa `GET /api/v1/device/policy`; effective web P2c
  `toDnrRules` bilan DNR **dynamic** qoidalarga (id diapazoni 100001..110000, ustuvorlik ≤ 3; blok redirect — session
  qoida, id 1000, ustuvorlik 100, to'qnashmaydi). Faqat o'z diapazonimiz almashtiriladi; SW qayta tug'ilsa qoidalar
  qoladi va bir xil revision uchun qayta yozilmaydi. Receipt (`PUT /device/policy/receipt`): `web.*` faqat qoidalar
  yozilib qayta o'qilgandan keyin `applied`; DNR rad etsa `failed` (`dnr_rejected`), qoida joyida yo'q bo'lsa
  `not_applied`; `browser.*` va `os.*` — `unsupported` (`chromeos`, Google Admin boshqaradi). Dars qatlami lease'i
  (120 s) hub yo'qolsa tugaydi va qoidalar bazaviyga qaytadi. Bloklangan sahifa — `blocked.html` (uz/ru/en).
- Blok holati heartbeat'dan, o'qituvchi matni `overlay.lock` buyrug'idan (`/device/commands?wait=0`, receipt bilan).
  Blokda har oynada `lock.html` oldinda va DNR session qoidasi barcha `main_frame` navigatsiyani unga yo'naltiradi;
  o'quvchi tablari yopilmaydi, blok olinganda oldingi faol tab qaytadi. `lock.html` `web_accessible_resources`da:
  usiz sahifaning o'zi boshlagan navigatsiya (havola, `location`) blok sahifasi o'rniga Chrome xato sahifasiga tushadi
  (manzil satri va `tabs.create` ishlaydi). `use_dynamic_url` ishlatilmaydi — `runtime.getURL` dinamik id beradi,
  tab esa statik id bilan ochiladi, blok tabi tanilmay qoladi. Lease (`until`) `chrome.storage.local`da:
  hub yo'qolsa lease tugagach blok o'zi ochiladi, SW qayta tug'ilsa qayta qo'llanadi.
- Kalitni shu Chromebook'dagi boshqa profil almashtirsa (401), kengaytma o'z kaliti bilan qayta claim qiladi; kutish
  30 s dan ikki baravar, 10 daqiqagacha. Hub onlayn qurilmaning (oxirgi 30 s da heartbeat) kalitini almashtirmaydi
  (`409 device_active`): profil almashganda yangi profil eski profil to'xtagandan keyin kiradi.
- Popup "Yordam so'rash" — so'rovni service worker imzolab yuboradi (popup imzolamaydi).

## Hujjatlar

- Qaror, qoldiq risklar: [ADR 0026](../../docs/adr/0026-chromeos-extension.md).
- Google Admin sozlash va qo'lda qabul (hamma qator `pending`): [runbook](../../docs/poc/results/chromeos-manual.md).
- Hal qilinmagan: panel `browser.*`/`os.*` receipt'ini helper reporter'idan kutadi, ChromeOS'da helper yo'q — plitkada `pending` ko'rinishi mumkin (ADR 0026, 2-bo'lak, 5-band).
