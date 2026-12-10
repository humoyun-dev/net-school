# ChromeOS — qo'lda qabul runbook'i (P3b, 1-bo'lak)

Holat: **hech narsa sinalmagan**. Boshqariladigan Chromebook va Chrome Web Store'dagi (unlisted) kengaytma kerak; ikkalasi ham egasida. Hamma qator `pending`. Natijalar bo'lganda shu fayl to'ldiriladi va [capability matrix](../capability-matrix.md) yangilanadi ([ADR 0026](../../adr/0026-chromeos-extension.md)).

## Tayyorlash (Google Admin)

1. **Kengaytmani do'konga chiqarish** (egasi): `pnpm build:extension:chromeos` natijasi (`extensions/chromeos/dist/`) Chrome Web Store'ga unlisted sifatida yuklanadi. Kengaytma ID'si shundan keyin ma'lum bo'ladi.
2. **Majburan o'rnatish:** Admin konsoli → Devices → Chrome → Apps & extensions → Users & browsers → kerakli OU → `+` → ID bo'yicha qo'shish → "Force install". Faqat o'quv Chromebook'lari OU'siga qo'llang.
3. **Hub tokeni:** panel → enrollment sahifasi → ChromeOS tokeni (muddati ko'pi bilan 365 kun, bir marta ko'rsatiladi). Token `chrome://policy`da o'quvchiga ko'rinadi, shuning uchun uni faqat shu OU uchun yarating.
4. **Managed policy** (Policy for extensions, JSON):

   ```json
   { "hubOrigin": { "Value": "https://hub.maktab.uz" }, "enrollmentToken": { "Value": "nsc_..." } }
   ```

   `hubOrigin` faqat `https://host[:port]`, yo'lsiz.
5. **Hub CA'si:** Devices → Networks → Certificates → hub CA'sini yuklang ("Use this certificate as an HTTPS certificate authority"). TLS tekshiruvi o'chirilmaydi.
6. **Inkognito:** Users & browsers → Incognito mode → "Disallow" (yumshoq blok inkognitoni qamramaydi).
7. **OU:** kengaytma, sertifikat va inkognito siyosati bir xil OU'ga tegishli ekanini tekshiring.

## Tekshiruvlar

| # | Tekshiruv | Kutilgan natija | Holat |
|---|---|---|---|
| 1 | Chromebook'ga kirish; `chrome://policy`da `hubOrigin`/`enrollmentToken` ko'rinadi | Kengaytma o'rnatilgan, siyosat yuklangan | pending |
| 2 | Kengaytma ro'yxatdan o'tadi (`chrome.enterprise.deviceAttributes` haqiqiy qurilmada `machineId` beradi) | Panelda yangi qurilma, `os: chromeos` | pending |
| 3 | Xona setkasida onlayn ko'rinadi | Presence ~30 s ichida yashil | pending |
| 4 | Dars boshlab "bloklash" | Har oynada blok sahifasi, o'qituvchi matni, boshqa saytlar ochilmaydi, havolalar ham blok sahifasiga | pending |
| 5 | Blokni olish | Oldingi tablar qaytadi | pending |
| 6 | Hub'ni o'chirib blok lease'i tugashini kutish | Lease tugagach blok o'zi ochiladi | pending |
| 7 | Popup → "Yordam so'rash" | Panelda yordam so'rovi | pending |
| 8 | Boshqa profil bilan kirish (profil almashtirish) | Qurilma ikkilanmaydi, kaliti almashadi, auditda `device.rekeyed` | pending |
| 9 | Tokenni panelda bekor qilish; keyin qurilmani qayta o'rnatish | Yangi claim rad etiladi, mavjud qurilmalar o'chmaydi | pending |
| 10 | Panelda capability'lar | `classroom.overlay` yumshoq; masofaviy ekran, quvvat, dastur `unsupported` | pending |
| 11 | Inkognito va `chrome://` sahifalari | Bloklanmaydi (ma'lum cheklov) — panel buni "yumshoq" deb ko'rsatadi | pending |

## Natija

Hali to'ldirilmagan. `passed` faqat haqiqiy Chromebook'da ko'rilgandan keyin yoziladi.
