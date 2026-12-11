# Saytlarni brauzer siyosati bilan bloklash va hamma kompyuterga bitta oboi

Sana: 2026-12-11 · Holat: egasi tasdiqladi ("ha, boshla") · Bog'liq: [ADR 0015](../../adr/0015-policy.md) (P2c), [ADR 0022](../../adr/0022-os-restrictions.md) (P2h)

## 1. Maqsad
1. **Saytlarni bloklash ishlamadi** (2026-12-11, test PC): P2c'da web qoidalarini faqat NetSchool brauzer kengaytmasi qo'llaydi, kengaytma do'konga chiqmagan (receipt `extension_missing`). Endi helper (SYSTEM) Chrome va Edge'ning o'z korporativ siyosatlarini — `URLBlocklist` / `URLAllowlist` — yozadi: do'kon ham, kengaytma ham kerak emas; brauzer siyosat registry'sini kuzatadi va soniyalar ichida qo'llaydi. Kengaytma (do'konga chiqqanda) qo'shimcha bo'lib qoladi.
2. **Hamma kompyuterga bitta oboi:** IT admin panelda rasm (JPG/PNG ≤ 10 MB) yuklaydi; saytdagi hamma Windows kompyuterda Companion uni o'quvchi sessiyasida oboi qilib qo'yadi. `os.lockWallpaper` yoqilgan bo'lsa aynan shu rasm qulflanadi (2026-12-11 qo'riqchisi qaytaradi); o'chiq bo'lsa rasm bir marta qo'yiladi.

## 2. Anti-maqsadlar
Bajarilmagan narsa `applied`; o'qituvchiga yangi huquq; hub URL'idan boshqa joydan rasm yuklash; media (rasm) DB/outbox/audit'ga (fayl — mavjud fayl ombori, audit'da faqat sha256).

## 3. Qarorlar
- **Samarali web qoidasi** domain `effectiveWeb(baseline, lesson)` bilan bir xil: `block` → `URLBlocklist`; `allowOnly` (dars "faqat ruxsat etilganlar") → `URLBlocklist` = `["*"]` + `URLAllowlist` = ro'yxat. Bazaviy blok doim ustun (Chrome'da blocklist'dagi aniq yozuv allowlist'dan ustun emas — shuning uchun allowlist'dan bazaviy bloklanganlar chiqariladi).
- **Pattern → Chrome filtri:** bizda `host` aniq xost, `*.host` xost va subdomenlar, ixtiyoriy `/yo'l` prefiksi. Chrome'da `host` xost+subdomenlar, `.host` aniq xost. Demak `host[/p]` → `.host[/p]`, `*.host[/p]` → `host[/p]`.
- **Egalik:** `URLBlocklist` va `URLAllowlist` kalitlari Chrome va Edge uchun to'liq helper'niki (boshqa qiymatlar o'chiriladi), `ExtensionInstallForcelist` kabi. Linux managed JSON va macOS plist'da ham shu ikki massiv.
- **Dars qatlami helper'ga:** `GET /device/helper/policy` dars qatlamini (Companion'nikidek: `lessonId`, `version`, `hash`, `document.web`, `leaseSeconds` = 120) qaytaradi; `lock-state` `lesson: {lessonId, version} | null` ishorasini beradi. Helper ishora o'zgarsa siyosatni oladi, bir xil bo'lsa lease'ni yangilaydi, `null` yoki lease tugasa (monoton soat, oflayn) dars qoidalarini olib tashlaydi.
- **Receipt:** `web.blocked` (bazaviy) va `web.lesson` (dars qatlami) endi helper'dan kutiladi — qiymatlar yozilib qaytib o'qilgach `applied`. Helper'siz qurilmada (ChromeOS) avvalgidek Companion/kengaytma. Companion web natijalarini yuborishda davom etsa ham helper'li qurilmada hisobga olinmaydi.
- **Oboi rasmi:** bazaviy hujjatda `os.wallpaperImage: { sha256, contentType: image/jpeg|image/png, size } | null` (ixtiyoriy). Birlashishda sayt qiymati tashkilotnikidan ustun. Yuklash: `POST /api/v1/policies/wallpaper-image` (`policy.manage`, xom tana, ≤ 10 MB, magic bilan JPG/PNG tekshiruvi), fayl `FILES_DIR/wallpapers/<sha256>.<ext>`; `FILES_DIR` yo'q — 409 `capability_unavailable`. Qurilma: `GET /api/v1/device/wallpaper/:sha256` (Companion imzosi) — faqat shu qurilmaning samarali bazaviy siyosatidagi sha256 uchun. Companion SHA-256 ni tekshiradi, o'z katalogiga saqlaydi, `SystemParametersInfoW` bilan qo'yadi; qulf yoqilgan bo'lsa qo'riqchi aynan shu faylni qaytaradi. Windows'dan boshqa OS'da rasm hozircha qo'yilmaydi (hujjatlanadi).
- **Panel:** "OS cheklovlari"da "Oboi rasmi": yuklash, kichik ko'rinish, olib tashlash (uz/ru/en). Saqlash — mavjud bazaviy siyosat oqimi (If-Match).

## 4. Tekshirish
Domain/API: kutilgan qoidalar, helper siyosati va ishora, yuklash va qurilma yuklab olishi (begona sha256 — 404). Helper: plan (pattern konversiyasi, allowOnly, bazaviy ustunlik), dars lease'i, receipt'lar, Unix JSON/plist. Companion: rasm yuklab olish va qo'riqchi bilan qulf. Haqiqiy PC: Chrome va Edge'da bazaviy blok, dars allowlist/blocklist, dars tugashi; oboi rasmi qo'yilishi va qulfi.
