# Windows x64 — `setup.cmd` bitta buyruq bilan o'rnatish, qo'lda qabul sinovi (runbook)

**Natija: hali o'tkazilmagan.** Bu fayl tartib va bo'sh natija jadvali. Sinovni egasi Windows x64 kompyuterida o'tkazadi va har qatorni to'ldiradi. To'ldirilmaguncha matrix'da hech narsa `passed` deb belgilanmaydi ([ADR 0031](../../adr/0031-one-step-setup.md)).

Sana: — · Kompyuter: — · Windows nashri va versiyasi (`winver`): — · Hub: — · Paket: Companion `pack-win` zip (commit: —)

Tartib: [o'rnatish yo'riqnomasi](../../install/windows.md#bitta-buyruq-bilan-ornatish-setupcmd), dizayn: [one-step-setup-design](../../superpowers/specs/2026-12-17-one-step-setup-design.md).

## Shartlar

- Paket o'quvchi yoza olmaydigan papkada, dastur taqiqi sinovlari uchun `%ProgramFiles%` ostida.
- Panelda **Windows xona tokeni** (muddat 1 kun, chegara 3) chiqarilgan; hub CA fayli `hub-ca.pem` paket yonida.
- Har qatorda kim va qaysi hisobdan bajargani yoziladi. Xizmat holati: `sc query NetSchoolHelper`, `sc query "Mesh Agent"`, `sc qc "Mesh Agent"`.
- Toza kompyuter (hech narsa o'rnatilmagan) va unga mos MeshAgent nomi: kompyuter nomi panelda bir xil nomli boshqa qurilmasiz.

## Natijalar

Holat ustuni: `pending` | `ha` | `yo'q` | `qisman`. Hozir hammasi `pending`.

| # | Band | Kutilgan natija | Holat | Izoh / dalil |
|---|---|---|---|---|
| 1 | Oddiy (admin emas) cmd'dan `setup.cmd --hub https://<hub>` | "Administrator huquqi kerak" xabari, chiqish kodi 2 (`echo %errorlevel%`); hech narsa o'zgarmaydi | pending | |
| 2 | Administrator cmd'dan `setup.cmd --hub https://<hub> --token nsk_... --ca hub-ca.pem` | `net session` o'tadi, qadamlar `[ok]` chiqadi | pending | |
| 3 | `certutil -addstore -f Root hub-ca.pem` (setup ichida): `certutil -store Root` va `certmgr.msc` | hub CA "Trusted Root Certification Authorities"da; keyingi hub so'rovlari TLS xatosiz | pending | |
| 3a | Nisbiy `--ca hub-ca.pem` joriy papka `C:\Windows\System32` bo'lganda (administrator terminal `cd C:\Windows\System32`, keyin to'liq yo'l bilan `setup.cmd`; `hub-ca.pem` `setup.cmd` yonida) | fayl paket papkasidan topiladi, CA qo'shiladi. Fayl yo'q bo'lsa: kod 3 va xabarda ikkala tekshirilgan yo'l | pending | |
| 4 | Xona tokeni bilan ro'yxatdan o'tish `MachineGuid` bilan: `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid`; panelda yangi qurilma | qurilma xonada paydo bo'ldi; `devices.machine_id` = MachineGuid; token hisobi 1 ga oshdi; audit yozuvi bor | pending | |
| 5 | Shu kompyuterni shu binoda qayta ro'yxatdan o'tkazish (lokal enrollment tozalangan, panelda qurilma hali faol) | `already_enrolled`, chiqish kodi 4; panelda **Chiqarish** dan keyin qayta urinish muvaffaqiyatli | pending | |
| 6 | Helper o'rnatish setup ichida (ro'yxatdan o'tishdan darhol keyin): `sc query NetSchoolHelper` | xizmat `RUNNING`; setup chiqishida "helper o'rnatildi"; Companion xizmat orqali ishga tushadi | pending | |
| 7 | MeshAgent xizmat nomi: setup'dan keyin `sc query "Mesh Agent"` | nom aynan `Mesh Agent` (aks holda `core`dagi `MESH_AGENT_SERVICE` tuzatiladi); `RUNNING` | pending | |
| 8 | MeshAgent jim o'rnatish `-fullinstall`: oyna, UAC yoki so'rov yo'qligi; vaqtinchalik fayl paket papkasidagi `meshagent-*` papkada turib, keyin o'chirilganligi (qoldiq yo'q) | o'rnatuvchi so'rovsiz tugaydi, katalog qoldiq yo'q | pending | |
| 9 | Avto-bog'lash kompyuter nomi bo'yicha (nom kichik/katta harfli yoki `PC-01.lan` ko'rinishida): panel → Kompyuterlar | ~2 daqiqa ichida MeshAgent "onlayn" va qurilmaga bog'langan; audit `device.bind` `via: auto`; setup kodi 0 | pending | |
| 10 | Bir xil nomli ikki faol qurilma (ikkinchi PC nomini birinchisiga tenglash) va avto-bog'lash | `mesh_node_ambiguous`, setup kodi 1, "panelda qo'lda bog'lang"; hech narsa bog'lanmadi | pending | |
| 11 | MeshAgent hubda ko'rinmasa (agent o'rnatilgan, lekin hubga yetmaydi, masalan tarmoq cheklovi) | ~2 daqiqa urinadi, "MeshAgent hubda ko'rinmadi", kod 1 | pending | |
| 12 | Qayta ishga tushirish ro'yxatdan o'tgan kompyuterda: avval `sc query NetSchoolHelper` (PID/`sc queryex`), keyin `setup.cmd ...` (tokensiz), keyin yana PID | "[o'tkazildi]" helper, MeshAgent; xizmat qayta ishga tushmadi (PID bir xil); kod 0 | pending | |
| 13 | Ro'yxatdan o'tgan, lekin helper xizmati yo'q (`sc delete NetSchoolHelper` yoki yarim o'rnatish) va `setup.cmd` | hub sozlamalari qayta yoziladi, helper o'rnatiladi, kod 0; token talab qilinmaydi | pending | |
| 14 | GPO startup skripti (SYSTEM): `%ProgramFiles%` ostidagi paket, `--quiet`, `NETSCHOOL_ENROLL_TOKEN`; kompyuterni qayta yuklash | qayta yuklashdan keyin kompyuter xonada, helper va MeshAgent ishlaydi, bog'langan; GPO jurnalida xato yo'q | pending | |
| 15 | `--quiet` chiqish kodlari: muvaffaqiyat, noto'g'ri token (4), `--hub` yo'q (2), hub'ga yetib bo'lmaydi (3), `--no-meshagent` (0) | har holatda kod jadvaldagidek; muvaffaqiyatda chiqish bo'sh, xatoda faqat xato satri; token hech qayerda chiqmaydi | pending | |
| 16 | Dastur taqiqi (`os.blockAppInstall`) amalda: paket `Downloads`da va `%ProgramFiles%` ostida | `Downloads`dagi `setup.cmd` bloklanadi; `%ProgramFiles%` ostidagisi ishlaydi; MeshAgent vaqtinchalik `.exe` ishga tushadimi (yo'q bo'lsa — topilma, kod 5) | pending | |
| 17 | Ikkinchi bino MeshCentral domeniga bog'lanmagan: shu bino tokeni bilan | `409 mesh_domain_required`, setup kodi 5, xabar "hub administratoriga"; domen belgilangach ham hub o'rnatuvchi bermaydi (`mesh_domain_unsupported`, 20-qator): MeshAgent qo'lda o'rnatiladi | pending | |
| 18 | `--force` bilan tiklash (a): `uninstall.cmd` `helper.key`ni o'chirgan, Companion ro'yxatdan o'tishi qolgan; `setup.cmd` (tokenli) | `set-hub` yiqiladi, kod 6, xabar `--force`ni aytadi; panelda eski qurilmani chiqarib `setup.cmd ... --force`: yangi qurilma, helper o'rnatildi, kod 0 | pending | |
| 19 | `--force` bilan tiklash (b): qurilma panelda chiqarilgan, `helper.key` qolgan; avval `--force`siz, keyin `--force` | `--force`siz: `409 conflict`, kod 4, xabar `--force`ni aytadi; `--force` bilan: kalit almashadi, yangi qurilma, kod 0 | pending | |
| 20 | Binoning o'z MeshCentral domeni (default bo'lmagan) belgilangan; shu bino tokeni bilan | `409 mesh_domain_unsupported`, setup kodi 5, "qo'lda o'rnating" xabari; yuklash va `mesh.agent_installer` audit yo'q | pending | |
| 21 | AppLocker (`os.blockAppInstall`) amalda: paket `%ProgramFiles%` ostida, MeshAgent o'rnatuvchisi paket ichidagi `meshagent-*` papkadan ishga tushadi | o'rnatuvchi AppLocker tomonidan bloklanmaydi (event 8002/8004 yo'q), o'rnatishdan keyin papka o'chirilgan; bloklansa — topilma, kod 5 | pending | |
| 22 | Avto-bog'lash faqat bino guruhida: shu binoning guruhidan tashqari boshqa guruhda (xuddi shu domen) bir xil nomli onlayn tugun | tashqi guruhdagi tugun nomzod emas: faqat o'z guruhidagi tugun bog'lanadi; o'z guruhida tugun bo'lmasa `mesh_node_not_found` | pending | |
| 23 | `--quiet` bilan tashqi buyruq xatosi (masalan noto'g'ri `--ca` fayl mazmuni: `certutil` xatosi) | GPO jurnalida `certutil` stderr'ining oxirgi qatorlari ko'rinadi, kod 3 | pending | |
