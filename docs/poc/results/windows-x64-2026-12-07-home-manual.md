# Windows 11 Home x64 — qo'lda tekshiruv (2026-12-07)

Kompyuter: laptop, Windows 11 Home x64, build 26300. Paket: commit `e96da6d` + faqat hujjatda mahalliy o'zgarish.
Hub: sinov uchun Mac'dagi compose. Manba: PR #20 tavsifidagi qayd; natijalarni egasi sinov paytida tasdiqlagan.

## O'tdi

- ro'yxatdan o'tkazish va Helper xizmatini o'rnatish; kompyuter hub'da online
- miniaturalar va bloklashni ochish; MeshAgent bog'lash va masofaviy ko'rish (View)
- standart hisobda `os.lockWallpaper`: qo'llandi (Sozlamalar kulrang), qoida o'chirilgach oboi yana o'zgartirildi

## Sinalmagan yoki aniq natija yo'q

- admin hisobni standartga o'tkazish/qaytarish, `os.standardUser` hisoboti
- AppLocker spike (kompyuter tayyorlangan, siyosat qo'llanmagan)
- View rejimida klaviatura ishlamasligi va dars tugaganda masofaviy sessiyaning uzilishi
- Windows Pro, domenga ulangan kompyuter, quvvat amallari
- clean o'rnatishda ikkita yolg'on "ishonchsiz edi" ogohlantirishi chiqdi (keyin tuzatildi)
