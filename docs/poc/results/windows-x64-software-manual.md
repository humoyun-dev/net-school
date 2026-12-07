# Windows x64 — markaziy dastur o'rnatish qo'lda sinovi (P2g, runbook)

**Natija: hali o'tkazilmagan.** To'ldirilmaguncha P2g "tayyor" deb hisoblanmaydi.

Sana: — · Kompyuter: — · Windows nashri: — · Hub commit: —

## Tayyorgarlik

1. Hub yangilangan (`docker compose up -d --build`), kompyuterda NetSchool Helper **qayta o'rnatilgan** (yangi `netschool-helper.exe`).
2. Imzolangan MSI (masalan 7-Zip'ning rasmiy MSI'i imzosiz — Google Chrome Enterprise yoki PowerShell MSI'sidan foydalaning; imzoni fayl xossalarida "Digital Signatures" bandidan tekshiring) va imzosiz MSI.

## Natijalar (`pending` | `ha` | `yo'q`)

| # | Tekshiruv | Kutilgan | Holat |
|---|---|---|---|
| 1 | Imzolangan MSI'ni bitta kompyuterga o'rnatish | panelda "Bajarildi", dastur Start menyusida | pending |
| 2 | Standart (o'quvchi) hisob ochiq turganda | hech qanday oyna yoki UAC so'rovi chiqmaydi | pending |
| 3 | O'sha dasturni "O'chirish" | dastur yo'qoladi, "Bajarildi" | pending |
| 4 | O'rnatilmagan dasturni "O'chirish" | "O'rnatilmagan edi" | pending |
| 5 | Imzosiz MSI | "Imzo yo'q yoki ishonchsiz", hech narsa o'rnatilmaydi | pending |
| 6 | Katta paket (≥500 MB) yuklanayotganda darsda ekranni bloklash | bloklash odatdagidek tez ishlaydi | pending |
| 7 | O'rnatish paytida kompyuterni o'chirib yoqish | amal qayta bajariladi, natija keladi | pending |
| 8 | `%ProgramData%\NetSchool\helper\packages` | o'quvchi hisobidan ochilmaydi; amaldan keyin bo'sh | pending |
| 9 | Oflayn kompyuter bilan xonaga tarqatish | qolganlar o'rnatadi, oflayn "Kutilmoqda" | pending |
