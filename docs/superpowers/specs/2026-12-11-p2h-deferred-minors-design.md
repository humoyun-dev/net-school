# P2h — kechiktirilgan mayda topilmalar (triage)

Sana: 2026-12-11 · Holat: egasi `/goal` bilan savolsiz davom etishni so'ragan, qarorlar builder'niki · Bog'liq: [P2h spec](2026-12-04-p2h-os-restrictions-design.md), [ADR 0022](../../adr/0022-os-restrictions.md)

## 1. Maqsad
P2h review'laridan 66 ta `minor (deferred)`/`parked` topilma qolgan (SDD ledger, qator raqamlari quyida). Ular hozirgi kod (272c3a1) bilan solishtirildi: 17 tasi allaqachon tuzatilgan, 1 tasi eskirgan, 36 tasi qoldiriladi, 12 tasi hozir tuzatiladi. Tuzatish mezoni: IT admin yoki o'qituvchi duch kelishi mumkin bo'lgan haqiqiy nuqson, tuzatish kichik va shu yerda (Docker'da Go, vitest) tekshiriladi.

## 2. Anti-maqsadlar
Windows'da ishga tushirmay Windows xatti-harakatini kengaytirish (faqat vet qilinadigan kod minimal); `applied`/`done`ni yolg'on ko'rsatish; yangi xususiyat.

## 3. Tuzatiladiganlar (builder qarorlari)
- **195 — texnik xizmat tsikli** (`apps/api/src/modules/workers/maintenance.worker.ts`): `accounts.expireDue`, `rollout.advanceAll`, `suspensions.expireDue`, `campusActions.expireDue`, `media.expireShows` ketma-ket, ajratilmagan; bittasi doim xato bersa dars avtomatik tugamaydi, sessiyalar eskirmaydi. Qaror: yordamchi qadamlar bir-biridan ajratiladi, xato log qilinadi va tsikl oxirida qayta otiladi; qolgan qadamlar har doim ishlaydi.
- **186 — ommaviy taqiq tasdig'i testlari:** API `confirmDeviceCount=abc` → 400 `validation_failed`; panelda taqiq allaqachon yoqilgan hujjatni saqlash dialogsiz, taqiqni yoqadigan versiyani tiklash dialog bilan.
- **114 — panel sababi:** kodsiz `unsupported` qoida tooltip'da xom kalit (`os.blockAppInstall`) ko'rsatadi, `unsupported_os` matni yo'q. Qaror: `policy.code.unsupported_os` (uz/ru/en), kodsiz `unsupported` shu matnga.
- **117 — `AccountDetail`:** `key={opened}` yo'q (yangi amaldan keyin eski amal ko'rinadi), 403/404'da 2 s so'rov abadiy. Qaror: kalit qo'shiladi, 4xx'da qayta so'ralmaydi (tarmoq/5xx'da so'raladi).
- **170 — AppLocker hukm keshi:** jurnal yo'q bo'lsa `Suspend`/`Restore` `b.last`ni tozalamay qaytadi; `existing_policy` qoida o'chirib-yoqilganda 5 daqiqagacha qoladi. Qaror: ikkalasining birinchi qatori `b.last = nil`.
- **72, 102 — Event Log shovqini:** yuklanmagan hive jurnali (har 60 s) va buzilgan hisob jurnali (har 30 s) har safar ogohlantirish yozadi. Qaror: bir xil matnli xabar ~10 daqiqada bir martadan ko'p yozilmaydi, boshqa matn darhol yoziladi; cheklovchi platformadan mustaqil va testlanadi, Windows ulanishi faqat vet.
- **106, 130, 172 — eskirgan izohlar:** `accounts/enabled.go` (bloklanish/muddati o'tgan parol hisobga olinmaydi), `accounts/actions.go` (Execute Worker goroutine'ida), `applocker/block.go` (Async goroutine).
- **218, 231 — risklar:** `docs/poc/risks.md` #17–#19 kelasi zamonda va ADR 0022 havolasiz; KB5024351 va muzlatilgan StoreApps snapshot risklari risks.md'da yo'q; #25 va ADR 0022 "Kechikishli applied" `failed/applocker_unavailable` deydi, aslida receipt `pending` holatida yuborilmaydi.

## 4. Qoldiriladiganlar
| Ledger | Sabab |
|---|---|
| 45, 50 | Tugagan spike hujjati/skripti; natija yozib olingan |
| 57 | Bir foydalanuvchi qayta kirganda hive va hukm bir xil; 60 s drift tsikli qoplaydi |
| 59 | Topilmagan SID qolgan admin sifatida sanalmaydi (faqat `KindLocal && Enabled`); kosmetik |
| 61 | Bir inventar xatosida 60 s inventar yo'q — ataylab (eskirgan inventar yolg'on bo'lardi), test bilan qotirilgan |
| 63 | Holat fayli xatosi + qayta ishga tushish; keyingi Apply hukmni qayta chiqaradi |
| 69, 70 | Faqat receipt'dagi `repaired` belgisi yo'qoladi/ortadi |
| 71 | Jurnal qiymatlari `wallpaperValues` bilan cheklangan; izoh kosmetik |
| 73 | Jurnal asl qiymatning yagona manbai — dizayn |
| 79 | Jurnallar faqat helper'ning ACL'li katalogida; qo'shimcha himoya |
| 89, 92, 120 | Faqat juda katta (≈65k qurilma) hajmda; maktab miqyosida yetarli |
| 100 | Yetib bo'lmaydigan himoya tekshiruvi; zararsiz |
| 101 | Hub deyarli bunday 4xx bermaydi; amal 24 soatda eskiradi |
| 103 | Panel nomni natija tarixidan tiklaydi; tuzatish API ishi talab qiladi; 100 bilan cheklangan |
| 116 | A11y kamchiliklari dizayn qarorini talab qiladi |
| 129 | R16; faqat DC to'xtaganda brauzer drift tuzatishi kechikadi |
| 131 | Faqat xizmat ishga tushgandan keyingi birinchi qadam; kosmetik |
| 138 | Helper ma'lumot katalogi fayl bilan almashtirilishi kerak (admin); `HardenHelperData` tuzatadi |
| 169 | MDM fayl kechikishi o'lchanmagan; runbook E4 ko'rsatsa qisqa kutish qo'shiladi (Windows kerak) |
| 175, 176 | R22/R19; ikki karra nosozlik yoki resurs tugashi |
| 184, 185, 187 | Xabar tartibi, ehtiyotkor hisob, ikki marta GET — xavfsiz |
| 192 | Tugagan muddatni bekor qilish 409 — asosli shartnoma |
| 194 | Qurilma id'lari allaqachon tashkilot bo'yicha; qo'shimcha himoya alohida ish |
| 200–202 | Hub nomuvofiqligi yoki "kutilgan, o'lchanmagan" deb yozilgan |
| 209–211 | Hozirgi rollarda ta'siri yo'q; kosmetik UI; past xavfli testlar |
| 230 | Hujjatlashtirilgan |

Tuzatilgan (17): 46, 49, 56, 58, 60, 76, 77, 78, 87, 88, 99, 115, 119, 168, 171, 181, 182. Eskirgan (1): 90.

## 5. Tekshirish
Go: `docker run --rm -v <repo>:/src -w /src/native/helper golang:1.26 sh -c 'gofmt -l . ; go test ./... && for o in windows linux darwin; do GOOS=$o go vet ./... || exit 1; done'`. TS: tegishli vitest, `pnpm typecheck`, `pnpm lint`, `node scripts/poc/matrix.mjs`.
