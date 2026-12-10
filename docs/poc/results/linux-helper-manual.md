# Linux helper — qo'lda qabul runbook'i (P2d, Unix 1-bo'lak)

**Natija: hali o'tkazilmagan.** Hech narsa haqiqiy Linux kompyuterda ishga tushirilmagan: kod faqat Docker'dagi Linux'da va cross-vet bilan sinalgan ([ADR 0027](../../adr/0027-unix-helper.md)). To'ldirilguncha Linux qo'llab-quvvatlanadi deb hisoblanmaydi va release yo'q (spec §7.1). O'rnatish: [Linux](../../install/linux.md).

Sana: — · Kompyuter va OS versiyasi: — · Arxitektura: — · Hub commit: — · Helper versiyasi: —

## Tayyorgarlik

1. Test Linux kompyuter (systemd, grafik sessiya; imkon bo'lsa GNOME Wayland va X11 alohida), ikki hisob: **standart** o'quvchi va **admin** (`sudo`).
2. Hub ishlayapti, panelda xona bor. Chrome va Edge o'rnatilgan.
3. `pnpm build:helper` → `netschool-helper-linux-<arch>`; Companion daraxti (`netschool-companion` bilan; Linux paketi hali yo'q, qo'lda yig'ilgan).
4. **Enrollment:** helper o'rnatilgandan **keyin** `sudo NETSCHOOL_ENROLL_TOKEN=nse_... node <repo>/apps/companion/dist/enroll.mjs --hub https://<hub> --ca <hub-ca.pem>` (helper'ni o'zi chaqiradi). Hub bilan bog'liq qatorlar (7+) shundan keyin bajariladi.
5. Bir martalik mashina yoki snapshot: sinov o'rnatadi va o'chiradi.

Natija: `pending` | `ha` | `yo'q` | `qisman` | `not_tested` (mashina yo'q).

## Tekshiruvlar

| # | Tekshiruv | Kutilgan natija | Holat |
|---|---|---|---|
| 1 | `sudo netschool-helper install --companion-dir <papka>` (root) | Chiqish kodi 0; `systemctl status netschool-helper` active (running); `/opt/netschool/helper/netschool-helper`, unit va `/etc/xdg/autostart/netschool-companion.desktop` bor | pending |
| 2 | Xuddi shu buyruq oddiy foydalanuvchi sifatida (`sudo`siz) | Chiqish kodi 5, aniq xato, hech narsa yozilmagan | pending |
| 3 | Qayta o'rnatish (`install` yana) | Daemon `restart` bo'ladi, `/var/lib/netschool/helper` fayllari saqlanadi | pending |
| 4 | `sudo systemctl kill -s KILL netschool-helper` (yoki `kill -9`) | ~1-2 s ichida daemon qayta ishga tushadi (`Restart=always`), start-limit'ga tushib to'xtab qolmaydi (`StartLimitIntervalSec=0`) | pending |
| 5 | Standart foydalanuvchi: `systemctl stop netschool-helper`, `kill <pid>`, `rm /opt/netschool/helper/netschool-helper` | Hammasi rad etiladi (ruxsat yo'q); daemon ishlashda qoladi | pending |
| 6 | Fayl rejimlari: `stat -c '%a %U' /var/lib/netschool/helper /var/lib/netschool/helper/helper.key /var/lib/netschool/helper/device.json /etc/systemd/system/netschool-helper.service` | Papka `700 root`, `helper.key` va `device.json` `600 root`, unit `644 root`; standart foydalanuvchi holat papkasini o'qiy olmaydi | pending |
| 7 | Helper o'rnatilgach panelda kompyuter (install, so'ng sudo `enroll`; Unix paketi P2e'da) | Kompyuter onlayn, Helper versiyasi ko'rinadi | pending |
| 8 | Xona plitkasi / capability: overlay | `classroom.overlay` `soft`, sabab `hard_lock_unsupported`; `classroom.sas_block` ko'rinmaydi; hech joyda `hard` yo'q | pending |
| 9 | Dars boshlab "bloklash" | Companion yumshoq blok ko'rsatadi; panel "kuchli" demaydi | pending |
| 10 | Inventar: adminlar | Administrator ro'yxatida `sudo`/`wheel`/`admin` a'zolari `uid:<n>` bilan; oddiy o'quvchi ro'yxatda yo'q; LDAP/SSSD admini ko'rinmasligi (ma'lum cheklov) qayd etiladi | pending |
| 11 | Konsol foydalanuvchisi: grafik kirish, so'ng chiqish; SSH sessiyasi bilan | Kirishda holatda foydalanuvchi; chiqishda `no_session`; SSH va greeter e'tiborga olinmaydi | pending |
| 12 | Companion aniqlanishi: kirishda avtostart ishga tushiradi; Companion'ni yopish | Holatda `companion` ishlayapti; yopilgach `restarting` (helper o'zi ishga tushirmaydi: ochiq masala) | pending |
| 13 | MeshAgent o'rnatilgan, `sudo systemctl stop meshagent` | Helper uni qayta ishga tushiradi, panelda MeshAgent onlayn; unit nomi `meshagent.service` ekani tasdiqlanadi (yoki haqiqiy nomi yoziladi) | pending |
| 14 | MeshAgent o'rnatilmagan (unit yo'q) | Hech narsa ishga tushirilmaydi, qayta ishga tushirish sikli yo'q, jurnalda bir marta "o'rnatilmagan" | pending |
| 15 | Baseline `browser.*` yoqilgach: `/etc/opt/chrome/policies/managed/netschool.json` va `/etc/opt/edge/...` yozilgan (`0644 root`) | Fayllar bor; receipt `applied`; `browser.onlyManaged` `unsupported`; `os.*` `unsupported` | pending |
| 16 | `chrome://policy` (Reload policies) va `edge://policy` | NetSchool siyosatlari ko'rinadi, manba platform, holat OK; Chrome va Edge ikkalasida | pending |
| 17 | `chrome://extensions` / `edge://extensions` | NetSchool kengaytmasi majburan o'rnatilgan (o'chirib bo'lmaydi); boshqa kengaytma qo'shib bo'lmaydi (`ExtensionInstallBlocklist *`) | pending |
| 18 | Inkognito/InPrivate va DevTools (`F12`, `chrome://inspect`) | Baseline'da nima belgilangan bo'lsa shunday: yopiq yoki ruxsat (baseline qiymati yoziladi); mehmon va yangi profil qo'shish o'chiq | pending |
| 19 | Native messaging: brauzer kengaytmasi Companion'ga ulanadi (`$XDG_RUNTIME_DIR/netschool/web.sock` papka `700`) | Kengaytma Companion siyosatini oladi; papkani boshqa foydalanuvchi egallagan bo'lsa Companion rad etadi | pending |
| 20 | Wayland sessiyasi (GNOME) va X11'da Companion miniaturasi | Har ikkisi uchun natija yoziladi (Wayland uchun portal ruxsati kerak bo'lishi mumkin: P0c) | pending |
| 21 | Windows `.nsu` paketini Linux kompyuterga yangilash amali sifatida yuborish | Hub nishonni `failed/os_mismatch` bilan yaratadi; Unix'da `.nsu`ni yetkazadigan yo'l yo'q (`wrong_os` faqat unit testda tekshirilgan orqa himoya); fayllar o'zgarmaydi | pending |
| 22 | Linux `.nsu` (os: linux) yuborish | Unix'da self-update yo'q: helper `features` bo'sh, amal `outdated` beradi (P2e); xatti-harakat yoziladi | pending |
| 23 | Qayta yuklash | Daemon o'zi ko'tariladi (`enable`), holat va siyosat saqlanadi; kirishdan keyin Companion ishga tushadi | pending |
| 24 | `sudo netschool-helper uninstall` | Daemon to'xtaydi, unit, avtostart, `/opt/netschool/{helper,companion}` olib tashlanadi; `/var/lib/netschool/companion` va begona fayllar qoladi; `/etc/opt/{chrome,edge}/policies/managed/netschool.json` va native host manifestlari o'chadi; qayta ishga tushishda daemon qaytmaydi | pending |
| 25 | Uninstall, daemon to'xtamasa (masalan `systemctl` ishlamasa) | Xato bilan tugaydi, fayllar va holat saqlanadi | pending |

## Natijalar

Hamma qator `pending`. To'ldirilgach [capability matrix](../capability-matrix.md) dalil bilan yangilanadi; shu paytgacha Linux unda `not_tested`. Kutilgandan chetlanish bo'lsa shu yerga va [ADR 0027](../../adr/0027-unix-helper.md)ga yoziladi.
