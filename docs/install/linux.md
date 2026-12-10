# Linux kompyuterni NetSchool'ga o'rnatish (IT admin uchun)

Holat: **kod bor, haqiqiy Linux kompyuterda sinalmagan** ([ADR 0027](../adr/0027-unix-helper.md), [runbook](../poc/results/linux-helper-manual.md): hamma qator `pending`). Imzolangan paket (deb/rpm) yo'q. **Unix uchun Companion paketi hali tayyor emas (P2e)**: tartib `install` → `enroll` (sudo bilan, repo'dan yig'ilgan `enroll.mjs`). Bu hujjat bugun mumkin bo'lgan qismni yozadi.

## 0. Kompyuterni tayyorlash

[Windows qo'llanmasidagi](windows.md#0-kompyuterni-tayyorlash-majburiy) fizik himoya talablari shu yerda ham amal qiladi: BIOS/UEFI paroli, faqat ichki diskdan yuklash, Secure Boot, disk shifrlash (LUKS), o'quvchi hisobi standart. O'quvchi `sudo`, `wheel` yoki `admin` guruhida bo'lmasin. Qo'llab-quvvatlanadigan: systemd'li Linux (amd64 yoki arm64), grafik sessiya (Companion uchun).

## 1. Tayyorgarlik

- Binary: `pnpm build:helper` → `native/helper/dist/netschool-helper-linux-amd64` (yoki `-arm64`). Yig'ish `CGO_ENABLED=0`, tizimga kutubxona kerak emas.
- Companion daraxti: `/opt/netschool/companion/netschool-companion` bo'lib joylashadigan papka (Electron paketi). Linux uchun paketlash **hali yo'q** (P2e); `install` shu papkani `--companion-dir` bilan kutadi va ichida `netschool-companion` bo'lmasa xato beradi.
- Yo'llarda bo'sh joy, `%`, qo'shtirnoq yoki `\` bo'lmasin (systemd `ExecStart`).

## 2. O'rnatish

Administrator (root) sifatida, binary o'quvchi yoza olmaydigan papkada:

```bash
sudo ./netschool-helper-linux-amd64 install --companion-dir /path/to/companion-dir
```

`install` binary'ni `/opt/netschool/helper/netschool-helper`ga, Companion daraxtini `/opt/netschool/companion`ga nusxalaydi, systemd unit'ini va Companion avtostartini yozadi, `systemctl enable --now netschool-helper` qiladi. Root bo'lmasa chiqish kodi 5. Qayta o'rnatish xavfsiz: daemon `restart` qilinadi, holat saqlanadi.

Enrollment (hub'ga ulash): `install`dan **keyin**, administrator sifatida (`sudo`) Companion `enroll`ni ishga tushiring. U o'rnatilgan helper'ni (`/opt/netschool/helper/netschool-helper`) chaqiradi: `helper-key` (claim'dan oldin), hub'dan claim, so'ng `set-hub`. Helper o'rnatilmagan bo'lsa `enroll` token sarflamay chiqish kodi 2 bilan to'xtaydi.

```bash
sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <companion>/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>
```

Bu qadam hozircha repo'dan yig'ilgan `apps/companion/dist/enroll.mjs` bilan bajariladi (`pnpm --filter @netschool/companion build`); Unix uchun tayyor Companion paketi P2e'da. Qayta ro'yxatdan o'tkazish: `--force`. Ishlayotgan daemon hub mijozini eslab qoladi: qayta enroll'dan keyin `systemctl restart netschool-helper` .

## 3. Fayllar qayerda

| Nima | Joy |
|---|---|
| Helper | `/opt/netschool/helper/netschool-helper` |
| Companion | `/opt/netschool/companion/` |
| Helper holati: `device.json`, `helper.key`, `hub-ca.pem`, jurnallar | `/var/lib/netschool/helper/` (root, 0700; fayllar 0600) |
| Daemon unit | `/etc/systemd/system/netschool-helper.service` |
| Companion avtostarti | `/etc/xdg/autostart/netschool-companion.desktop` (keyingi kirishda ishlaydi) |
| Chrome / Edge siyosati | `/etc/opt/chrome/policies/managed/netschool.json`, `/etc/opt/edge/policies/managed/netschool.json` |
| Native messaging manifestlari | `/etc/opt/chrome/native-messaging-hosts/`, `/etc/opt/edge/native-messaging-hosts/` |
| Companion va brauzer kengaytmasi o'rtasidagi soket | `$XDG_RUNTIME_DIR/netschool/web.sock` |

## 4. Tekshirish

```bash
systemctl status netschool-helper          # active (running)
journalctl -u netschool-helper -e          # helper loglari
```

Panelda kompyuter paydo bo'lsa (enrollment'dan keyin): "Helper <versiya>", overlay `soft` va sabab `hard_lock_unsupported` (Unix'da qattiq blok yo'q), `sas_block` yo'q.

Brauzer siyosati (baseline'dagi `browser.*` yoqilgach): Chrome'da `chrome://policy`, Edge'da `edge://policy` → "Reload policies". Siyosat `netschool.json` manbasidan va "OK" holatda ko'rinishi kerak; `chrome://extensions`da NetSchool kengaytmasi majburan o'rnatilgan, boshqa kengaytma qo'shib bo'lmaydi. Panel receipt'i `applied` faqat fayl yozilib qaytib o'qilganini bildiradi; brauzer qabul qilgani shu sahifada tekshiriladi.

MeshAgent `meshagent.service` nomli unit bo'lsa kuzatiladi: to'xtasa helper uni qayta ishga tushiradi. Unit yo'q bo'lsa hech narsa ishga tushirilmaydi va bir marta log yoziladi. MeshAgent'ni o'rnatish: [windows.md](windows.md#2-har-kompyuterda) dagi tartibning Linux muqobili (`mesh-agent-installer --arch x64`); hali sinalmagan.

## 5. O'chirish (faqat IT)

```bash
sudo /opt/netschool/helper/netschool-helper uninstall
```

Brauzer siyosati fayllari (`/etc/opt/{chrome,edge}/policies/managed/netschool.json`) va native host manifestlari ham olib tashlanadi.

Daemon to'xtatiladi, unit, avtostart, helper va Companion papkalari olib tashlanadi. Daemon to'xtamasa fayllar va holat saqlanadi va buyruq xato bilan tugaydi. Begona fayllar va Companion enrollment'i (`/var/lib/netschool/companion`) o'chirilmaydi, xabar chiqadi. MeshAgent alohida olib tashlanadi, keyin panelda kompyuterni **chiqarish**. O'quvchi fayllari o'chirilmaydi.

## 6. Hozircha yo'q

Qattiq blok va Ctrl+Alt+Del analogi, dastur o'rnatish (deb/rpm, P2g), `os.*` cheklovlari (P2h: polkit, dconf), helper'ni yangilash (P2e), Companion'ni helper qayta ishga tushirishi. Panelda bular `unsupported` yoki `soft` ko'rinadi.
