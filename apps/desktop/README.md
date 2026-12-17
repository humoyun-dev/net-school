# NetSchool desktop qobig'i (P1f3)

O'qituvchi/IT admin uchun: hub panelini alohida oynada ochadi. Panelning o'zi brauzerda ham to'liq ishlaydi.

- Hub manzili: `--hub=https://hub.school.lan`, `NETSCHOOL_HUB` yoki `userData/config.json` (`{"hub": "https://..."}`).
- TLS: OS ishonch ombori (brauzer kabi); ishonchsiz sertifikatda panel ochilmaydi. Maktab CA'sini OS'ga o'rnating.
- Oyna hub origin'idan chiqmaydi; kamera, mikrofon va joylashuv rad etiladi.

```bash
pnpm --filter @netschool/desktop build && pnpm --filter @netschool/desktop start -- --hub=https://hub.school.lan
pnpm test:e2e:desktop   # haqiqiy Electron (displey kerak)
```

## Tray

- Tray belgisi va menyusi: Ko'rsatish/Yashirish, hub manzili, Chiqish.
- Ulashish paytida tray belgisi qizil nuqtali "ulashilmoqda" belgisiga almashadi, tooltip "NetSchool — ekran ulashilmoqda" bo'ladi va menyuda "Ulashishni to'xtatish" paydo bo'ladi (panelning o'z to'xtatishini bajaradi: trek, LiveKit va hub ko'rsatuvi yopiladi).
- Ulashish paytida oyna trayga yashirilsa, bir marta OS bildirishnomasi chiqadi: ekran hali ham ulashilmoqda, to'xtatish uchun tray belgisini o'ng tugma bilan bosing yoki oynani oching. Windows bildirishnomasi ilova `uz.netschool.desktop` AppUserModelID bilan o'rnatilgan bo'lishini talab qiladi (kelajakdagi P2e installer shu appId'ni ishlatishi shart; o'rnatilmagan `electron .` ishga tushirishda bildirishnoma chiqmasligi mumkin). Focus Assist (displey proyektorga dublikat qilinganda odatda yoqiq) yoki Windows 11 tray overflow bildirishnoma/nuqtani yashirishi mumkin: haqiqiy kompyuterda sinang.
- Tray yaratib bo'lmasa, oynani yopish ilovani yashirmaydi, yopadi.
- Oynani yopish ilovani o'chirmaydi, uni trayga yashiradi. Ilova faqat tray "Chiqish"i yoki OS o'chirilishi/chiqishi (Windows `session-end`) bilan yopiladi.
- Bitta nusxa: ikkinchi ishga tushirish mavjud oynani ko'rsatadi.

## Ekran ulashish

- Panelning mavjud `getDisplayMedia` tugmasi endi qobiq ichida ham ishlaydi (`setDisplayMediaRequestHandler`); panel kodi o'zgarmagan.
- Bitta ekran bo'lsa avtomatik; bir nechta (proyektor + monitor) bo'lsa kichik oyna ekranni tanlatadi. Bekor qilish, ekran yo'qligi yoki xato bo'lsa ulashish rad etiladi.
- Faqat video, ovoz yo'q.
- Ko'prik: asosiy oynada minimal preload `window.netschoolDesktop = { sharing(on), onStop(cb) }` (boshqa hech narsa ochilmaydi; jo'natuvchi va asosiy freym tekshiriladi). Panel uni mavjud bo'lsa chaqiradi, oddiy brauzerda no-op. Belgi holati sahifa navigatsiyasi yoki renderer qulashida tiklanadi.
- Chegara: belgi ishonchli hub sahifasi holatni to'g'ri xabar qilishiga tayanadi. Buzilgan hub sahifasi belgisiz ham ekranni olishi mumkin edi, shuning uchun bu xavfsizlik chegarasi emas, o'qituvchiga halollik belgisi. Dizayn: [spec](../../docs/superpowers/specs/2026-12-17-teacher-desktop-tray-share-design.md).

Yo'q: imzolangan installer (sertifikat kerak, P2e). Tray va ulashish haqiqiy Windows kompyuterida hali sinalmagan (belgi o'qilishi, `uz.netschool.desktop` AppUserModelID bilan bildirishnoma, tray orqali to'xtatish, Focus Assist/taqdimot rejimi).
