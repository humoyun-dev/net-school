# Windows x64 — AppLocker sinovi (P2h Task 1, spike, runbook)

**Natija (Home, 2026-12-08): MDM bridge usuli ishlaydi, faqat EXE sinaldi.** Home'da AppLocker cmdlet'lari yo'q; `run-mdm.ps1` EXE qoidasini SYSTEM sifatida qo'ydi, standart o'quvchida `Downloads`dagi exe bloklandi va qoida olib tashlangach reboot'siz ochildi. `Msi`, `Script`, `StoreApps` va Windows Pro hali sinalmagan: ular P2h qo'lda qabul runbook'ida ([windows-x64-p2h-manual.md](windows-x64-p2h-manual.md)). Qaror: [ADR 0022](../../adr/0022-os-restrictions.md).

Savol: Windows 10/11 **Pro va Home**da AppLocker'ni qo'llab, amalda ishlatib va reboot'siz qaytarib bo'ladimi, qaysi usul bilan ([spec §7](../../superpowers/specs/2026-12-04-p2h-os-restrictions-design.md)). Home javobidan keyin [reja](../../superpowers/plans/2026-12-04-p2h-os-restrictions.md)ning 7–11-vazifalari MDM bridge usulida bajarildi.

| | Pro | Home |
|---|---|---|
| Sana, kompyuter | — | 2026-12-07, sinov laptopi (domensiz, BitLocker o'chiq) |
| `apply.ps1` chiqargan nashr va build | — | Core, build 26300.10075 (`prepare.ps1` chiqishi) |
| Paket commit'i | — | e96da6d; `prepare.ps1` SHA-256 `B35C1DF6…EC42` |

Home, 1-qadam (2026-12-07, `prepare.ps1`): xatosiz tugadi, tiklash nuqtasi va standart o'quvchi hisobi yaratildi, `writable-windir.txt` yozildi; `AppIDSvc` avval `DEMAND_START`.

Home, cmdlet usuli (2026-12-08): `Get-AppLockerPolicy` yo'q, hech narsa o'zgarmadi.

Home, MDM bridge (2026-12-08, `run-mdm.ps1`, faqat EXE; transcript 14:51:06 da boshlangan, skript Enter kutib turgan, siyosat taxminan 14:51–22:19 amalda bo'lgan): CIM klasslari `MDM_AppLocker_{CodeIntegrity03, ApplicationLaunchRestrictions01_StoreApps03, ApplicationLaunchRestrictions01_EXE03, EnterpriseDataProtection01_EXE03, Script03, MSI03, DLL03, EnterpriseDataProtection01_StoreApps03}`. Qoida SYSTEM vazifasi bilan yozildi (`OK`), standart o'quvchida `Downloads\ns-sinov.exe` bloklandi (22:18:55, 8004). Olib tashlash `OK`, `System32\AppLocker\MDM`da 0 fayl qoldi. `AppIDSvc` keyin: `AUTO_START`, `RUNNING` (avval `DEMAND_START`). Olib tashlangandan keyin reboot'siz Telegram o'quvchida yana ochildi (soniyasi o'lchanmagan).

**Tanlangan qo'llash usuli:** Home — MDM bridge WMI (EXE sinaldi; `Msi`, `Script`, `StoreApps` klasslari bor, sinalmagan). Pro — pending.

Skriptlar: [`scripts/poc/applocker/`](../../../scripts/poc/applocker/). Qoidalar: `rules.xml` (Appx'ning Everyone qoidalarini `apply.ps1` o'rnatilgan paketlardan yasaydi; shuning uchun `rules.xml`ni qo'lda qo'llamang).

## Xavfsizlik (boshlashdan oldin)

- Parolini bilgan **lokal administrator** hisobi va alohida **standart** o'quvchi hisobi bo'lsin. O'quvchi hisobiga kamida bir marta kirilgan bo'lsin.
- Tizim tiklash nuqtasi yarating. Muhim ish kompyuterida sinamang.
- `apply.ps1` mavjud AppLocker siyosati (lokal, domen yoki MDM) bo'lsa hech narsani o'zgartirmay to'xtaydi. Uni aylanib o'tmang.
- Biror narsa buzilsa: administrator hisobida **"Запуск от имени администратора"** bilan Windows PowerShell oching (`System32`dan ishlaydi, administratorga hammasi ruxsat) va `restore.ps1`ni ishga tushiring, keyin reboot.
- Sinov paytida standart hisobda Program Files va Windows'dan tashqaridagi hamma dastur, skript va MSI bloklanadi (OneDrive, Teams kabi foydalanuvchi papkasiga o'rnatilganlari ham). Qaysilari to'silganini yozing.

## Tartib

Hammasi **Windows PowerShell 5.1**da (`powershell.exe`, `pwsh` emas). Pro va Home uchun alohida.

1. **Admin**, ko'tarilgan PowerShell. Shu qadamni (tiklash nuqtasi va o'quvchi hisobi bilan) `prepare.ps1` bitta o'zi bajaradi: `powershell -ExecutionPolicy Bypass -File .\prepare.ps1`. Qo'lda bajarsangiz:
   ```powershell
   New-Item -ItemType Directory "$env:ProgramFiles\NetSchool-spike"
   Copy-Item <repo>\scripts\poc\applocker\* "$env:ProgramFiles\NetSchool-spike"
   sc.exe qc appidsvc    # avvalgi holat, natijaga yozing
   ```
   `%WINDIR%` ichida oddiy foydalanuvchi yoza oladigan papkalarni ro'yxatlang (Sysinternals `accesschk64.exe`, Pro va Home alohida). `rules.xml` istisnolarida yo'q har bir papkani "Topilmalar"ga yozing (18-qator):
   ```powershell
   .\accesschk64.exe -accepteula -w -s -d Users C:\Windows > "$env:ProgramFiles\NetSchool-spike\writable-windir.txt"
   ```
2. **O'quvchi** (tizimga kiradi), oddiy PowerShell. Qo'llashdan oldingi nazorat, keyin kuzatuv oynasi ochiq qoladi:
   ```powershell
   cd "$env:ProgramFiles\NetSchool-spike"
   powershell -ExecutionPolicy Bypass -File .\verify.ps1          # hammasi ishga tushadi
   powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Watch   # yopmang
   ```
3. **Admin** (o'quvchidan chiqmasdan, "Сменить пользователя"), ko'tarilgan PowerShell:
   ```powershell
   cd "$env:ProgramFiles\NetSchool-spike"
   powershell -ExecutionPolicy Bypass -File .\apply.ps1
   ```
   Chiqishni to'liq saqlang. "Siyosat yozildi" vaqtini yozib oling.
4. **O'quvchi**ga qayting: kuzatuv oynasidagi `bloklandi` vaqti − "Siyosat yozildi" vaqti = qo'llashdan blokgacha. Keyin ikkinchi oynada (`-Watch`siz) `verify.ps1`, so'ng qo'lda qatorlar (5–11).
5. **Admin:** `powershell -ExecutionPolicy Bypass -File .\restore.ps1`. "Siyosat tozalandi" vaqtini yozing. Enter so'ralganda o'quvchiga o'ting, kuzatuvda `ishga tushdi` chiqqanini ko'ring (kompyuter qayta yuklanmaydi), qaytib Enter bosing.
6. **O'quvchi:** `verify.ps1` yana bir marta. Keyin reboot va yana bir marta.
7. Tozalash: `%ProgramFiles%\NetSchool-spike`dagi `*.xml`, `state.restored.json` va `writable-windir.txt`ni (18-qator dalili) nusxalang, so'ng papkani va o'quvchining `Downloads\ns-spike-watch.exe` (hamda qolgan bo'lsa `ns-spike-whoami.exe`) faylini o'chiring.

AppLocker jurnali (admin):

```powershell
foreach ($log in 'EXE and DLL', 'MSI and Script', 'Packaged app-Execution') {
  Get-WinEvent -LogName "Microsoft-Windows-AppLocker/$log" -ErrorAction SilentlyContinue |
    Where-Object { $_.Id -in 8004, 8007, 8022 } | Select-Object TimeCreated, Id, Message | Format-List
}
```

## Natijalar

Holat: `pending` | `ha` | `yo'q` | `qisman`. Hozir hammasi `pending`.

| # | Tekshiruv | Kutilgan | Pro | Home | Izoh / dalil |
|---|---|---|---|---|---|
| 1 | Bo'sh mashinada `apply.ps1` chiqargan effective XML (`effective-before.xml`, matni pastga) | Qoida yo'q, kolleksiya yo'q yoki `NotConfigured` | pending | pending | |
| 2 | Cmdlet usuli: `apply.ps1` xatosiz tugaydi, effective'da `Exe`, `Msi`, `Script`, `Appx` — `Enabled` | ha | pending | pending | |
| 3 | `AppIDSvc`: `sc.exe config ... start= auto` va `start` | xizmat `Running`, `Automatic` | pending | ha | MDM usulida, admin `sc.exe config` `успех` |
| 4 | Qo'llashdan blokgacha (soniya) | ≤ 30 | pending | pending | |
| 5 | `verify.ps1`: `%TEMP%` va `Downloads`dagi nusxa | `bloklandi`; jurnalda 8004 | pending | pending | |
| 6 | `verify.ps1`: Program Files'dagi nazorat dasturi va Kalkulyator | ishga tushadi / ochiladi | pending | pending | |
| 7 | `Downloads`dan `.cmd`, `.ps1` va istalgan `.msi` | bloklanadi | pending | pending | |
| 8 | Do'kondan yangi ilova o'rnatib ochish | ochilmaydi | pending | pending | |
| 9 | Windows: qayta kirish, Start menyu, qidiruv, Sozlamalar, Explorer | ishlaydi; jurnalda Windows komponentlari bloklanmagan | pending | pending | |
| 10 | NetSchool Companion va Helper (`%ProgramFiles%\NetSchool`), MeshAgent (`%ProgramFiles%\Mesh Agent`; paneldan masofaviy ekran) | ishlaydi (o'rnatilmagan bo'lsa `yo'q` emas, "o'rnatilmagan" deb yozing) | pending | pending | |
| 11 | Chrome (Program Files'ga o'rnatilgan) | ochiladi | pending | pending | |
| 12 | Administrator: `Downloads`dan "Запуск от имени администратора" bilan `.exe`; ko'tarmasdan ham sinang | ko'tarilgan holda ishlaydi; ko'tarmasdan natijani yozing | pending | pending | |
| 13 | `apply.ps1`ni ikkinchi marta (restore'siz) | to'xtaydi, hech narsa o'zgarmaydi | pending | pending | |
| 14 | `restore.ps1`dan keyin reboot'siz ochilishgacha (soniya) | ochiladi; vaqtni yozing | pending | qisman | MDM usuli: reboot'siz ochildi, soniya o'lchanmagan |
| 15 | `AppIDSvc` avvalgi holatda (`sc.exe qc`, `sc.exe query`); `sc.exe stop` rad etildimi | start turi avvalgidek | pending | yo'q | MDM usuli: siyosat olingach admin `sc.exe config start= demand` → `ошибка 5`; `AUTO_START` qoldi |
| 16 | `restore` va reboot'dan keyin | hammasi ishga tushadi | pending | pending | |
| 17 | MDM bridge WMI usuli (faqat 2–5 yiqilsa) | blok ishlaydi va qaytadi | pending | ha | EXE: blok ishladi, olib tashlangach reboot'siz ochildi. `Msi`/`Script`/`StoreApps` sinalmagan |
| 18 | `%WINDIR%` ichida `Users` yoza oladigan papkalar (`writable-windir.txt`) | hammasi `rules.xml` istisnolarida; yo'qlari ro'yxatga yoziladi | pending | pending | |

Effective XML (bo'sh mashina):

- Pro: pending
- Home: pending

## MDM bridge WMI (faqat cmdlet usuli ishlamasa)

Bu buyruqlar ham **sinalmagan**; klass nomlarini avval 1-qadam chiqishi bilan solishtiring. Faqat SYSTEM sifatida ishlaydi: Sysinternals `PsExec64.exe -s -i powershell.exe` (admin, ko'tarilgan).

Avval: cmdlet usulidan `state.json` qolgan bo'lsa `restore.ps1`. Mavjud siyosat yo'qligini tekshiring (`HKLM\SOFTWARE\Policies\Microsoft\Windows\SrpV2` ichida qoida va `System32\AppLocker\MDM` ichida fayl yo'q). `restore.ps1` MDM usulini **qaytarmaydi**, quyidagi 4-qadam qaytaradi.

1. Klasslar (hech narsani o'zgartirmaydi):
   ```powershell
   Get-CimClass -Namespace root\cimv2\mdm\dmmap -ClassName '*AppLocker*' | Select-Object CimClassName
   ```
2. EXE kolleksiyasini `rules.xml`dan qo'llang (cmdlet'lar umuman bo'lmasa ham ishlaydi).
   ```powershell
   $dir = "$env:ProgramFiles\NetSchool-spike"
   [xml]$rules = Get-Content "$dir\rules.xml" -Raw -Encoding UTF8
   $policy = [System.Net.WebUtility]::HtmlEncode($rules.SelectSingleNode("//RuleCollection[@Type='Exe']").OuterXml)
   New-CimInstance -Namespace root\cimv2\mdm\dmmap -ClassName MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03 -Property @{
     ParentID = './Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchoolSpike'; InstanceID = 'EXE'; Policy = $policy }
   sc.exe config appidsvc start= auto
   sc.exe start appidsvc
   ```
3. O'quvchida `verify.ps1`: `Downloads` nusxasi bloklanadimi, necha soniyada. EXE ishlasa, `Msi`, `Script`, `Appx` uchun mos klasslar (1-qadam) bilan takrorlanishini yozib qo'ying. `Appx`ni faqat `applied.xml`dan oling (`apply.ps1` yaratgan bo'lsa): `rules.xml`dagi `Appx`da Everyone qoidalari yo'q, uni qo'llamang.
4. Qaytarish (SYSTEM, xizmat ishlab turganda), keyin xizmatni 1-tartib qadamidagi `sc.exe qc` holatiga qaytaring:
   ```powershell
   Get-CimInstance -Namespace root\cimv2\mdm\dmmap -ClassName MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03 |
     Where-Object { $_.ParentID -like '*NetSchoolSpike' } | Remove-CimInstance
   sc.exe config appidsvc start= demand    # avvalgi qiymat
   ```

## Topilmalar

- Home: MDM bridge (`MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03`) cmdlet'lar yo'q nashrda ham EXE blokini ishlatadi va olib tashlanadi.
- Home: administrator hisobining **ko'tarilmagan** jarayoni ham bloklandi: `User` (Administrators guruhida) profilidagi `AppData\Local\Wondershare\...\WSTOASTNOTIFICATION.EXE` har daqiqada 8004. UAC filtrlangan tokenida Administrators SID deny-only, shuning uchun `S-1-5-32-544` qoidasi faqat ko'tarilgan jarayonga ta'sir qiladi (12-qator).
- Home: administrator `sc.exe config appidsvc start= auto`ni qo'llashdan oldin o'zgartira oldi, siyosat olingandan keyin `start= demand` → `ошибка 5: Отказано в доступе`. SYSTEM rejalashtirilgan vazifasi orqali `sc.exe config appidsvc start= demand` ham o'zgartirmadi (`sc.exe qc` → `AUTO_START`; vazifaning chiqish kodi olinmagan). Siyosatsiz `AUTO_START` hech narsani bloklamaydi: helper start turini qaytarishga urinmasligi mumkin.
- Home: Telegram (`AppData`ga o'rnatilgan) Start menyudan ochilmadi, "заблокировано вашим системным администратором".
