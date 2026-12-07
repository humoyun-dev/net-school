# NetSchool — to'liq amalga oshirish yo'l xaritasi

**Spec:** [docs/architecture/NETSCHOOL_ARCHITECTURE_v1.md](../../architecture/NETSCHOOL_ARCHITECTURE_v1.md)

Bu hujjat butun loyihani **mustaqil sub-planlarga** bo'ladi. Har sub-plan o'zi ishlaydigan, testlangan natija beradi va o'z navbatida alohida batafsil plan fayli sifatida yoziladi (`2026-..-<id>-<nom>.md`). Batafsil plan faqat oldingi sub-plan tugagach yoziladi: masalan, P0b rejasi P0a'da real MeshCentral protokoli bilan ishlagan adapterdan olingan faktlarga tayanadi.

Hozir batafsil yozilgan: **P0a** → [2026-10-27-p0a-foundation-meshcentral-adapter.md](2026-10-27-p0a-foundation-meshcentral-adapter.md).

## Umumiy cheklovlar (barcha sub-planlar uchun)

- MeshCentral: `infra/meshcentral/upstream` submodule, pin `adce1ec488dc884ce947ea4e4808e6a520609b17` (1.3.1); `upstream/` tahrirlanmaydi, patch → alohida `meshcentral-fork` (§5.3).
- MeshCentral protokolini faqat `packages/meshcentral-adapter` biladi; MeshCentral DB jadvallari o'qilmaydi/yozilmaydi (§5.1).
- `packages/domain` MeshCentral, Electron, Nest yoki SQL klientni import qilmaydi (§12).
- TLS tekshiruvi o'chirilmaydi (`rejectUnauthorized: false` taqiqlangan) (§5.1).
- Teacher API'da arbitrary shell/script yo'q (§9).
- Har business recordda `organization_id`, kerakli joyda `site_id` (§8).
- Media kadrlari DB/outbox/auditga yozilmaydi (§11).
- Private key'lar repoda bo'lmaydi; `meshcentral-data/` ignor qilingan.
- **Markaziy universitet boshqaruvi majburiy** (spec §7.1, [ADR 0007](../../adr/0007-central-university-management.md)): markazdan o'chirish/qayta yuklash/yoqish, admin huquqi bilan dastur o'rnatish/o'chirish, talaba dastur o'rnata/o'chira va oboini o'zgartira olmasligi, markaziy IT adminning barcha kompyuterlardagi to'liq texnik huquqi. Hech bir sub-plan bularni ixtiyoriy qilmaydi; ular qo'llab-quvvatlanadigan har OS'da sinovdan o'tmaguncha release yo'q.

## Bosqichlar va sub-planlar

### 0-bosqich — integratsiya va OS PoC

| ID | Sub-plan | Natija (deliverable) | Bog'liq |
|---|---|---|---|
| **P0a** | Monorepo poydevori + MeshCentral adapter | pnpm/TS/vitest monorepo; `domain` port; `contracts` capability schema; adapter: TLS-tekshiruvli persistent WS klient, correlation/timeout/reconnect, inventory, events, scoped principal grant/revoke; real MeshCentral'ga qarshi contract testlar | — |
| **P0b** | Remote session broker + gateway PoC | Bir martalik ticket → HttpOnly gateway cookie; MeshCentral HTTP/WS reverse proxy (faqat ruxsatli yo'llar); sessiyaga qisqa umrli principal (1 node, view/control rights); revoke faol WS'ni uzadi. §5.2 "Majburiy PoC" bandlari test sifatida. **Qaror nuqtasi:** gateway qamray olmaydigan endpoint topilsa → fork patch/plugin ADR. **Holat: bajarildi** ([reja](2026-10-27-p0b-session-gateway.md), [ADR 0003](../../adr/0003-session-gateway.md)); qaror nuqtasi: fork patch shart emas | P0a |
| **P0c** | OS PoC va release lock | Windows, macOS, Linux X11, Linux Wayland'da enrollment → inventory → view → control → revoke runbook va natijalari; to'ldirilgan capability matrix (`docs/poc/capability-matrix.md`); risklar ro'yxati; `upstream.lock.json` da image digest + agent manifest; offline agent cache **Holat: Windows x64 bajarildi** ([ADR 0012](../../adr/0012-windows-poc-results.md)); macOS/Linux/ARM64 mashina yo'qligi uchun `not_tested`; kuchli bloklash (Win, Vazifalar menejeri, Ctrl+Alt+Del) va hub'dan WoL — alohida rejalar | P0b |

Qabul: P0c'da har OS natijasi qayd etilgan; hech qaysi OS sinovsiz "qo'llanadi" deb belgilanmagan.

### 1-bosqich — sinf uchun MVP

| ID | Sub-plan | Natija | Bog'liq |
|---|---|---|---|
| **P1a** | School hub skeleti | `apps/api` NestJS modular monolith; PostgreSQL + Drizzle migratsiyalar; `infra/compose/` (gateway, api, meshcentral, postgres — MeshCentral uchun alohida DB/user §4); Identity & Access (SchoolAdmin/Teacher/ITSupport/Student), Organization (organizations/sites/rooms), audit_events; offline login. **Holat: bajarildi** ([reja](2026-10-28-p1a-school-hub-skeleton.md), [ADR 0004](../../adr/0004-school-hub-api.md)); gateway alohida servis bo'lmadi: P1d'da API jarayonida, compose'da 8444 port ([ADR 0008](../../adr/0008-remote-sessions.md)) | P0a |
| **P1b** | Devices va enrollment | `POST /api/v1/enrollments`, `/claim` (bir martalik token + qurilmada yaratilgan public key); `mesh_bindings` unique `(mesh_instance_id, mesh_domain_id, mesh_node_id)`; admin tasdiqlaydigan Companion↔MeshAgent bog'lash; device_capabilities; heartbeat freshness (10 s, 30 s'da stale). **Holat: bajarildi** ([reja](2026-10-28-p1b-devices-enrollment.md), [ADR 0005](../../adr/0005-devices-enrollment.md)); P0c'dan oldin bajarildi — capability faqat qurilma hisoboti, hech bir OS sertifikatlanmagan; compose'da MeshCentral ulanishi P1d'da bajarildi | P1a, P0c |
| **P1c** | Lessons, commands, outbox, events | Dars lifecycle, xonada bitta active lesson (partial unique); commands/command_targets/receipts; `pending→sent→acknowledged→succeeded|failed|expired|cancelled`; outbox worker; `Idempotency-Key`; `GET /api/v1/events` (snapshot + cursor); barqaror error kodlari (`403 scope_denied`, `409 control_busy`, `409 capability_unavailable`, `503 device_offline`). **Holat: bajarildi** ([reja](2026-10-28-p1c-lessons-commands.md), [ADR 0006](../../adr/0006-lessons-commands.md)); `control_busy` P1d'ga o'tdi (control lease bilan) | P1b |
| **P1d** | Remote sessions (mahsulot) | P0b broker'ni API'ga ulash: `POST /lessons/{id}/remote-sessions`, `DELETE /remote-sessions/{id}`; control lease 30 s / 10 s renewal, monoton fencing; end-lesson revoke; startup reconciliation. **Holat: bajarildi** ([reja](2026-10-30-p1d-remote-sessions.md), [ADR 0008](../../adr/0008-remote-sessions.md)); gateway API jarayonida, MeshCentral compose'ga ulandi (service account, qat'iy api IP); majburan olib qo'yish (takeover), it_support sessiyalari, gateway auditi, bir nechta API replikasi va real agent tekshiruvlari (P0c) kiritilmagan | P1c, P0b |
| **P1e** | Companion (student, Electron) | Enrollment klienti (fail-closed TLS), WS kanal, heartbeat, binary JPEG miniaturalar (320–480 px, 1–2 fps), soft overlay (120 s lease, monotonic timer, rebootda eskirgan policy qaytmaydi), help/message, SQLite cache; renderer sandbox + contextIsolation. **Holat: bajarildi** ([reja](2026-11-02-p1e-companion.md), [ADR 0009](../../adr/0009-companion.md)); buyruqlar long-poll'da, WS faqat miniaturalar uchun; qurilma kaliti mashina bo'yicha (admin `enroll`); help matnsiz; miniaturalarni teacher setkasiga uzatish (WS fan-out) P1f'da; installer/avtoishga tushirish P2e, kalit Helper'ga P2d'da, Wayland miniaturasi P0c'da | P1c |
| **P1f** | Teacher web panel | `apps/web` React+Vite: sinf setkasi (30 tile, latest-frame), dars boshqaruvi, buyruqlar va har device natijasi, remote viewer iframe (`packages/remote-viewer`), uz/ru/en; `apps/desktop` Electron qobig'i **Holat: bajarildi** ([reja](2026-11-02-p1f-web-panel.md), [ADR 0011](../../adr/0011-web-panel.md)); IT admin quvvat sahifasi qo'shildi; o'qituvchi miniaturalari WS oqimi bilan; viewer iframe gateway `frame-ancestors` bilan; `apps/desktop` va admin boshqaruv sahifalari alohida rejaga ajratildi | P1d, P1e |
| **P1f2** | IT admin sahifalari | Panelda binolar/xonalar, foydalanuvchilar/rollar, kompyuterlar, enrollment tokenlari, MeshCentral bog'lash, audit jurnali. **Holat: bajarildi** ([dizayn](../specs/2026-11-24-p1f2-admin-pages-design.md), [reja](2026-12-08-p1f2-admin-pages.md), [ADR 0017](../../adr/0017-admin-pages.md)); haqiqiy MeshAgent bilan qo'lda sinov qilinmagan | P1f |
| **P1f3** | Desktop qobig'i | `apps/desktop` Electron qobig'i (panelni fail-closed TLS bilan ochadi); tray va ekran ulashish P2a bilan | P1f, P2a |
| **P1h** | Markaziy quvvat boshqaruvi (**majburiy**) | Adapter `requestPowerAction` (o'chirish, qayta yuklash, uxlatish) va Wake-on-LAN (shu segmentdagi yoqiq agent orqali); qurilma / xona / bino / butun universitet bo'yicha, darhol yoki jadval bilan; P1c buyruq modeli ustida (har qurilma natijasi, `Idempotency-Key`, outbox, audit), javobi yo'qolsa `unknown` + reconcile; ommaviy amal qurilma sonini ko'rsatib tasdiq so'raydi; rollar: markaziy IT admin (butun tashkilot) va site IT admini; o'qituvchida bu huquq yo'q. **Holat: bajarildi** ([reja](2026-11-02-p1h-power-management.md), [ADR 0010](../../adr/0010-power-management.md)); site `it_support` ham o'z binosida quvvat huquqiga ega; natija kuzatuv bilan (MeshCentral `ok` bajarildi degani emas), muddatda aniqlanmasa `unknown`; haqiqiy agent sinovi P0c'da; UI P1f'da | P1d |
| **P1g** | MVP qabul e2e | `tests/e2e`: §15.1 qabul mezonlari (quyida) **Holat: bajarildi** ([reja](2026-12-04-p1g-mvp-acceptance.md), [ADR 0016](../../adr/0016-mvp-acceptance.md)); haqiqiy MeshAgent'siz; muvaffaqiyatli Wake-on-LAN isbotlanmagan | P1f, P1h |

P1 qabul (§15.1): markaziy IT admin butun universitet yoki tanlangan bino/xona kompyuterlarini o'chira, qayta yuklay va (WoL qo'llasa) yoqa oladi, har qurilma natijasi ko'rinadi; boshqa xona/maktab qurilmasiga kirish rad; view-only'da klaviatura ishlamaydi; bitta device'da ikki teacher control lease ololmaydi; end-lesson faol controlni belgilangan muddatda uzadi; server o'chsa overlay cheksiz qolmaydi; agent reboot/reconnectdan keyin eskirgan lock qaytmaydi.

### 2-bosqich — o'qitish jarayoni va policy

| ID | Sub-plan | Natija |
|---|---|---|
| P2a | Media SFU | Self-hosted LiveKit; Teacher Show / student presentation; room token publish/subscribe rollari; alohida revoke; UDP cheklanganda fallback |
| P2b | Assignments | StoragePort (pilotda lokal volume), xavfsiz nom/yo'l, kvota, checksum, retry. **Holat (2026-12-08): kod bajarildi** ([dizayn](../specs/2026-12-08-p2b-assignments-design.md), [reja](2026-12-08-p2b-assignments.md), [ADR 0019](../../adr/0019-lesson-files.md)); haqiqiy kompyuterda sinalmagan |
| P2c | Policy | School baseline + lesson policy qatlamlari; immutable versiyalar, desired/applied/ack; managed browser extension. **Holat (2026-11-12): kod bajarildi** ([dizayn](../specs/2026-11-12-p2c-policy-design.md), [reja](2026-11-12-p2c-policy.md), [ADR 0015](../../adr/0015-policy.md)): bazaviy (tashkilot/site) va dars qatlamlari, If-Match'li immutable versiyalar, Companion va Helper receipt'lari, Helper Chrome/Edge siyosatlari va drift, native messaging host, MV3 extension, panel. **Kutilmoqda:** extension'ni do'konga unlisted chiqarish va qo'lda qabul sinovi ([runbook](../../poc/results/windows-x64-2026-11-12-policy-manual.md)) |
| P2d | OS helper (Go) — **har kompyuterda majburiy** | Windows service / macOS daemon / Linux systemd (SYSTEM/root); ACL'li pipe/socket, versiyalangan allowlist; talaba to'xtata/o'chira olmaydi; P2g va P2h shu helper orqali. **P2d0** (Companion ichidagi kuchli bloklash, [reja](2026-11-05-p2d0-hard-lock.md)) qisman bajarildi: hook ishlaydi, siyosat SYSTEM talab qiladi ([ADR 0013](../../adr/0013-windows-hard-lock-results.md)). Egasi talablari: Ctrl+Alt+Del bloklashda umuman ishlamasin, bloklashda dastur ochilmasin, Companion'ni helper SYSTEM tokeni bilan ishga tushiradi va o'quvchi yopa olmaydi. **P2d1** (Windows SYSTEM helper, [reja](2026-11-09-p2d1-windows-helper.md), [ADR 0014](../../adr/0014-windows-helper.md)): kod bajarildi (xizmat, SYSTEM guard hook'i, siyosat, process guard, Keyboard Filter, MeshAgent kuzatuvi, o'rnatish; hub helper holatidan haqiqiy overlay darajasini va `classroom.sas_block`ni hisoblaydi); **qo'lda qabul sinovi egasini kutmoqda** ([runbook](../../poc/results/windows-x64-2026-11-11-helper-manual.md)). Pro/Home'da Ctrl+Alt+Del: Education yoki P2d2 kernel drayveri (egasi qarori). macOS/Linux helper'lari keyin |
| P2e | Installer va update | Signed installer (Windows), notarization (macOS), Linux paketlar; MeshAgent + Companion + OS Helper birga va majburiy, macOS'da MDM'ga ro'yxatdan o'tish; mos server/agent/Companion/helper manifest; rollback; uninstall faqat IT admin ruxsati bilan va fayllarni buzmaydi; o'rnatish yo'riqnomasida BIOS/UEFI paroli, yuklash tartibini qulflash, disk shifrlash |
| P2g | Markaziy dastur o'rnatish (**majburiy**) | Markaziy dastur katalogi: faqat imzolangan/checksum'li paketlar (Windows MSI/winget, macOS pkg MDM bilan, Linux deb/rpm), hub'da oflayn kesh; admin huquqida o'rnatish, yangilash, o'chirish — qurilmadan butun universitetgacha, bosqichma-bosqich rollout, har qurilma natijasi va rollback; audit. **Holat (2026-12-08): Windows MSI uchun kod bajarildi** ([dizayn](../specs/2026-12-08-p2g-software-design.md), [reja](2026-12-08-p2g-software.md), [ADR 0018](../../adr/0018-software-distribution.md)); avtomatik rollback yo'q: MSI odatda eski versiyani ustiga o'rnatmaydi, shuning uchun avval yangisini o'chirib (yangi paket bilan), keyin eskisini tarqatish kerak. **Kutilmoqda:** Windows'da [qo'lda sinov](../../poc/results/windows-x64-software-manual.md); macOS/Linux | P2d |
| P2h | Majburiy OS cheklovlari (**majburiy**) | Universitet bazaviy siyosati (o'qituvchi bekor qila olmaydi): talaba standart foydalanuvchi; dastur o'rnatish va o'chirish taqiqlangan (Windows AppLocker/WDAC + siyosat, macOS MDM profil, Linux polkit); oboi va desktop sozlamalari qulflangan (Windows registry siyosati, macOS MDM profil, Linux dconf lock); versiyalangan siyosat, desired/applied/ack (P2c); Helper davriy tekshiradi, drift topilsa qayta qo'llaydi va audit qiladi; oflayn ham oxirgi siyosat saqlanadi | P2c, P2d |
| P2f | Load va real sinf | 30 endpoint bir dars, 60 stress; universitet miqyosi (barcha kompyuterlar soni bo'yicha: inventar, ommaviy quvvat va o'rnatish rollout'i); §11 maqsadlari: miniatura p95 ≤2 s, command ack p95 ≤1 s, LAN input p95 ≤250 ms, reconcile ≤30 s |

### 3-bosqich — mobil, ChromeOS, ko'p maktab

P3a Android/iOS/iPadOS native participant PoC → capability; P3b ChromeOS managed extension; P3c ko'p kampus: universitet bitta markaziy hub bilan boshqariladi (ADR 0007); bir nechta kampus/hub va cloud eventual sync — kengaytma (har site bitta authoritative writer).

## Bajarish tartibi

P0a → P0b → P0c → P1a (P0a'dan keyin P0b/P0c bilan parallel boshlash mumkin) → P1b → P1c → P1d ∥ P1e → P1h → P1f → P1g → 2-bosqich (avval majburiy markaziy boshqaruv: P2c → P2d → P2g ∥ P2h, keyin P2a, P2b, P2e, P2f).

**Release sharti:** P1h, P2d, P2e, P2g va P2h (spec §7.1) qo'llab-quvvatlanadigan har OS'da qabul testidan o'tmaguncha hech qaysi versiya release qilinmaydi.

Har sub-plan tugashida: testlar yashil, `docs/adr/` da yangi qarorlar, keyingi sub-planning batafsil rejasi yoziladi.
