# macOS/Linux kompyuterlarni paneldan yangilash (Unix self-update) — dizayn

Sana: 2026-12-13. Egasi tasdiqlagan ("ha, boshla", A yo'l). Kontekst: P2e ([ADR 0021](../../adr/0021-self-update.md),
[ADR 0027](../../adr/0027-unix-helper.md), [ADR 0029](../../adr/0029-unix-packages.md)).

## Maqsad va sabab

Windows kompyuterlar NetSchool'ning yangi versiyasini paneldan oladi (`.nsu`, ADR 0021). macOS/Linux'da helper `update`
amaliga `failed/not_supported` qaytaradi, shuning uchun har yangilanish IT xodimidan har kompyuterga qo'lda qayta
o'rnatishni talab qiladi. Maqsad: macOS/Linux kompyuterlar ham Windows'dagidek paneldan, partiyalar bilan, avtomatik
orqaga qaytarish bilan yangilansin.

## Maqsadlar

- Reliz skripti Linux (x64/arm64) va macOS (x64/arm64) uchun imzolangan `.nsu` beradi; qo'lda o'rnatiladigan
  `.deb`/`.rpm`/`.pkg` ham shu relizdan, yangilashni biladigan helper (ochiq kalit va tartib raqami) bilan chiqadi.
- Unix helper `update` amalini bajaradi: tekshiradi, ochadi, yangi helper'ning `install --confirm`ini helper xizmatidan
  mustaqil jarayonda ishga tushiradi; yangi helper 3 daqiqada hub'ga yetmasa eski fayllar va xizmat qaytadi.
- Hub mavjud rollout bilan yangilaydi (Unix helper `features`ida `update` paydo bo'lgach). Yagona hub o'zgarishi: `.nsu`
  arxitekturasi saqlanadi va mos kelmaydigan kompyuter (`x64`/`arm64`) rollout'ga kirmaydi (`arch_mismatch`), aralash
  Mac xonasida birinchi partiya xatosi tarqatishni pauzaga tushirmasin.

## Maqsad emas

- Paket menejeri (`apt`, `dnf`, `pkgutil`) orqali yangilash (B yo'l, rad etildi).
- macOS Developer ID imzosi va notarizatsiya, Linux GPG — sertifikat egasida.
- `enroll` o'rash skriptini yangilash (u `/opt/netschool/enroll`, `/Library/NetSchool/enroll`; versiyalar orasida
  o'zgarmaydi) va MeshAgent.

## Anti-maqsadlar

- Kompyuter boshqaruvsiz qolmasin: har xatoda eski helper va Companion qaytadi.
- Imzosiz, boshqa OS/arch uchun yoki eskiroq (tartib raqami kichik) paket o'rnatilmaydi (mavjud `update.Verify`).
- Paket ichidagi havola yoki yo'l helper katalogidan tashqariga chiqa olmaydi; setuid biti arxivdan olinmaydi.

## Yondashuvlar

1. **Tanlangan (A): Windows'dagidek fayl almashtirish.** `.nsu` ichida zip: Companion daraxti (Companion katalogiga
   nisbatan) va ildizda `netschool-helper`. Bitta Linux paketi barcha distributivlarga mos; ADR 0021'ning tekshiruvi,
   `Pending`/`Confirm` va orqaga qaytarish qayta ishlatiladi. Kamchiligi: `dpkg -l`/`rpm -q`/`pkgutil` dastlab
   o'rnatilgan versiyani ko'rsatib turadi.
2. **Rad etilgan (B): yangi `.deb`/`.rpm`/`.pkg`ni paket menejeri bilan o'rnatish.** Har relizda distributiv bo'yicha
   alohida paket, birinchi yangilashda orqaga qaytarish uchun eski paket yo'q, `postinst` helper'ni qayta ishga
   tushirganda paket menejeri yarim yo'lda o'ldirilishi mumkin.

## Dizayn

- **Format.** Mavjud `NSUPDATE1` (`bundle.mjs` `makeBundle`), manifest `os: linux|darwin`, `arch: amd64|arm64`. Zip
  yozuvlari Unix rejimi bilan (`writeZip` `mode`); macOS `.app` ichidagi nisbiy simvolik havolalar zip'da havola
  yozuvi bo'lib saqlanadi. macOS zip'i ad-hoc `codesign`dan keyin staging daraxtidan olinadi (imzo fayllari bilan).
- **Ochish (`update.Extract`).** Unix rejimli yozuvda: ijro biti bo'lsa `0755`, aks holda `0644` (setuid/setgid/sticky
  tashlanadi); rejimsiz yozuv avvalgidek (`0700`, Windows o'zgarmaydi). Havola yozuvi: maqsad nisbiy, `\` yo'q va
  havola joylashgan papkadan hisoblanganda ochish katalogi ichida qoladi; aks holda paket rad etiladi (`bad_package`).
  Windows'da havola yozuvi rad etiladi.
- **Helper (Unix).** Dastur agenti `update` amalida Windows bilan bir xil yo'l: yuklash, `update.Apply`,
  `StillWanted`, `Pending`; `Booted`/`Alive` (natijani qaysi helper tirik qolsa o'sha aytadi) Unix'da ham ulanadi.
  `features`da `update` `update.Own()` bo'lsa har OS'da. Umumiy kod build tag'siz faylga chiqariladi, Windows xatti-harakati
  o'zgarmaydi.
- **Mustaqil o'rnatuvchi jarayon.** Linux: `systemd-run --unit netschool-update --collect --wait --quiet
  -p StandardOutput=append:<update.log> -p StandardError=append:<update.log> -- <dir>/netschool-helper install
  --companion-dir <dir> --confirm` (helper cgroup'idan tashqarida, `systemctl restart` uni o'ldirmaydi). macOS: oddiy
  exec, `Setsid` bilan yangi sessiya (launchd job to'xtaganda faqat job process group'ini o'ldiradi). Ikkala holda helper
  o'rnatuvchi tugashini kutadi; xizmat qayta ishga tushganda helper o'ladi, o'rnatuvchi davom etadi. Linux unit'ida
  `KillMode=mixed`: to'xtatishda SIGTERM faqat helper'ga boradi, cgroup'dagi `systemd-run --wait` mijozi helper chiqquncha
  tirik turadi (aks holda mijoz bilan birga o'lib, `update.Apply` kutilayotgan natijani `install_failed` deb o'chirardi).
  systemd ishlayotgan bo'lsa-yu `systemd-run` topilmasa, to'g'ridan-to'g'ri ishga tushirilmaydi: amal `install_failed`.
- **`install --confirm` (Unix).** `HelperDir.new` va `CompanionDir.new`ga nusxa (ildizdagi helper Companion'ga
  nusxalanmaydi), Linux'da `chrome-sandbox` root egaligida `4755`; `rename` bilan almashtirish, eskilari `*.old`
  bo'lib qoladi; `update-alive` o'chiriladi; xizmat qayta ishga tushadi (Linux: unit qayta yoziladi, `daemon-reload`,
  `restart`; macOS: `bootout` + `bootstrap`); `update-alive`da shu binary'ning tartib raqami 3 daqiqada paydo bo'lishi
  kutiladi. Muvaffaqiyatda helper `*.old` o'chadi, `CompanionDir.old` qoladi (eski Companion jarayoni/Electron relauncher
  shu papkadan ishlayotgan bo'lishi mumkin; keyingi yangilash va `uninstall` tozalaydi). Har xatoda (nusxa, almashtirish, xizmat, tasdiq yo'q) `*.old` joyiga qaytadi
  (yangi Companion daraxti `CompanionDir.new`ga chetga olinadi, o'chirilmaydi) va eski helper xizmati qayta ishga tushadi. `--confirm`siz `install` (paket `postinst`, qo'lda o'rnatish) o'zgarmaydi.
- **Ishlayotgan Companion.** Unix'da Companion'ni helper emas, foydalanuvchi sessiyasi (XDG autostart, LaunchAgent)
  ishga tushiradi, shuning uchun almashtirishdan keyin eski jarayon yangi fayllar bilan aralashib qoladi. Companion
  (faqat Linux/macOS) har 60 s `app.getAppPath()` papkasining inode'ini tekshiradi; boshlanishdagidan farq qilsa (papka
  almashtirildi) `app.relaunch()` + `app.exit(0)` bilan yangi versiyada qayta ishga tushadi. Windows'da o'zgarishsiz
  (u yerda helper Job'i Companion'ni yopadi va qayta ochadi). Yangilash dars paytida bajarilmaydi (`StillWanted`).
- **Reliz.** `node scripts/release.mjs build [--os windows|linux|darwin] [--arch x64|arm64]` (standart: windows x64,
  hozirgi natija bayt-bayt o'zgarmaydi). Unix: helper kalit/tartib raqami bilan, `pack-linux`/`pack-mac` CLI
  `--update-zip <yo'l>` bilan yangilash zip'ini ham yozadi, `.nsu` imzolanadi. Unix paket versiyasi relizda
  `0.0.<tartib raqami>` (qo'lda qayta o'rnatish haqiqiy yangilash bo'lsin; `pack:*` CLI standarti `package.json` versiyasi).

## Cheklovlar

- Haqiqiy macOS/Linux kompyuter yo'q: Go unit testlar (Linux'da ikkala OS mantiqi, soxta `Commander`), Docker'dagi
  Linux'da qo'lda tekshiruv, runbook qatorlari `pending`.
- Ad-hoc imzo har relizda o'zgaradi: macOS yangilashdan keyin Screen Recording ruxsatini qayta so'rashi mumkin (ADR 0029).
- Yangilashdan keyin paket menejeri bazasi eski versiyani ko'rsatadi; paketni olib tashlash (`prerm` → `uninstall`)
  ishlaydi, lekin faqat yangilash qo'shgan fayllar `/opt/netschool/companion`da qolishi mumkin.

## Quruvchiga qoldirilgan

- Umumiy yangilash kodi qaysi faylda yashashi, `waitConfirmed`ni umumiy faylga ko'chirish, test tuzilishi.
- `systemd-run` yo'q bo'lsa (systemd'siz Linux) `Setsid` bilan oddiy exec (helper baribir systemd ostida ishlaydi).
