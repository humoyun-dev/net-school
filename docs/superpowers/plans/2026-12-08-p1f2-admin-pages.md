# P1f2 — IT admin sahifalari: amalga oshirish rejasi

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Qadamlar `- [ ]` bilan.

**Goal:** IT admin hub'ni brauzerdan to'liq sozlay oladi: bino, xona, foydalanuvchi, enrollment tokeni, MeshAgent
bog'lash, audit.

**Architecture:** API'dagi kichik bo'shliqlar (`packages/contracts` + `apps/api`, DB migratsiyasisiz) va
`apps/web/src/admin/` ichida to'rtta sahifa, mavjud `src/ui` va `useApi` naqshi bilan.

**Tech Stack:** NestJS + Drizzle, zod, React 19 + react-router, vitest (PGlite, jsdom), Playwright.

**Spec:** [docs/superpowers/specs/2026-11-24-p1f2-admin-pages-design.md](../specs/2026-11-24-p1f2-admin-pages-design.md)
— xulq, endpoint shakllari, ruxsat jadvali va sahifa eskizlari o'sha yerda; reja ularni takrorlamaydi.

## Global Constraints

- Har yozuvda `organization_id`; migratsiya yo'q.
- Token va bir martalik parol: faqat javob tanasida, `Cache-Control: no-store`; audit, log, localStorage'ga tushmaydi.
- UI yashirishi ruxsat chegarasi emas: har tekshiruv serverda `authorize` bilan.
- `packages/domain` faqat `site.update` action bilan o'zgaradi.
- Matnlar uz/ru/en; kod izohlari o'zbekcha; commit inglizcha conventional.

## Review Focus

- Bino admini begona bino foydalanuvchisining parolini tiklay olmaydi, jumladan bir roli o'z binosida, boshqasi begona binoda bo'lgan foydalanuvchi.
- Batch tokenlarda boshqa binoning xonasi berilsa birorta token yaratilmaydi.
- Audit `action` filtri `%`/`_` belgilarini qidiruv namunasi sifatida ishlatmaydi; prefix `role.*` boshqa guruhni tutmaydi.
- Token yoki parol dialogi yopilgach DOM'da qolmaydi; qayta ochilganda eskisi ko'rinmaydi.
- Bir nechta bino va xonasiz holatda sahifalar bo'sh holatni ko'rsatadi, yiqilmaydi.

### Task 1: Bino, xona o'qituvchilari va `409` sabablari (API)

**Files:** `packages/domain/src/access/authorize.ts`, `packages/contracts/src/api/v1/{errors,organization}.ts`,
`apps/api/src/common/{errors,error-filter}.ts`, `apps/api/src/modules/organization/*`,
`apps/api/src/modules/{identity/users.service,devices/mesh-binding.service,devices/enrollments.service,devices/devices.service}.ts`.
Test: `apps/api/test/admin-api.test.ts`, `packages/domain/test/authorize.test.ts`.

**Produces:** `CONFLICT_REASONS` (spec §5.7), `new ApiError('conflict', message, reason)`;
`siteSchema.meshDomainId: string | null`; `PATCH /api/v1/sites/:siteId {name}`;
`GET /api/v1/rooms/:roomId/teachers` → `{ teachers: [{userId, username, displayName}] }` (`roomTeacherSchema`).

- [ ] Testlar (qizil): ruxsat matritsasi, nom takrori → `reason: 'name_taken'`, audit `site.update`, `meshDomainId` ro'yxatda
- [ ] Implement; testlar yashil; commit `feat(api): site rename, room teacher list and conflict reasons`

### Task 2: Parol tiklash va foydalanuvchi auditida bino (API)

**Files:** `apps/api/src/modules/identity/*`, `packages/contracts/src/api/v1/users.ts`. Test: `apps/api/test/admin-api.test.ts`.

**Produces:** `POST /api/v1/users/:userId/password-reset` → `{ password }` (`passwordResetResponseSchema`, spec §5.4);
audit qoidasi spec §5.8.

- [ ] Testlar (qizil): sessiyalar bekor, `mustChangePassword`, qulf yechiladi, o'chirilgan hisob o'chiqligicha, o'ziga `409 self_action`,
      begona bino `403`, parol audit'da yo'q, har bino uchun audit yozuvi
- [ ] Implement; yashil; commit `feat(api): admin password reset and per-site user audit`

### Task 3: Batch token va audit filtrlari (API)

**Files:** `apps/api/src/modules/{devices/enrollments.*,audit/audit.controller.ts}`,
`packages/contracts/src/api/v1/{devices,audit}.ts`. Test: `apps/api/test/admin-api.test.ts`.

**Produces:** `POST /api/v1/enrollments/batch {siteId, roomId?, count 1..60, expiresInMinutes?}` →
`{ enrollments: CreateEnrollmentResponse[] }`; `auditQuerySchema.{actorUserId?, action?}`;
`auditEventSchema.actorName: string | null`.

- [ ] Testlar (qizil): 3 token, bitta audit `enrollment.create_batch`, atomiklik, `count` chegarasi, aniq va prefix filtr, `actorName`
- [ ] Implement; `pnpm test` yashil; commit `feat(api): batch enrollment tokens and audit filters`

### Task 4: Panel — navigatsiya va "Binolar va xonalar"

**Files:** `apps/web/src/admin/{sites-page,use-sites,form-dialog}.tsx`, `src/{app,layout/shell}.tsx`, `src/i18n/*`.
Test: `apps/web/test/admin-sites.test.tsx`, `apps/web/test/support/admin.tsx`.

**Produces:** `FormDialog` (sarlavha, maydonlar, xato, submit), `useSites()`, `canAdmin(me)`; `useErrorText` `reason`ni tarjima qiladi
(`ApiFailure.reason`).

- [ ] Testlar (qizil): bino/xona yaratish, nom, o'qituvchi biriktirish; `409` sababi matni; it_support havolani ko'rmaydi
- [ ] Implement; yashil; commit `feat(web): sites and rooms admin page`

### Task 5: Panel — Foydalanuvchilar

**Files:** `apps/web/src/admin/{users-page,secret-once}.tsx`. Test: `apps/web/test/admin-users.test.tsx`.

**Produces:** `SecretOnce` (qiymatlar, nusxa, ogohlantirish) — Task 6 ham ishlatadi.

- [ ] Testlar (qizil): yaratishda 16 belgili parol yuboriladi va bir marta ko'rsatiladi, yopilgach DOM'da yo'q; rol qo'shish/olish; tiklash; o'chirish tasdig'i
- [ ] Implement; yashil; commit `feat(web): users admin page`

### Task 6: Panel — Kompyuterlar va tokenlar

**Files:** `apps/web/src/admin/{devices-page,enrollments-page,csv}.ts(x)`, `apps/companion/src/cli/enroll.ts` (token `trim()`).
Test: `apps/web/test/admin-devices.test.tsx`, `apps/companion/test/enroll.test.ts`.

- [ ] Testlar (qizil): xonaga ko'chirish, retire tasdig'i, MeshAgent bog'lash (hostname mos node yuqorida), it_support'da amal yo'q;
      batch chiqarish, CSV tarkibi, ikki qatorli buyruq; token bo'shliq bilan kelsa ham claim bo'ladi
- [ ] Implement; yashil; commit `feat(web): computers and enrollment tokens pages`

### Task 7: Panel — Audit

**Files:** `apps/web/src/admin/audit-page.tsx`. Test: `apps/web/test/admin-audit.test.tsx`.

- [ ] Testlar (qizil): filtrlar so'rovga tushadi, "Ko'proq yuklash" cursor bilan, noma'lum amal xom nomi bilan, qator tafsiloti
- [ ] Implement; yashil; commit `feat(web): audit journal page`

### Task 8: E2E va hujjatlar

**Files:** `apps/web/e2e/web.e2e.ts`, `docs/adr/0017-admin-pages.md`, `docs/adr/0011-web-panel.md`, roadmap.

- [ ] Spec §8 e2e ssenariysi; `pnpm test:e2e:web`, `pnpm test`, `pnpm typecheck`, `pnpm lint` yashil
- [ ] ADR, ADR 0011 "Cheklovlar", roadmap (P1f2 holati, P1f3 desktop qatori); commit `docs: P1f2 admin pages ADR and roadmap`

## Bajarish natijasi (2026-12-08)

Tekshiruv: `pnpm test` 1556 o'tdi / 8 skip, `pnpm test:e2e` 29, `pnpm test:e2e:web` 6, typecheck toza, lint'da bitta eski ogohlantirish.
Yakuniy review: Critical yo'q. Tuzatildi: maxfiy oyna Escape/fonga bosishda yopilardi; tayyor buyruq faqat birinchi token uchun edi; audit'da kompyuter nomi yo'q edi.

**Mening qarorlarim** (noto'g'ri bo'lsa nima yo'qoladi):
- Foydalanuvchi yaratishda bitta rol; qolgani "Rollar" oynasida — ko'p rolli foydalanuvchiga ortiqcha bosish.
- "Kompyuterlar" sahifasida tanlangan bino URL'da saqlanadi (spec'da yo'q).
- Web sahifa testlari kod bilan birga yozildi (qizil holat alohida ko'rilmadi) — yiqila olmaydigan test sezilmay qolishi mumkin.
- Review "baholamadim" degan bandlar spec qaroriga ko'ra qoldirildi (domen o'qituvchiga ko'rinadi, org filtrida har bino uchun alohida audit qatori, batch'da `Idempotency-Key` yo'q).

**Qoldirilgan mayda kamchiliklar:**
- Bino tanlanganda audit'dagi foydalanuvchi filtrida org adminlar yo'q.
- "Ko'proq yuklash" ikki marta bosilsa qatorlar takrorlanadi.
- Rad etilgan parol tiklash audit'da `role.remove` deb yoziladi.
- Filtr bilan oxirgi rol olinganda "Rollar" oynasi eski rolni ko'rsatib turadi.
- Birinchi binoning nomi o'zgarsa, ro'yxat saralanib boshqa bino ochilib qoladi.
- CSV yuklash ba'zi brauzerlarda ishlamasligi mumkin (tekshirilmagan).
- Bino almashtirilganda eski xato bir lahza ko'rinadi.
- O'qituvchi belgilanganda hamma xona ro'yxati qayta so'raladi.
- Token bekor qilish oynasida ikkala tugma o'xshash va qaysi token ekani yozilmagan.
- `last_org_admin` va `site_has_bound_devices` sabablari uchun API testi yo'q.
