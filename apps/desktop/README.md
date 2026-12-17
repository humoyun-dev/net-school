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
- Oynani yopish ilovani o'chirmaydi, uni trayga yashiradi. Ilova faqat tray "Chiqish"i yoki OS o'chirilishi/chiqishi (Windows `session-end`) bilan yopiladi.
- Bitta nusxa: ikkinchi ishga tushirish mavjud oynani ko'rsatadi.

## Ekran ulashish

- Panelning mavjud `getDisplayMedia` tugmasi endi qobiq ichida ham ishlaydi (`setDisplayMediaRequestHandler`); panel kodi o'zgarmagan.
- Bitta ekran bo'lsa avtomatik; bir nechta (proyektor + monitor) bo'lsa kichik oyna ekranni tanlatadi. Bekor qilish, ekran yo'qligi yoki xato bo'lsa ulashish rad etiladi.
- Faqat video, ovoz yo'q. Dizayn: [spec](../../docs/superpowers/specs/2026-12-17-teacher-desktop-tray-share-design.md).

Yo'q: imzolangan installer (sertifikat kerak, P2e). Tray va ulashish haqiqiy Windows kompyuterida hali sinalmagan.
