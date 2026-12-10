# NetSchool ChromeOS kengaytmasi (P3b)

Boshqariladigan Chromebook uchun MV3 kengaytma: Google Admin orqali majburan o'rnatiladi, hub'da qurilma sifatida
ro'yxatdan o'tadi ([spec](../../docs/superpowers/specs/2026-12-10-p3b-chromeos-design.md)). 1-bo'lak: ro'yxatdan
o'tish va imzolangan hub mijozi; heartbeat, yumshoq dars bloki va yordam so'rovi keyingi vazifada.

```bash
pnpm build:extension:chromeos                     # dist/ — unpacked, do'konga yuklash uchun
pnpm vitest run --project unit extensions/chromeos
```

## Sozlama (faqat Google Admin)

Kengaytma sozlamani faqat `chrome.storage.managed`dan o'qiydi (sxema: `managed_schema.json`); o'quvchi uni
o'zgartira olmaydi, boshqa manbaga qaytilmaydi. Google Admin → Apps & extensions → kengaytma → Policy for extensions:

```json
{ "hubOrigin": { "Value": "https://hub.maktab.uz" }, "enrollmentToken": { "Value": "nsc_..." } }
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
- Claim 409/429 da qisqa kutish bilan qayta urinadi; qolganini 30 s alarm davom ettiradi.

## Test build

Faqat qabul testi uchun: sozlama va qurilma id'si bundle'ga yoziladi (managed storage va `chrome.enterprise` o'rniga),
natija `dist-test/`ga (yoki `NETSCHOOL_CHROMEOS_OUT`) chiqadi:

```bash
NETSCHOOL_TEST_BUILD='{"hubOrigin":"https://127.0.0.1:8443","enrollmentToken":"nsc_...","machineId":"test-1"}' \
  pnpm build:extension:chromeos
```

Oddiy build'da bu yo'l bundle'da yo'q.
