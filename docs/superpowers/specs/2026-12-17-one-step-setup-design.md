# Bitta buyruq bilan o'rnatish (`setup.cmd`) — dizayn

Sana: 2026-12-17 · Holat: egasi savollarsiz boshlashni so'radi (qarorlar quyida — mening chaqiruvlarim) · Kontekst: P2e · Oldingi: [ADR 0005](../../adr/0005-devices-enrollment.md), [ADR 0014](../../adr/0014-windows-helper.md), [ADR 0026](../../adr/0026-chromeos-extension.md), [install/windows.md](../../install/windows.md)

## Maqsad va nega

Yangi Windows kompyuterni NetSchool'ga tayyorlash hozir 6 ta qo'lda qadam: har PC uchun token, `enroll.cmd`, `certutil`, alohida MeshAgent (`agent.exe`, faqat hub CLI'dan), paneldagi qo'lda "Bog'lash", tekshirish. Maqsad: **bitta buyruq** — `setup.cmd` — hammasini qiladi va qo'lda ham, markazdan (GPO startup skripti, masofaviy PowerShell, disk tasviri) ham ishlaydi. Laboratoriyalar faqat Windows ([[labs-windows-only]]).

## Maqsadlar

- Paket ichida `setup.cmd`: administrator huquqi tekshiriladi, keyin ketma-ket: hub CA'sini Windows ishonch omboriga qo'shish (agar `--ca`), ro'yxatdan o'tish + helper xizmati, MeshAgent'ni hubdan yuklab jim o'rnatish, MeshAgent'ni avtomatik bog'lash, xulosa.
- **Xona tokeni** (ko'p martalik): bitta token bilan butun xonani ro'yxatdan o'tkazish — markaziy tarqatish uchun shart.
- Jim rejim (`--quiet`): hech qanday so'rovsiz, chiqish kodlari bilan — GPO/skript uchun.
- Qayta ishga tushirish xavfsiz: allaqachon ro'yxatdan o'tgan bo'lsa ro'yxatdan o'tish o'tkazib yuboriladi, MeshAgent va bog'lash tekshiriladi.

## Maqsad emas

- MSI yoki imzolangan installer (sertifikat yo'q; SmartScreen ogohlantiradi — hujjatlanadi). Yangi build vositasi qo'shilmaydi.
- macOS/Linux (laboratoriyalar Windows).
- Mavjud qo'lda tartib (`enroll.cmd`, CLI MeshAgent, qo'lda "Bog'lash") o'chirilmaydi — zaxira yo'l sifatida qoladi.

## Yondashuv (egasi tanlovi: `setup.cmd`)

Rad etilganlar: MSI (yangi WiX tooling, Mac'ga o'rnatish mumkin emas, sertifikatsiz baribir ogohlantiradi); `.exe` bootstrapper (imzosiz, yangi build). `setup.cmd` mavjud paketga bitta fayl qo'shadi va ikkala tarqatish usulida ishlaydi.

## Dizayn

### 1. Xona tokenlari (hub)

- Mavjud ko'p martalik token jadvali (`chromeos_enrollment_tokens`, P3b) qayta ishlatiladi: unga `platform` ustuni (`'chromeos' | 'windows'`, default `'chromeos'`) qo'shiladi. Token bino + ixtiyoriy xonaga bog'liq, muddatli, bekor qilinadi, `maxDevices` chegarasi bor, audit. Jadval nomi o'zgarmaydi (migratsiyani yengil saqlash uchun; izohda yoziladi).
- **Windows claim** (`platform: 'windows'` + `machineId` = Windows `MachineGuid`): token `platform='windows'` bo'lishi shart. Yangi qurilma yaratiladi (xona tokendan), `devices.machine_id` = MachineGuid, `chromeos_token_id` = token (maxDevices hisobi uchun).
- **Xavfsizlik — qayta kalitlash YO'Q:** ChromeOS'da xuddi shu `machineId` bo'lsa kalit almashtiriladi; Windows'da `MachineGuid` soxtalashtirilishi mumkin, shuning uchun bu o'g'irlash yo'li bo'lardi. Windows'da shu binoda faol qurilma bilan bir xil `machineId` bo'lsa claim **rad etiladi** (`already_enrolled`: avval panelda chiqaring). Chiqarilgan (retired) qurilma bilan bir xil bo'lsa — yangi qurilma.
- Bir martalik (`nse_`) tokenlar o'zgarishsiz ishlayveradi; `setup.cmd` ikkalasini ham qabul qiladi.
- Panel: mavjud tokenlar sahifasida **Windows xona tokeni** chiqarish (bino, xona, muddat — standart 24 soat, maks. qurilma) va tayyor `setup.cmd ...` buyrug'ini nusxalash.
- **Risk (hujjatlanadi):** xona tokeni skript/GPO'da ko'rinadi; uni olgan kishi muddat ichida o'sha xonaga qurilma qo'sha oladi. Yumshatish: qisqa muddat, maksimal qurilma soni, bekor qilish, audit, faqat o'quvchi qurilmasi sifatida.

### 2. MeshAgent'ni hubdan olish (hub)

- `GET /api/v1/device/mesh-agent?arch=x64|arm64` — imzolangan qurilma so'rovi (ro'yxatdan o'tgan, retired emas). Qurilma binosi guruhi (`NetSchool — <bino>`) uchun MeshAgent o'rnatuvchisini qaytaradi (`application/octet-stream`). CLI'dagi `meshAgentSource` qayta ishlatiladi; bino hali MeshCentral domeniga bog'lanmagan bo'lsa CLI kabi default domenga bog'lanadi. MeshCentral sozlanmagan bo'lsa `409 capability_unavailable`. Audit `mesh.agent_installer` (`via: 'device'`).
- Kesh: (bino, arch) bo'yicha xotirada qisqa muddat (100 PC bir vaqtda so'rasa MeshCentral'dan 100 marta yuklamaslik uchun).
- **Risk:** ro'yxatdan o'tgan (xona tokenli) kishi bino guruhiga MeshAgent qo'sha oladi — u bog'lanmagan tugun sifatida ko'rinadi, boshqa kompyuterlarni boshqara olmaydi.

### 3. Avtomatik bog'lash (hub)

- `POST /api/v1/device/mesh-binding/auto` — imzolangan qurilma so'rovi; qurilma o'zini bog'laydi. Nomzodlar: shu binoning MeshAgent tugunlari (`listDevices`), **bog'lanmagan, onlayn, hostname aynan teng** (registrsiz). Aynan bitta nomzod → bog'lash (mavjud `reconcileEnrollment` + `mesh_bindings`, `bound_by` = null, audit `device.bind` `via: 'auto'`). Nol → `409 mesh_node_not_found` (setup qayta urinadi); bir nechta → `409 mesh_node_ambiguous` (qo'lda). Allaqachon shu tugunga bog'langan → 200 (idempotent).
- Migratsiya: `mesh_bindings.bound_by` nullable (avtomatik bog'lash).
- **Risk:** o'z hostname'ini boshqa PC nomiga o'zgartirgan, xona tokeniga ega kishi o'sha PC'ning MeshAgent'i bog'lanmagan qisqa oynada o'z qurilmasini unga bog'lashi mumkin. Yumshatish: faqat bog'lanmagan + onlayn + bitta aniq moslik; qo'lda "Bog'lash" va "Ajratish" mavjud.

### 4. `setup.cmd` (paket)

- `setup.cmd --hub https://<hub> --token <token> [--ca <hub-ca.pem>] [--no-meshagent] [--quiet]`; token `NETSCHOOL_ENROLL_TOKEN`dan ham. Yupqa `.cmd` (administrator tekshiruvi: `net session`), mantiq Node skriptida (`setup.mjs`, Companion'ning `ELECTRON_RUN_AS_NODE` usuli bilan — `enroll.cmd` kabi).
- Qadamlar:
  1. Administrator emas → chiqish kodi va aniq xabar.
  2. `--ca` bo'lsa: `certutil -addstore -f Root <ca>`.
  3. Ro'yxatdan o'tish + helper o'rnatish (mavjud enroll oqimi). Xona tokeni bilan `platform: 'windows'` + `MachineGuid` (`HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`) yuboriladi. Allaqachon ro'yxatdan o'tgan (helper kaliti bor) → o'tkazib yuboriladi.
  4. `--no-meshagent` bo'lmasa: MeshAgent xizmati allaqachon o'rnatilgan bo'lsa o'tkazib yuboriladi; aks holda hubdan yuklab (qurilma imzosi bilan) vaqtinchalik faylga yoziladi va jim o'rnatiladi (`-fullinstall`), keyin fayl o'chiriladi.
  5. Avtomatik bog'lash: `POST .../mesh-binding/auto` ~2 daqiqa davomida qayta uriniladi (agent ulanishini kutish); muvaffaqiyatsiz bo'lsa "panelda qo'lda bog'lang" deyiladi (xato emas, chiqish kodi alohida).
  6. Xulosa: har qadam natijasi.
- Chiqish kodlari: 0 hammasi tayyor; 1 bog'lash qo'lda kerak (qolgani tayyor); 2 noto'g'ri foydalanish/administrator emas; 3 hub/TLS/tarmoq; 4 token rad etildi/allaqachon ro'yxatdan o'tgan; 5 MeshAgent o'rnatilmadi.
- `pack-win` `setup.cmd`ni paketga qo'shadi; `setup.mjs` Companion build'iga kiradi.

### 5. Hujjatlar

- `docs/install/windows.md`: yangi "Bitta buyruq bilan o'rnatish" bo'limi (qo'lda va GPO/masofaviy misollar); eski qo'lda tartib zaxira sifatida qoladi.
- ADR 0030+ (yangi raqam): xona tokeni (Windows), qayta kalitlash yo'qligi, MeshAgent endpoint, avtomatik bog'lash va risklar.
- Runbook: haqiqiy PC'da tekshiriladigan qatorlar (`pending`).

## Builder'ga qoldirilgan

- Kesh muddati va hajmi; `setup.mjs` ichki tuzilishi (enroll core'ni qayta ishlatish); MeshAgent xizmati borligini tekshirish usuli (`sc query "Mesh Agent"` — nom runbook'da tasdiqlanadi).

## Risklar / tekshirilmaganlar

- MeshAgent `-fullinstall` bayrog'i va xizmat nomi haqiqiy Windows'da tasdiqlanishi kerak.
- Imzosiz `.cmd`/exe — SmartScreen va AppLocker (`os.blockAppInstall` amalda bo'lsa paket `%ProgramFiles%` ostida bo'lishi kerak — mavjud qoida).
- Migratsiya raqami boshqa ochiq PR'lar (#43/#44 0037) bilan merge paytida moslashtiriladi.
