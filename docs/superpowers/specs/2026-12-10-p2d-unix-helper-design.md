# P2d — macOS va Linux OS helper'i (1-bo'lak: yadro)

Sana: 2026-12-10 · Holat: egasi `/goal` bilan savolsiz davom etishni so'ragan, qarorlar builder'niki · Bog'liq: [ADR 0014](../../adr/0014-windows-helper.md), [ADR 0021](../../adr/0021-self-update.md), [ADR 0022](../../adr/0022-os-restrictions.md), roadmap P2d/P2e/P2g/P2h

## 1. Maqsad
Roadmap: helper **har kompyuterda majburiy** (Windows service / macOS daemon / Linux systemd, root). Bugun helper faqat Windows'da; macOS/Linux'da Companion yolg'iz, baseline'ning `browser.*` bandlari qo'llanmaydi, MeshAgent kuzatilmaydi. 1-bo'lak: shu ikki OS uchun **root daemon yadrosi** — o'rnatish, hub bilan imzoli aloqa, holat, brauzer siyosati, MeshAgent kuzatuvi. Haqiqiy macOS/Linux kompyuterda sinalmaguncha hech narsa "qo'llab-quvvatlanadi" deb belgilanmaydi (runbook `pending`).

## 2. Maqsadlar va anti-maqsadlar
Maqsadlar: bitta Go binari linux/darwin (amd64, arm64) uchun; `install`/`uninstall`/`helper-key`/`set-hub`/`run` Unix'da ishlaydi; o'quvchi (standart foydalanuvchi) daemon'ni to'xtata olmaydi; hub helper'ni ko'radi (holat, inventar), panelda baseline `browser.*` Chrome/Edge'da qo'llanadi va halol receipt beriladi; MeshAgent to'xtasa qayta ishga tushiriladi.

Anti-maqsadlar:
- Windows'ga mo'ljallangan narsa (Windows `.nsu`, MSI, Authenticode, SID) Unix qurilmaga yetadi yoki aksincha.
- Unix'da bajarilmagan narsa `applied`/`hard`/`available` deb ko'rsatiladi.
- TLS tekshiruvi o'chiriladi; kalit yoki sozlama oddiy foydalanuvchi o'qiy oladigan joyda.

Bu bo'lakda yo'q (keyingi bo'laklar): qattiq blok (klaviatura hook'i, jarayon nazorati) — overlay Unix'da `soft`; P2g (deb/rpm/pkg), P2h (Linux polkit/dconf; macOS — MDM kerak), Companion'ni helper ishga tushirishi, Unix uchun o'z-o'zini yangilash va paketlar (P2e).

## 3. Yondashuv
Mavjud Go helper'ni kengaytirish (A): platformadan mustaqil qismlar (`hub`, `lock`, `supervise`, `service` orkestratori portlari, `osrules`, `policy/journal`, `update` tekshiruvi) o'zgarmaydi, Unix uchun port amalga oshirishlari (`*_unix.go`, `*_linux.go`, `*_darwin.go`) qo'shiladi. Muqobillar: alohida Unix helper (protokol va mantiq takrorlanadi) yoki Companion'ning o'zi root bo'lib ishlashi (Electron root — xavfli) — rad.

## 4. Qarorlar
- **Joylashuv.** Linux: `/opt/netschool/helper/netschool-helper`, Companion `/opt/netschool/companion`, holat `/var/lib/netschool/helper` (root, 0700). macOS: `/Library/NetSchool/helper/netschool-helper`, `/Library/NetSchool/companion`, holat `/Library/Application Support/NetSchool/helper` (root, 0700). `helper.key`, `device.json`, `hub-ca.pem` holat papkasida, fayllar 0600.
- **Xizmat.** Linux: `/etc/systemd/system/netschool-helper.service` (`User=root`, `Restart=always`, `RestartSec=1`, `WantedBy=multi-user.target`), `systemctl enable --now`. macOS: `/Library/LaunchDaemons/uz.netschool.helper.plist` (`RunAtLoad`, `KeepAlive`), `launchctl bootstrap system`. `install`/`uninstall` faqat root (euid 0), aks holda aniq xato.
- **Companion ishga tushishi (bu bo'lakda).** `install` OS autostart'ini yozadi: macOS `/Library/LaunchAgents/uz.netschool.companion.plist` (`LimitLoadToSessionType` = `Aqua`, `KeepAlive`), Linux `/etc/xdg/autostart/netschool-companion.desktop`. Helper Companion'ni o'zi ishga tushirmaydi; holatda `companion` konsol foydalanuvchisining jarayonlari ichidan topiladi (Linux `/proc`, macOS `ps`).
- **Konsol foydalanuvchisi.** Linux: `loginctl` (faol seat0 sessiyasi), macOS: `/dev/console` egasi. Topilmasa `no_session`.
- **Holat va hub.** Unix helper `hook`/`processGuard` = `off`, `cad` = `off`, `features` = `[]` (software/update yo'q). Hub: `classroom.sas_block` faqat `os === 'windows'` qurilmalar uchun; Windows bo'lmagan qurilmada yangi helper bo'lsa ham overlay `soft`, sabab `hard_lock_unsupported`. Inventar admin `sid` maydoni `uid:<n>` ni ham qabul qiladi (`^(S-1-[0-9-]+|uid:[0-9]{1,10})$`); admin = Linux `sudo`/`wheel`/`admin`, macOS `admin` guruhi a'zolari.
- **Yangilanish to'plami.** `.nsu` manifestiga `os: windows|linux|darwin` (yo'q bo'lsa `windows`). Hub paketning `os`i qurilmaning OS'iga mos bo'lmasa amal yaratmaydi/yubormaydi; helper boshqa `os` to'plamini rad etadi.
- **Brauzer siyosati.** Windows rejasidagi qoidalar (`ExtensionInstallForcelist`, `ExtensionInstallBlocklist ["*"]`, mehmon/profil qo'shish o'chiq, `NativeMessagingUserLevelHosts` false, inkognito/devtools) Unix shaklida: Linux — `/etc/opt/chrome/policies/managed/netschool.json`, `/etc/opt/edge/policies/managed/netschool.json` (0644, root); macOS — `/Library/Managed Preferences/com.google.Chrome.plist`, `com.microsoft.Edge.plist` (MDM bo'lmagan Mac'da Chrome majburiy siyosat sifatida o'qiydi; MDM bor joyda MDM ustun — runbook). Receipt `browser.*` `applied` faqat fayl yozilib qaytib o'qilgach; Chrome haqiqatan qo'llagani runbook'da tekshiriladi. `os.*` bandlari Unix'da `unsupported`.
- **Native messaging.** Host manifestlari: Linux `/etc/opt/chrome/native-messaging-hosts/`, `/etc/opt/edge/native-messaging-hosts/`; macOS `/Library/Google/Chrome/NativeMessagingHosts/`, `/Library/Microsoft/Edge/NativeMessagingHosts/`. Host (helper binari, foydalanuvchi nomidan) Companion'ning Unix soketiga ulanadi: Linux `$XDG_RUNTIME_DIR/netschool/web.sock`, macOS `~/Library/Application Support/NetSchool/web.sock` (papka 0700, egasi foydalanuvchi). Companion Unix'da shu yo'lda tinglaydi.
- **MeshAgent.** Linux: `systemctl is-active meshagent` / `systemctl start meshagent`; macOS: `launchctl print system/meshagent` / `launchctl kickstart -k system/meshagent`. Nomlar konstantada; haqiqiy MeshAgent o'rnatmasida runbook tasdiqlaydi. Tiklash mantig'i (`meshrecovery`) o'zgarmaydi.
- **Build.** `pnpm build:helper` linux/darwin × amd64/arm64 (CGO o'chiq) ham chiqaradi. CI: GOOS=linux va darwin uchun `go vet`, Linux'da `go test`.

## 5. Tekshirish
Go testlari Linux'da (Docker, haqiqiy Linux yadrosi) va darwin build-tag kodi uchun shu Mac'da (Go vaqtincha o'rnatilsa) yoki kamida cross-vet; generatsiya qilingan unit/plist/JSON matnlari, ruxsatlar (0700/0600/0644), root tekshiruvi, konsol foydalanuvchisi va jarayon topish (soxta `/proc` ildizi), brauzer siyosati fayllari va receipt, MeshAgent porti. TS: kontrakt (uid, `os`), hub (`sas_block`, overlay, paket `os` filtri), Companion Unix soket yo'li. Haqiqiy macOS/Linux: yangi runbook'lar (`docs/poc/results/macos-helper-manual.md`, `linux-helper-manual.md`), hamma qatorlar `pending`; capability matrix o'zgarmaydi.

## 6. Builder'ga qoldirilganlar
Fayl nomlari va bo'linishi, launchd/systemd qo'shimcha kalitlari (xavfsizlikni pasaytirmasa), konsol foydalanuvchisini aniqlashning aniq buyrug'i, test uchun ildiz prefiksi.
