# NetSchool desktop qobig'i (P1f3)

O'qituvchi/IT admin uchun: hub panelini alohida oynada ochadi. Panelning o'zi brauzerda ham to'liq ishlaydi.

- Hub manzili: `--hub=https://hub.school.lan`, `NETSCHOOL_HUB` yoki `userData/config.json` (`{"hub": "https://..."}`).
- TLS: OS ishonch ombori (brauzer kabi); ishonchsiz sertifikatda panel ochilmaydi. Maktab CA'sini OS'ga o'rnating.
- Oyna hub origin'idan chiqmaydi; kamera, mikrofon va joylashuv rad etiladi.

```bash
pnpm --filter @netschool/desktop build && pnpm --filter @netschool/desktop start -- --hub=https://hub.school.lan
pnpm test:e2e:desktop   # haqiqiy Electron (displey kerak)
```

Yo'q: tray, ekran ulashish (P2a bilan), imzolangan installer (P2e).
