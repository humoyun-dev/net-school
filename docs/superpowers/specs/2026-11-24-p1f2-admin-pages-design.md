# P1f2 — IT admin boshqaruv sahifalari

Sana: 2026-11-24. Holat: dizayn, egasi tasdig'ini kutmoqda.
Asos: yo'l xaritasi P1f2 qatori; ADR 0004 (hub API), 0005 (enrollment), 0011 (web panel, "Cheklovlar"); spec §6, §8.

Egasi qarori: P1f2 = **faqat IT admin sahifalari**. `apps/desktop` Electron qobig'i alohida, keyingi rejaga
ko'chiriladi (spec §5 qobiqdan tray va ekran ulashishni kutadi; ekran ulashish P2a bilan keladi).
Qolgan joylarda egasi "tavsiyang bo'yicha" dedi — "**Mening qarorim**" deb belgilangan joylar egasi bilan
kelishilmagan va o'qishda tekshirilishi kerak.

**Asos branch (mening qarorim):** ish `main`dan (`feat/p1f2-admin`) boshlanadi. P2c (PR #18) hali merge
qilinmagan; u merge bo'lgach branch `main`ga rebase qilinadi va P2c qo'shgan narsalar (siyosat havolasi
"Boshqaruv"da, `policy.*` audit guruhi, ADR 0015) shu vaqtda hisobga olinadi. Ziddiyat kutiladigan fayllar:
`authorize.ts`, `shell.tsx`, `app.tsx`, `strings.ts`, contracts index. ADR raqami rebase paytida aniqlanadi
(P2c 0015 ni oladi → bu 0016).

## 1. Maqsad va nima uchun

Panelda hozir (`main`da) faqat o'qituvchi sinfi va quvvat sahifalari bor (siyosat sahifasi P2c branch'ida). Bino, xona, foydalanuvchi, rol,
kompyuterni ro'yxatdan o'tkazish va MeshCentral bog'lash API'da tayyor (ADR 0011), lekin IT admin ularni faqat
`curl` yoki `netschool-admin` CLI bilan qila oladi. Pilot uchun bu eng katta to'siq: universitetni ishga
tushirayotgan IT admin hub'ni brauzerdan to'liq sozlay olishi kerak.

**Muvaffaqiyat:** yangi o'rnatilgan hub'da (faqat `bootstrap` qilingan org admin bor) IT admin brauzerdan,
API yoki CLI'ga tegmasdan: bino va xonalar yaratadi → o'qituvchi va bino adminlarini qo'shadi, xonaga
biriktiradi → xona uchun 30 ta token chiqarib, kompyuterlarni ro'yxatdan o'tkazadi → ularni MeshAgent bilan
bog'laydi → kim nima qilganini audit jurnalida ko'radi. Parolini unutgan o'qituvchiga yangi bir martalik parol
beradi.

## 2. Maqsadlar, maqsad emas, anti-maqsadlar

**Maqsadlar**
- Panelda to'rtta yangi sahifa: **Binolar va xonalar**, **Foydalanuvchilar**, **Kompyuterlar**, **Audit**.
- API bo'shliqlarini to'ldirish (§5): xona o'qituvchilarini o'qish, bino nomini o'zgartirish, bino MeshCentral
  domenini o'qish, admin tomonidan parol tiklash, ko'p token bir yo'la chiqarish, audit filtrlari va aktyor nomi.
- Hammasi uz/ru/en; mavjud UI komponentlari (`src/ui`) va uslub.
- Ruxsatlar faqat mavjud `authorize` qoidalari bo'yicha; UI faqat yashiradi, haqiqiy tekshiruv serverda.

**Maqsad emas**
- `apps/desktop` Electron qobig'i (alohida reja).
- Xona yoki binoni o'chirish. Ularga dars, qurilma, quvvat jadvali, siyosat va audit bog'langan; o'chirish
  semantikasi (arxivlash) alohida qaror talab qiladi. **Mening qarorim.**
- Foydalanuvchini butunlay o'chirish — faqat o'chirib qo'yish (`disabled`), mavjud API kabi.
- MeshAgent installer'ni paneldan yuklab olish — CLI `mesh-agent-installer`da qoladi. **Mening qarorim**
  (installer MeshCentral'dan generatsiya qilinadi, katta fayl va alohida ruxsat masalasi).
- Talaba (`student`) hisoblarini boshqarish: rol sxemada bor, lekin hech qayerda ishlatilmaydi.
- Ko'p martalik "xona tokeni" (§4.3 Approaches).
- Foydalanuvchilarni CSV'dan ommaviy import qilish.

**Anti-maqsadlar**
- Panel serverdan ko'p narsa ko'rsatishi yoki qilishi: UI tugmasini yashirish ruxsat chegarasi emas.
- Token yoki bir martalik parolning DB'da, audit'da, log'da yoki brauzer xotirasida (localStorage) ochiq
  saqlanishi. Ular faqat yaratilgan javobda bir marta qaytadi.
- Oxirgi org adminni o'chirib qo'yish yoki rolini olish orqali hub'ni egasiz qoldirish (API allaqachon
  `409` beradi; UI buni tushunarli xabar bilan ko'rsatadi).
- Bino admini o'z binosidan tashqaridagi foydalanuvchi, xona yoki kompyuterni ko'rishi.

## 3. Kim nimani ko'radi

Ruxsatlar `packages/domain/src/access/authorize.ts` dan; o'zgartirilmaydi.

| Sahifa | Org admin (`school_admin`, site null) | Bino admini (`school_admin` site) | `it_support` (site) | `teacher` |
|---|---|---|---|---|
| Binolar va xonalar | hamma bino: yaratish, nom, xonalar, MeshCentral domeni | o'z binosi: xona yaratish/nom, o'qituvchi biriktirish | ko'rmaydi | ko'rmaydi |
| Foydalanuvchilar | hamma; har qanday rol | o'z binosidagilar; `school_admin`dan boshqa rol | ko'rmaydi | ko'rmaydi |
| Kompyuterlar | hamma bino | o'z binosi: token, xonaga ko'chirish, MeshAgent bog'lash, chiqarish | o'z binosi: faqat ro'yxat va token | ko'rmaydi |
| Audit | butun tashkilot yoki bino filtri | faqat o'z binosi | ko'rmaydi | ko'rmaydi |

`it_support`da `user.read`, `room.read` bor, lekin boshqaruv yo'q; unga Foydalanuvchilar va Xonalar sahifasini
ko'rsatish foyda bermaydi. **Mening qarorim.**

Navigatsiya: mavjud "Boshqaruv" bo'limiga (quvvat yonida; P2c merge bo'lgach siyosat ham) to'rtta havola,
faqat ruxsati bor rolga.
Bir nechta binoga ruxsati bor foydalanuvchi uchun har sahifada bino tanlagich (org admin uchun birinchi bino
default; Audit'da "Hammasi" varianti faqat org adminda).

## 4. Approaches

### 4.1. Qayerda quriladi

- **A — mavjud `apps/web` ichida + kichik API to'ldirishlar (tanlandi).** Login, sessiya, i18n, UI komponentlari,
  e2e infratuzilmasi qayta ishlatiladi; API bo'shliqlari kichik va ADR 0011 allaqachon sanab o'tgan.
- B — faqat UI, API'ga tegmasdan. Tezroq, lekin parol tiklash CLI'da qoladi, xona o'qituvchilarini ko'rsatib
  bo'lmaydi, bino domeni ko'rinmaydi — pilot maqsadi bajarilmaydi.
- C — alohida admin ilovasi. Auth/i18n takrorlanadi, foyda yo'q.

Egasi "tavsiyang bo'yicha" dedi; A tanlandi.

### 4.2. Desktop qobig'i

Egasi qarori: P1f2'dan chiqarildi, yo'l xaritasida alohida qator bo'ladi.

### 4.3. Ko'p kompyuterni ro'yxatdan o'tkazish

Enrollment tokeni bir martalik (ADR 0005). 30 kompyuterli xona = 30 token.

- **Bir yo'la N ta bir martalik token (tanlandi, mening qarorim).** Bitta so'rov, bitta tranzaksiya; tokenlar
  javobda bir marta ko'rsatiladi; panel ularni ro'yxat, nusxa va CSV qilib beradi. Har token baribir bitta
  kompyuter, sizib chiqsa faqat bitta qurilma ro'yxatdan o'tadi va u panelda ko'rinadi.
- Ko'p martalik xona tokeni (N marta, muddatgacha). Qulayroq, lekin sizib chiqqan token muddati tugaguncha
  istalgan qurilmani xonaga kiritadi; ADR 0005 xavfsizlik modelini o'zgartiradi. Rad etildi.
- UI'da 30 marta `POST /enrollments` chaqirish. API o'zgarmaydi, lekin yarmida xato bo'lsa qisman natija,
  30 ta alohida audit yozuvi va 30 ta so'rov. Rad etildi.

## 5. API o'zgarishlari

Hammasi `packages/contracts` (zod) + `apps/api`; mavjud naqsh: `Access.require`, `AuditWriter`, `ApiError`,
`parseBody`. Yangi DB jadvali yo'q; migratsiya kerak emas (faqat so'rovlar).

1. **Xona o'qituvchilari:** `GET /api/v1/rooms/:roomId/teachers` → `[{ userId, username, displayName }]`.
   Ruxsat: `room.assign_teacher` (faqat biriktira oladigan ko'radi). `room_memberships` + `users` join.
2. **Bino nomi:** `PATCH /api/v1/sites/:siteId` `{ name }`. Yangi `site.update` action domain'ga qo'shiladi —
   faqat org admin (hech qaysi site to'plamida yo'q). Audit `site.update`. Unique nom → `409`.
3. **Bino MeshCentral domeni ko'rinishi:** `siteSchema`ga `meshDomainId: string | null` qo'shiladi
   (`GET /sites` javobida). Faqat qo'shimcha maydon, mavjud iste'molchilar buzilmaydi.
4. **Admin parol tiklashi:** `POST /api/v1/users/:userId/password-reset` → `{ password }` (bir martalik, CLI'dagi
   `oneTimePassword()` bilan bir xil generator). Qiladi: yangi hash, `mustChangePassword=true`,
   `failedLoginCount=0`, `lockedUntil=null`, barcha sessiyalar bekor. **O'chirilgan hisobni yoqmaydi** (CLI'dan
   farqli: CLI oflayn favqulodda tiklash). Ruxsat: `setDisabled` bilan bir xil — foydalanuvchining hamma rolini
   olib tashlay oladigan aktor. O'z parolini bu yo'l bilan tiklash `409` (o'zi uchun `/auth/password` bor).
   Audit `auth.password_reset`, `details: { via: 'panel' }`; parol audit'ga yozilmaydi. Javob
   `Cache-Control: no-store`.
5. **Ko'p token:** `POST /api/v1/enrollments/batch` `{ siteId, roomId?, count: 1..60, expiresInMinutes? }`
   → `{ enrollments: [Enrollment & { token }] }`. Bitta tranzaksiya, ruxsat va xona tekshiruvi `create` bilan
   bir xil; audit — bitta `enrollment.create_batch` yozuvi (`count`, `roomId`, `expiresAt`, enrollment id'lari).
   Default muddat 1440 daqiqa (bir ish kuni; bitta tokenning 60 daqiqasidan uzun, chunki 30 kompyuterni aylanish
   vaqt oladi). **Mening qarorim:** yuqori chegara 60 (spec §P2f stress soni).
   Javob `Cache-Control: no-store`. Mavjud `POST /enrollments` o'zgarmaydi.
6. **Audit:** `auditQuerySchema`ga `actorUserId?: uuid` va `action?: string` (aniq moslik yoki `prefix.*`
   ko'rinishi, masalan `power.*`) qo'shiladi. Javobdagi har yozuvga `actorName: string | null`
   (`users.displayName` left join; tizim yoki qurilma amali uchun null).

7. **`409` sabablari (mening qarorim):** hozir barcha `409` bir xil `conflict` kodi va faqat inglizcha matn
   bilan farqlanadi. Matnga tayanish mo'rt, yangi kodlar esa umumiy kod ro'yxatini shishiradi. Shuning uchun
   `errorEnvelopeSchema.error`ga ixtiyoriy `reason` qo'shiladi; contracts'da `CONFLICT_REASONS` ro'yxati:
   `last_org_admin`, `self_action`, `name_taken`, `username_taken`, `role_exists`, `site_has_bound_devices`,
   `mesh_domain_taken`, `not_a_teacher`, `enrollment_not_pending`, `device_bound_elsewhere`,
   `mesh_node_not_found`. `ApiError` ixtiyoriy `reason` oladi; mavjud `throw new ApiError('conflict', ...)`
   joylari (panel ko'rsatadiganlari) sabab bilan to'ldiriladi. Kod `conflict` qoladi — mavjud klientlar buzilmaydi.
   Panel `error.conflict.<reason>` tarjimasini ko'rsatadi, sabab yo'q bo'lsa umumiy `error.conflict`.
8. **Foydalanuvchi amallari auditida bino (mening qarorim):** hozir `user.create`, `role.assign`,
   `role.remove`, `user.disable`/`user.enable` `site_id`siz yoziladi, shu sabab bino admini ularni audit'da
   ko'rmaydi. Yangi qoida: `role.assign`/`role.remove` — rolning `siteId`si; `user.create` — rollardagi har
   alohida bino uchun bittadan yozuv (org rol bo'lsa `site_id = null` yozuv); `user.disable`/`user.enable`/
   `auth.password_reset` — foydalanuvchi rollaridagi har alohida bino uchun bittadan yozuv (rolsiz yoki org
   rolida — `null`). Bitta `correlationId` ostida. Bino admini shunda o'z binosiga tegadigan har amalni ko'radi.

Yangi endpoint'lar ADR 0004/0005 dagi xato kodlarini ishlatadi; yangi kod yo'q (faqat §5.7 `reason`).

## 6. Sahifalar

Umumiy: har sahifa ro'yxat + amal tugmalari; yaratish/tahrir dialogda; muvaffaqiyatsiz so'rov xatosi dialogda
ko'rsatiladi (`409` matnlari tarjima qilinadi). Xavfli amallar (o'chirib qo'yish, kompyuterni chiqarish, rolni
olish) tasdiq dialogi bilan. Ma'lumotlar har amal so'ng qayta yuklanadi (realtime emas).

### 6.1. Binolar va xonalar (`/admin/sites`)

```
┌ Binolar ───────────┐  ┌ Bosh bino ─────────────────────── [Nomini o'zgartirish] ┐
│ ▸ Bosh bino        │  │ MeshCentral domeni: main   [O'zgartirish] (faqat org)  │
│   2-bino           │  │                                                        │
│ [+ Bino]  (org)    │  │ Xonalar                                    [+ Xona]   │
└────────────────────┘  │ 101-xona   O'qituvchilar: A. Karimov, B. Ergasheva  ⋯  │
                        │ 102-xona   O'qituvchilar: —                         ⋯  │
                        └────────────────────────────────────────────────────────┘
```
- Xona `⋯`: nomini o'zgartirish; o'qituvchilarni boshqarish (bino `teacher` rolidagi foydalanuvchilardan
  tanlash, `PUT/DELETE /rooms/:id/teachers/:userId`).
- Domen qiymati: `null` — sozlanmagan, `''` — MeshCentral default domeni (UI "default" deb ko'rsatadi).
- Domen o'zgartirish bog'langan qurilma bo'lsa `409` — matn: "Avval bu binodagi kompyuterlarni MeshAgent'dan
  ajrating".

### 6.2. Foydalanuvchilar (`/admin/users`)

```
Bino: [Hammasi ▾]     Qidirish: [______]                              [+ Foydalanuvchi]
Ism              Login       Rollar                          Holat
A. Karimov       akarimov    O'qituvchi · Bosh bino          Faol             ⋯
IT Bo'limi       itadmin     Admin · Butun universitet       Faol             ⋯
S. Tursunov      stursunov   IT · 2-bino                     O'chirilgan      ⋯
```
- **Yaratish:** ism, login, rollar (rol + bino; org admin "Butun universitet" ham tanlay oladi).
  Parolni admin kiritmaydi: panel 16 belgili tasodifiy parol yaratadi (`crypto.getRandomValues`), so'rovda
  yuboradi va yaratilgandan keyin **bir marta** ko'rsatadi (nusxa tugmasi, "faqat hozir ko'rinadi" ogohlantirish).
  API'da `mustChangePassword=true` allaqachon. **Mening qarorim** (admin parol o'ylab topmaydi, zaif parol yo'q).
- `⋯`: rol qo'shish/olish; parolni tiklash (§5.4, natija bir marta ko'rsatiladi); o'chirib qo'yish/yoqish.
- Qidirish klient tomonda (ism/login bo'yicha); ro'yxat pagination'siz (universitet hajmida yuzlab yozuv).
- Bino admini faqat `?siteId=` bilan ro'yxat oladi (API shuni talab qiladi).
- Org admin uchun default **"Hammasi"** (`GET /users` `siteId`siz — API allaqachon ruxsat beradi). Aks holda
  org adminlar (rol binosiz) va barcha roli olingan foydalanuvchilar hech bir bino ro'yxatida chiqmaydi va
  ularni tiklash/o'chirish imkoni yo'qoladi. "Hammasi"da rollar to'liq; bino filtri tanlanganda API faqat
  shu binodagi rollarni qaytaradi — UI buni "shu binodagi rollar" deb belgilaydi. Bino admini uchun selektor
  faqat o'z binolari.

### 6.3. Kompyuterlar (`/admin/devices`)

```
Bino: [Bosh bino ▾]  Xona: [Hammasi ▾]                    [Ro'yxatdan o'tkazish tokenlari]
Kompyuter     Xona       Companion   MeshAgent          
PC-101-01     101-xona   ● onlayn    ● bog'langan        ⋯
PC-101-02     101-xona   ● onlayn    ○ bog'lanmagan  [Bog'lash]
PC-XYZ        —          ○ eskirgan  ● bog'langan        ⋯
```
- `⋯`: xonaga ko'chirish (`PUT /devices/:id/room`), MeshAgent'dan ajratish, chiqarish (retire, tasdiq bilan).
- **Bog'lash:** dialog binoning MeshCentral node'larini ko'rsatadi (`GET /sites/:id/mesh-nodes`), allaqachon
  bog'langanlari o'chirilgan; hostname mos kelgan node yuqorida va belgilangan. Admin tanlaydi va tasdiqlaydi
  (avtomatik bog'lash yo'q — spec §6 admin tasdig'ini talab qiladi). MeshCentral ulanmagan yoki binoda domen
  yo'q bo'lsa — tushunarli xabar, tugma o'chiq.
- `it_support` faqat ro'yxat va tokenlarni ko'radi; `⋯` va Bog'lash yo'q.

**Tokenlar** (`/admin/devices/enrollments`):
```
[+ Token chiqarish]
Xona       Holat         Yaratildi       Muddati        Kompyuter
101-xona   kutilmoqda    10:02           ertaga 10:02   —            [Bekor qilish]
101-xona   ishlatilgan   10:02           —              PC-101-01
```
- **Chiqarish dialogi:** xona (ixtiyoriy), soni (1–60, default 1), muddat (1 soat / 8 soat / 24 soat).
  Natija ekrani: tokenlar ro'yxati, har biri yonida nusxa; "Hammasini nusxalash"; "CSV yuklab olish"
  (`token,room,expiresAt` — brauzerda yaratiladi, serverga qaytmaydi). Har token uchun tayyor buyruq namunasi,
  ikki qator (cmd.exe `set X=... &&` oxiriga bo'sh joy qo'shadi va claim regex'i tokenni rad etadi):
  ```
  set "NETSCHOOL_ENROLL_TOKEN=nse_..."
  enroll.cmd --hub https://<panel origin>
  ```
  (`--ca` kerak bo'lsa izoh). Qo'shimcha himoya: `apps/companion` enroll tokenni `trim()` qiladi.
  Dialog yopilgach tokenlar xotiradan tushadi va boshqa ko'rinmaydi.
- Ro'yxat `GET /sites/:id/enrollments` (oxirgi 500); bekor qilish faqat `pending`.

### 6.4. Audit (`/admin/audit`)

```
Bino: [Hammasi ▾]  Foydalanuvchi: [Hammasi ▾]  Amal: [Hammasi ▾]
Vaqt              Kim           Amal                    Obyekt             Natija
24.11 10:02:13    IT Bo'limi    Token chiqarildi (30)   101-xona           ✓
24.11 09:58:40    A. Karimov    Dars boshlandi          101-xona           ✓
24.11 09:50:02    —             Ruxsat rad etildi       site …             ✕ denied
                                                                    [Ko'proq yuklash]
```
- Cursor bilan "ko'proq yuklash" (mavjud `nextCursor`).
- Amal filtri: guruhlar (`user.*`, `role.*`, `room.*`, `site.*`, `enrollment.*`, `device.*`, `lesson.*`,
  `command.*`, `power.*`, `remote_session.*`, `mesh.*`, `auth.*`, `hub.*`; P2c merge bo'lgach `policy.*`) —
  §5.6 prefix. Ro'yxat quruvchi tomonidan kodda yoziladigan haqiqiy action nomlariga qarab tekshiriladi
  (`grep "action: '"`); `remote.*` emas — sessiya auditi `remote_session.open/close`.
- Amal nomlari tarjima qilinadi; noma'lum amal xom nomi bilan ko'rsatiladi. Qator bosilsa `details` JSON va
  `correlationId` ochiladi.
- Obyekt ustuni: ma'lum `targetType` (room, site, user, device) uchun ism, qolganida qisqa id.

## 7. Cheklovlar

- CLAUDE.md qat'iy qoidalari: TLS tekshiruvi o'chirilmaydi; har yozuvda `organization_id`; media yo'q.
- Token va bir martalik parol: faqat javob tanasida, `no-store`, React holatida dialog yopilguncha;
  log/audit/localStorage'ga tushmaydi. Testda tekshiriladi.
- `packages/domain` faqat `site.update` action bilan o'zgaradi.
- i18n: uchala tilda barcha matn (`strings.ts`), mavjud test har kalit uchala tilda borligini tekshirsa — unga mos.

## 8. Sinov

- **API unit** (`apps/api/test`, PGlite): har yangi endpoint uchun ruxsat matritsasi (org admin, bino admini
  o'z/boshqa binosi, it_support, teacher), audit yozuvi, `409` holatlari (oxirgi admin, o'zini tiklash, nom
  takrori, domen bog'langan), batch atomikligi (xona boshqa binoda → hech narsa yaratilmaydi), token/parol
  audit `details`da yo'qligi.
- **Domain unit:** `site.update` faqat org adminga.
- **Web unit** (jsdom): rolga qarab navigatsiya; token natija dialogi yopilgach tokenlar DOM'da yo'q; CSV
  tarkibi; parol dialogi.
- **Web e2e** (`pnpm test:e2e:web`): yangi hub'da org admin bino → xona → o'qituvchi yaratadi va biriktiradi →
  3 ta token chiqaradi → ikkitasi imzolangan claim bilan ishlatiladi (web e2e hozir qurilmani `seedDevice`
  bilan qo'yadi; claim so'rovi `apps/api/test/enrollments.test.ts`dagi yordamchidan e2e support'ga ko'chiriladi
  — yangi ish) → ro'yxatda
  ko'rinadi → audit'da `enrollment.create_batch` va `device.claim` ko'rinadi; o'qituvchi yangi parol bilan kiradi
  va parol almashtirishga yo'naltiriladi. MeshCentral bog'lash e2e'da fake `DeviceManagementPort` bilan.

## 9. Hujjatlar

- ADR 0016 (admin sahifalari): ruxsat jadvali, batch token, panel parol tiklashi CLI'dan farqi.
- ADR 0011 "Cheklovlar"dan admin sahifalari bandi olib tashlanadi.
- Yo'l xaritasi: P1f2 qatori "IT admin sahifalari" ga o'zgaradi; desktop qobig'i alohida qator (P1f3).

## 10. Quruvchiga qoldirilgan

- Komponentlar tuzilishi, hook'lar, fayl nomlari (`apps/web/src/admin/*` tavsiya).
- Jadval komponenti (mavjud `src/ui`da yo'q bo'lsa yangisi shadcn uslubida).
- Amal nomlari tarjimalari ro'yxati.
- Hostname bo'yicha node moslash qoidasi (katta-kichik harfsiz aniq moslik yetarli).
