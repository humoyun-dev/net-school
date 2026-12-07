# ADR 0018: markaziy dastur o'rnatish

Sana: 2026-12-08 · Holat: qabul qilingan (egasi tekshiruvini kutmoqda) · Kontekst: P2g, spec §7.1, ADR 0007 · Dizayn: [p2g-software](../superpowers/specs/2026-12-08-p2g-software-design.md)

## Qaror

- **Faqat MSI, hub katalogidan.** Paket hub diskida (`PACKAGES_DIR`) SHA-256 nomi bilan; yozuv o'zgarmas. Yuklash — org admin (`software.publish`).
- **Helper ixtiyoriy hech narsa bajarmaydi.** Hub'dan faqat amal turi, SHA-256 va o'lcham keladi. O'lcham, SHA-256 va Authenticode (`WinVerifyTrust`) o'tgandan keyin `msiexec /i|/x <o'z fayli> /qn /norestart`. Imzosiz paket o'rnatilmaydi.
- **Rollout.** Partiyalar; yoqiq kompyuterlar oldin. Oflayn kompyuter navbatni to'xtatmaydi (15 daqiqa). Muvaffaqiyatsizlar ko'p bo'lsa yoki birinchi partiyada muvaffaqiyat bo'lmasa — pauza. Olinmagan amal 24 soatda eskiradi.
- **Yetkazish.** Lock-state ishorasi + `GET /device/helper/software-action`; paketni faqat shu amali kutilayotgan qurilma oladi. Yuklash hub mijozining navbatini ushlab turmaydi, o'rnatish alohida worker'da — dars bloklashi kechikmaydi.

## Cheklovlar

- winget, EXE, MSI parametrlari/transform'lari, macOS va Linux yo'q.
- Sertifikat bekor qilinganligi tarmoqsiz tekshirilmaydi (`WTD_REVOKE_NONE`).
- O'rnatilgan dasturlar inventari yo'q: hub faqat o'z amallari natijasini biladi.
- Paket fayllari avtomatik o'chirilmaydi; zaxira rejasiga `packages` volume'i qo'shilsin.
- Katta paketni sekin tarmoqdan yuklash Node'ning so'rov vaqt chegarasiga (5 daqiqa) urilishi mumkin.
- **Haqiqiy Windows kompyuterida sinalmagan** ([runbook](../poc/results/windows-x64-software-manual.md)).
