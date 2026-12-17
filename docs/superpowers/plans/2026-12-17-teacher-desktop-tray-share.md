# O'qituvchi desktop: tray va ekran ulashish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O'qituvchi desktop qobig'iga (`apps/desktop`) tizim tray va ekranni sinfga ulash qo'shish (ko'p ekranda tanlov oynasi, bitta ekranda avtomatik).

**Architecture:** Panel ekran ulashishni allaqachon `getDisplayMedia` bilan qiladi; Electron qobig'ida `session.setDisplayMediaRequestHandler` ulansagina ishlaydi. `apps/desktop/src/main.ts`ga handler + `Tray` qo'shamiz; manba tanlash toza funksiyaga ajratiladi (unit-test); ko'p ekranda alohida picker oyna ochiladi. Panel kodi (`show-control.tsx`) o'zgarmaydi.

**Tech Stack:** Electron (main + sandboxed renderer), esbuild (`apps/desktop/scripts/build.mjs`), TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-17-teacher-desktop-tray-share-design.md`

## Global Constraints

- Panelning ulashish kodiga tegilmaydi — faqat `apps/desktop`.
- Faqat butun ekran (oyna emas), faqat video (ovozsiz).
- Fail-closed TLS o'zgarmaydi; asosiy oyna hub origin'idan chiqmaydi; `setDisplayMediaRequestHandler` faqat asosiy (hub) oynaga xizmat qiladi — picker oynasiga emas.
- Picker oyna: sandbox, contextIsolation, CSP qulflangan, preload minimal IPC.
- Oyna yopilsa trayga tushadi (quit emas); ilova faqat tray "Chiqish" (yoki OS) bilan yopiladi.
- Tray belgisi: Companion tray'idagi base64 `ICON` konstantasi qayta ishlatiladi (`nativeImage.createFromDataURL`) — yangi binar asset yo'q.
- Hujjat/izoh Uzbek; commit English conventional.

## Review Focus

- **Ekran manbasi yo'q** (desktopCapturer bo'sh ro'yxat): ulashish rad etiladi, ilova yiqilmaydi — Task 1 test.
- **Picker bekor qilindi** (o'qituvchi tanlamadi): ulashish bo'lmaydi (callback deny) — Task 1 test.
- **Oynani yopish**: ilova trayda qoladi, quit bo'lmaydi va faol ulashish uzilmaydi — Task 3.
- **Picker oynasi display-media so'ramaydi**: handler faqat asosiy oynaga ishlaydi, rekursiya yo'q — Task 3.
- **Bitta ekran**: picker ochilmaydi, avtomatik o'sha ekran beriladi — Task 1 test.

---

### Task 1: Ekran manbasini tanlash (toza mantiq)

**Files:**
- Create: `apps/desktop/src/screen-source.ts`
- Test: `apps/desktop/test/screen-source.test.ts`

**Interfaces:**
- Produces:
  - `interface ScreenSource { id: string; name: string }`
  - `chooseScreenSource(sources: ScreenSource[], pick: (sources: ScreenSource[]) => Promise<string | null>): Promise<ScreenSource | null>` — 0 ta → `null`; 1 ta → `sources[0]` (`pick` chaqirilmaydi); ≥2 ta → `pick(sources)` qaytargan id'ga mos manba yoki `null` (bekor/yaroqsiz id).

- [ ] **Step 1: Write failing test** — `screen-source.test.ts`: (a) bo'sh ro'yxat → `null`, `pick` chaqirilmaydi; (b) bitta manba → o'sha manba, `pick` chaqirilmaydi; (c) ikki manba → `pick` chaqiriladi va tanlangan id'ga mos manba qaytadi; (d) `pick` `null` qaytarsa (bekor) → `null`; (e) `pick` ro'yxatda yo'q id qaytarsa → `null`.
- [ ] **Step 2: Run, fail.** `pnpm --filter @netschool/desktop test` (yoki `pnpm vitest run --project unit apps/desktop/test/screen-source.test.ts`)
- [ ] **Step 3: Implement** `chooseScreenSource` in `screen-source.ts`.
- [ ] **Step 4: Run, pass. Commit.** `git add apps/desktop/src/screen-source.ts apps/desktop/test/screen-source.test.ts`

---

### Task 2: Ekran tanlash oynasi (picker renderer)

**Files:**
- Create: `apps/desktop/src/picker.html`, `apps/desktop/src/picker.ts` (renderer), `apps/desktop/src/picker-preload.ts`
- Modify: `apps/desktop/scripts/build.mjs` (picker preload CJS + renderer ESM + `picker.html` nusxasi)
- Test: yo'q (Electron/renderer; build + typecheck gate, qo'lda sinov runbook'da)

**Interfaces:**
- Produces: `openScreenPicker(screens: { id: string; name: string; thumbnail: string }[]): Promise<string | null>` (main jarayonda; `src/picker-window.ts`da yoki `main.ts`da) — modal `BrowserWindow` ochadi, `picker.html`ni yuklaydi, `screens`ni preload orqali renderer'ga beradi, o'qituvchi tanlagan `id`ni yoki bekor qilinsa `null`ni qaytaradi, so'ng oynani yopadi.
- Renderer (`picker.ts`): ekranlar ro'yxatini (nom + `thumbnail` dataURL rasm) ko'rsatadi; bosilганda preload orqali `id` yuboradi; "Bekor" tugmasi `null` yuboradi. Preload (`picker-preload.ts`): `contextBridge` bilan faqat `onScreens(cb)` va `choose(id|null)` ni ochadi (`ipcRenderer` to'g'ridan-to'g'ri emas).
- `build.mjs`: `picker-preload`ni CJS, `picker` renderer'ni ESM quradi, `picker.html`ni `dist`ga ko'chiradi (Companion build naqshi).

- [ ] **Step 1: Implement** `picker.html` (CSP `default-src 'none'; script-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'` yoki bir xil qat'iy variant), `picker.ts`, `picker-preload.ts`, va `openScreenPicker` (main). Oyna: kichik, menyusiz, `parent` asosiy oyna, `modal: true`, sandbox+contextIsolation.
- [ ] **Step 2: Extend** `build.mjs` picker preload/renderer/html uchun.
- [ ] **Step 3: Verify** `pnpm --filter @netschool/desktop build` muvaffaqiyatli; `pnpm typecheck` toza. Commit.

---

### Task 3: Tray va display-media handler (main wiring)

**Files:**
- Create: `apps/desktop/src/tray.ts`
- Modify: `apps/desktop/src/main.ts`
- Test: yo'q (Electron; build + typecheck gate; e2e `e2e/desktop.e2e.ts` ishlashda davom etishini tekshirish)

**Interfaces:**
- Consumes: `chooseScreenSource` (Task 1), `openScreenPicker` (Task 2).
- Produces:
  - `tray.ts`: `createTray(opts: { hub: string | null; onToggle: () => void; onQuit: () => void }): Tray` — Companion tray naqshi; `nativeImage.createFromDataURL` bilan base64 ICON; menyu: "Ko'rsatish/Yashirish" → `onToggle`, hub manzili (nofaol yorliq), "Chiqish" → `onQuit`; belgini bosish → `onToggle`; tooltip hub bilan.
  - `main.ts`:
    - Tray yaratiladi; `onToggle` asosiy oynani ko'rsatadi/yashiradi; `onQuit` `quitting = true` qilib `app.quit()`.
    - Asosiy oyna `close` hodisasi: `quitting` bo'lmasa `event.preventDefault(); window.hide()` (trayga tushadi).
    - `window-all-closed` endi quit QILMAYDI (tray ushlab turadi; macOS'dagidek).
    - `session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {...}, { useSystemPicker: false })`: faqat asosiy oyna uchun (picker oynasi o'z session'idan yoki frame tekshiruvi bilan chetlatiladi); `desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 180 } })`; `chooseScreenSource(sources.map(s => ({id:s.id,name:s.name})), ids => openScreenPicker(sources.map(s => ({id:s.id,name:s.name,thumbnail:s.thumbnail.toDataURL()}))))`; natija bo'lsa `callback({ video: <id bo'yicha mos desktopCapturer manba> })`, aks holda `callback({})` (rad).

- [ ] **Step 1: Implement** `tray.ts` va `main.ts` wiring (yuqoridagi shartnoma bo'yicha). Base64 ICON'ni Companion tray'idan oling.
- [ ] **Step 2: Verify** `pnpm --filter @netschool/desktop build` va `pnpm typecheck` toza; `pnpm lint` toza; mavjud `apps/desktop/test/policy.test.ts` o'tadi. Imkon bo'lsa `pnpm test:e2e:desktop` (displey kerak) ishlashda davom etishini tekshirish.
- [ ] **Step 3: Commit.**

---

### Task 4: Hujjatlar

**Files:**
- Modify: `apps/desktop/README.md` ("Yo'q: tray, ekran ulashish" o'chiriladi; tray va ulashish yoziladi, imzolangan installer "Yo'q"da qoladi)
- Modify: `docs/adr/0020-teacher-screen-share.md` (qo'shimcha: desktop qobig'idan ham ulashish mumkin — `setDisplayMediaRequestHandler`, ko'p ekranda picker; eski "qobiqdan ulashib bo'lmaydi" bandi yangilanadi)
- Modify: `docs/superpowers/plans/2026-10-27-netschool-roadmap.md` (P1f3/P2a: tray va desktop ulashish bajarildi, haqiqiy PC sinovi kutilmoqda)

- [ ] **Step 1: Update** hujjatlar; havolalar to'g'ri. Commit.
