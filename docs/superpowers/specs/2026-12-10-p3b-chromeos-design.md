# P3b — ChromeOS boshqariladigan kengaytma (1-bo'lak)

Sana: 2026-12-10 · Holat: egasi savollarsiz davom etishni so'ragan (`/goal`: rejadagi hamma ish), qarorlar builder'niki · Bog'liq: [spec §5 platformalar jadvali va 3-bosqich](../../architecture/NETSCHOOL_ARCHITECTURE_v1.md), [yo'l xaritasi P3b](../plans/2026-10-27-netschool-roadmap.md), ADR 0005 (qurilma imzosi), ADR 0009 (enrollment), ADR 0015 (P2c brauzer siyosati)

## 1. Maqsad

Spec platformalar jadvali: ChromeOS — "browser participant, keyin managed extension; brauzer doirasidagi imkoniyatlar; Linux agentini Chromebook agenti deb hisoblamaymiz". Chromebook'da Electron Companion, MeshAgent va OS helper yo'q. **P3b:** Google Admin orqali majburan o'rnatiladigan MV3 kengaytma Chromebook'ni NetSchool qurilmasi qiladi: ro'yxatdan o'tadi, panelda onlayn ko'rinadi, o'z imkoniyatlarini halol xabar qiladi, dars blokini (yumshoq) bajaradi va o'quvchi yordam so'ray oladi.

**1-bo'lak (shu hujjat):** ro'yxatdan o'tish, imzolangan mijoz, presence, capability hisobot, yumshoq blok, yordam so'rash. **2-bo'lak:** faol tab miniaturasi, hub'dan web siyosati (DNR), o'qituvchi xabarlari.

## 2. Maqsadlar va anti-maqsadlar

Maqsadlar: Chromebook panelda xona setkasida boshqa kompyuterlar kabi ko'rinadi; o'qituvchi darsda "bloklash"ni bosganda Chromebook'da blok sahifasi chiqadi va boshqa saytlar ochilmaydi; panel ChromeOS'da nima ishlamasligini (masofaviy boshqaruv, quvvat, dastur, OS cheklovlari) aniq ko'rsatadi.

Anti-maqsadlar:
- Panel ChromeOS'dagi blokni "qattiq" deb ko'rsatadi (locked-fullscreen faqat allowlist'dagi kengaytmalarga; bizda yo'q).
- O'quvchi hub manzilini o'zgartira oladi (sozlama faqat `chrome.storage.managed`dan; test rejimi faqat build bayrog'i).
- TLS tekshiruvi o'chiriladi (Chrome'ning ishonch ombori; hub CA'si Google Admin orqali tarqatiladi).
- Bitta Chromebook bir nechta qurilma bo'lib ko'rinadi (profil yoki qayta o'rnatish).
- Windows Companion'ga regressiya (uning kodi o'zgarmaydi).

## 3. Yondashuvlar

| | Mohiyati | Afzallik / kamchilik |
|---|---|---|
| **A. Alohida `extensions/chromeos` (tanlandi)** | Kichik, MV3'ga mos sikl va imzolangan `fetch` mijozi; `@netschool/contracts` va P2c `rules.ts` qayta ishlatiladi | Windows Companion'ga tegmaydi, MV3 hayot sikliga mos / ba'zi mantiq qayta yoziladi |
| B. Companion `src/core`ni portlarga ajratib ulashish | Agent loop, buyruqlar, overlay umumiy | Kod kam takrorlanadi / sinalgan Windows Companion'ni o'zgartirish; Electron sikli MV3 service worker'ga mos emas (taymerlar o'ladi, `performance.now` qayta boshlanadi) |
| C. P2c brauzer kengaytmasiga "participant" rejimi | Bitta kengaytma | Bitta do'kon yozuvi / ikki xil rol, native messaging va hub yo'li aralashadi |

**Tanlov: A.**

## 4. Qaror qilingan "qanday"

### 4.1. Sozlama va ishonch
- `chrome.storage.managed` sxemasi: `hubOrigin` (https), `enrollmentToken`. Boshqa manba yo'q; test build'ida (`NETSCHOOL_TEST_BUILD`) sozlama bundle'ga yoziladi.
- TLS — Chrome ishonch ombori; hub CA'si Google Admin sertifikatlari orqali (runbook). Kengaytma hech qanday tekshiruvni o'chirmaydi.

### 4.2. Kimlik va ro'yxatdan o'tish
- WebCrypto Ed25519 (Chrome ≥ 137) kalit jufti; maxfiy kalit **eksport qilinmaydigan** `CryptoKey` sifatida IndexedDB'da. So'rov imzosi ADR 0005 bilan bir xil (`x-ns-device-id`, `x-ns-timestamp`, `x-ns-signature`, `deviceSigningInput`); monoton timestamp kengaytma xotirasida saqlanadi.
- Google Admin'dagi qiymat butun OU uchun bitta va `chrome://policy`da ko'rinadi, shuning uchun **ko'p martalik ChromeOS enrollment tokeni**: site'ga bog'langan, muddatli (ko'pi bilan 365 kun), bekor qilinadigan, faqat `platform: chromeos` claim uchun. Panelda IT admin yaratadi (faqat `device.enroll`), token bir marta ko'rsatiladi, DB'da hash.
- Claim `machineId` bilan — `chrome.enterprise.deviceAttributes.getDirectoryDeviceId()` (faqat boshqariladigan Chromebook'da majburan o'rnatilgan kengaytmaga beriladi). Shu site'da shu `machineId`li faol qurilma bo'lsa — yangi qurilma yaratilmaydi, uning kaliti yangisiga almashtiriladi (boshqa profil yoki qayta o'rnatish), audit `device.rekeyed`. `machineId` bo'lmasa claim rad etiladi (boshqarilmagan qurilma).
- Qoldiq risk (ADR'ga): token har o'quvchiga `chrome://policy`da ko'rinadi, `machineId` mijozdan keladi. Token egasi ixtiyoriy `maxDevices` chegarasigacha soxta qurilma qo'sha oladi, dars paytida setkaga miniatura va yordam so'rovi yubora oladi, `machineId`'si ma'lum va hozir onlayn bo'lmagan Chromebook'ni re-key qila oladi (onlayn qurilmani — `409 device_active` — yo'q; `os` `chromeos` bo'lmagan claim — `400`). Chora — `maxDevices`, audit, tokenni almashtirish; haqiqiy yechim — Chrome Verified Access (qurilma attestatsiyasi), keyingi bo'lak.

### 4.3. Presence va sikl
- Heartbeat har 10 s (Companion bilan bir xil, presence 30 s oynasi). Service worker tirik qolishi uchun har heartbeat bilan kengaytma API chaqiriladi; `chrome.alarms` (30 s) — SW o'lgan bo'lsa qayta tiklash. SW to'xtab qolgan qisqa oraliqda qurilma oflayn ko'rinishi mumkin (qoldiq risk).
- Capability hisobot: `os: 'chromeos'`; overlay `enforcement: 'soft'`; masofaviy ekran/boshqaruv, quvvat, dastur, OS cheklovlari, miniatura (1-bo'lakda) — `unsupported` yoki `not_tested` (contracts holatlari), sababi bilan.

### 4.4. Yumshoq blok
- Heartbeat javobidagi dars bloki holatiga amal qiladi (Companion bilan bir xil manba). Blokda: har oynada blok sahifasi (kengaytma sahifasi, o'qituvchi matni bilan) faollashtiriladi, DNR bilan barcha `main_frame` navigatsiya blok sahifasiga yo'naltiriladi; blok olinganda qaytariladi. Blok lease'i muddati xotirada saqlanadi (SW qayta ishga tushsa ham), hub yo'qolsa lease tugagach blok o'zi ochiladi (Companion qoidasi: server o'chsa overlay cheksiz qolmaydi).

### 4.5. Yordam so'rash
- Kengaytma popup'ida "Yordam so'rash" — mavjud qurilma yordam endpoint'i.

### 4.6. Hub
- Yangi: ko'p martalik ChromeOS tokenlari (yaratish, ro'yxat, bekor qilish), claim'da `machineId` va kalit almashtirish. Qolgani mavjud qurilma yo'llari (heartbeat, capabilities, help). Panel: enrollment sahifasida ChromeOS tokeni.

## 5. Tekshirish
- Kengaytma mantig'i — vitest, soxta `chrome.*` va soxta hub bilan.
- Hub — token, claim, `machineId` dedupe/rekey, RBAC testlari.
- Qabul: Playwright persistent Chromium kontekstida test build kengaytmasi `startTestApp`ga qarshi (`--ignore-certificate-errors-spki-list` bilan faqat test CA pin qilinadi, web-e2e naqshi): ro'yxatdan o'tadi, panelda onlayn, dars bloki sahifasi chiqadi va olinadi, yordam so'rovi panelda. `chrome.enterprise.*` va managed storage test build'da soxta — haqiqiy Chromebook'da tasdiqlanmagan; capability matrix'da ChromeOS `not_tested`.

## 6. Builder'ga qoldirilganlar
Fayl/endpoint nomlari, token jadvali tuzilishi (yangi jadval yoki `enrollments`ga ustunlar), popup va blok sahifasi ko'rinishi, ADR raqami (keyingi bo'sh: 0026).
