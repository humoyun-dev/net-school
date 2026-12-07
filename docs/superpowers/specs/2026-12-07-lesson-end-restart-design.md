# Dars tugaganda kompyuterlarni qayta yuklash — dizayn

Holat: egasi ma'qulladi (2026-12-07, suhbatda); "mening qarorim" bandlari tekshirilishi kerak.

## Niyat

Keyingi o'quvchi ochiq dasturlarsiz kompyuterdan boshlasin. O'quvchining **saqlangan fayllari o'chirilmaydi**.

## Xulq

| Holat | Natija |
|---|---|
| O'qituvchi darsni tugatadi → **"Tugatish va qayta yuklash"** | Dars yopiladi, o'quvchilarga ogohlantirish chiqadi, 1 daqiqadan keyin qayta yuklash |
| O'qituvchi → **"Faqat tugatish"** | Hozirgidek; qayta yuklanmaydi |
| Dars **vaqti tugaydi** (o'qituvchi tugatmagan) | Dars yopiladi (hozirgidek), o'quvchilarga ogohlantirish, qayta yuklash **10 daqiqadan keyinga** rejalashtiriladi |
| Shu 10 daqiqada o'qituvchi **"Hozir qayta yuklash"** | 1 daqiqadan keyin qayta yuklash |
| Shu 10 daqiqada o'qituvchi **"Qayta yuklanmasin"** | Rejalashtirilgan amal bekor |
| 10 daqiqa ichida qaror yo'q | Avtomatik qayta yuklanadi (egasi talabi) |
| Shu 10 daqiqada xonada **yangi dars boshlanadi** | Rejalashtirilgan amal bekor (**mening qarorim**: dars paytida kompyuter o'z-o'zidan qayta yuklanmaydi) |

Qayta yuklash mavjud quvvat amali (ADR 0010): avval yumshoq, 60 s da o'chmasa majburan. Saqlanmagan ish yo'qoladi. Har qurilma natijasi panelda ko'rinadi.

Ogohlantirish matni (**mening qarorim**): "Dars tugadi. Ishingizni saqlang: kompyuter {n} daqiqadan keyin qayta yuklanadi."

## Yo'llar

1. **Mavjud quvvat amali (tanlandi).** Rejalashtirish, bekor qilish, majburiy bosqich va audit tayyor. Endpoint'da yangi kod kerak emas.
2. Sign out: tezroq, lekin Helper'da yangi amal kerak; egasi qayta yuklashni so'radi.
3. Dasturlarni bittalab yopish: ishonchsiz, fon jarayonlari qoladi.

## Huquq

Yangi amal `lesson.restart`: dars egasi (o'qituvchi) **faqat o'z darsidagi** kompyuterlar uchun, hamda shu ko'lam adminlari. Umumiy Power sahifasi (`power.manage`) o'zgarmaydi.

## Cheklovlar

- Qayta yuklash MeshAgent orqali: bog'lanmagan yoki oflayn kompyuter natijada shunday ko'rsatiladi, keyin avtomatik qayta urinilmaydi.
- Windows yoki brauzerning "oldingi oynalarni tiklash" sozlamasi va avtomatik ishga tushuvchi dasturlar bu dizaynga kirmaydi (laptop sinovida tekshiriladi).
- Fayl va hisob ma'lumotlarini tozalash yo'q.

## Quruvchiga qoldirilgan

Lesson ↔ quvvat amali bog'lanishining saqlanishi, endpoint shakli va ogohlantirishni yopilgan dars qurilmalariga yetkazish usuli.
