# O'qituvchi desktop: tray "ulashilmoqda" holati va to'xtatish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ulashish paytida tray belgisi o'zgaradi, menyuda "Ulashishni to'xtatish" paydo bo'ladi va trayga yashirilganda bildirishnoma chiqadi; to'xtatish panelning o'z stop'ini chaqiradi.

**Architecture:** Asosiy oynaga minimal preload ko'prik (`window.netschoolDesktop = { sharing, onStop }`), panel `show-control.tsx` uni ixtiyoriy chaqiradi (brauzerda no-op). Main tray holatini boshqaradi; menyu modeli toza funksiya (unit-test).

**Tech Stack:** Electron (main + sandboxed preload), React (web panel), TypeScript, vitest (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-17-teacher-desktop-tray-share-design.md` ("Qo'shimcha (2026-12-17)" bo'limi)

## Global Constraints

- Ko'prik faqat `{ sharing(on: boolean): void; onStop(cb: () => void): () => void }` — boshqa hech narsa; `ipcRenderer` ochilmaydi; contextIsolation + sandbox yoqiq qoladi.
- Main `desktop:sharing`ni faqat asosiy oyna `webContents`idan va faqat boolean qiymat bilan qabul qiladi.
- Brauzerda (`window.netschoolDesktop` yo'q) panel xatti-harakati o'zgarmaydi.
- Fail-closed TLS, hub-origin chegarasi, ruxsat handler'lari o'zgarmaydi.
- Hujjat/izoh/yorliq Uzbek; commit English conventional.

## Review Focus

- Panel `showing` → `sharing(true)`, `idle` → `sharing(false)`; trayning "To'xtatish"i panel stop'ini chaqiradi — Task 2 test.
- Brauzerda (`netschoolDesktop` yo'q) panel avvalgidek ishlaydi, xato yo'q — Task 2 test.
- Sahifa qayta yuklansa / navigatsiya / renderer o'lsa tray `sharing=false` ga qaytadi — Task 1.
- Begona yuboruvchi yoki boolean bo'lmagan qiymat tray holatini o'zgartirmaydi — Task 1.
- Tray yaratilmasa oyna yopilganda ilova yopiladi (yashirilmaydi) — Task 1.

---

### Task 1: Desktop — ko'prik preload, tray holati, bildirishnoma

**Files:**
- Create: `apps/desktop/src/main-preload.ts`, `apps/desktop/src/tray-menu.ts` (toza menyu modeli)
- Modify: `apps/desktop/src/main.ts`, `apps/desktop/src/tray.ts`, `apps/desktop/scripts/build.mjs` (main-preload CJS)
- Test: `apps/desktop/test/tray-menu.test.ts`

**Interfaces:**
- Produces:
  - Preload: `contextBridge.exposeInMainWorld('netschoolDesktop', { sharing(on: boolean): void; onStop(cb: () => void): () => void })` — `sharing` → `ipcRenderer.send('desktop:sharing', on === true)`; `onStop` `desktop:stop`ni tinglaydi va unsubscribe qaytaradi.
  - `tray-menu.ts`: `trayMenuModel(state: { sharing: boolean; visible: boolean; hub: string | null }): { tooltip: string; items: Array<{ label: string; enabled: boolean; action: 'toggle' | 'stop' | 'quit' | null }> }` — `sharing` bo'lsa "Ulashishni to'xtatish" (`action:'stop'`, enabled) ko'rinadi va tooltip "NetSchool — ekran ulashilmoqda"; aks holda to'xtatish yo'q, tooltip hub bilan.
  - `tray.ts`: `createTray` endi `onStop` va `setSharing(on)`ni qo'llaydi (yoki yangilanadigan tray obyektini qaytaradi) — belgi `sharing`da qizil nuqtali variantga almashadi.
  - `main.ts`: asosiy oyna `preload: main-preload.cjs`; `ipcMain.on('desktop:sharing', ...)` — sender asosiy oyna va qiymat boolean bo'lsa holatni yangilaydi; tray "To'xtatish" → `mainWindow.webContents.send('desktop:stop')`; asosiy oyna `did-start-navigation` (main frame) / `render-process-gone` → `sharing=false`; ulashish paytida oyna yashirilsa bir marta `Notification` ("Ekran hali ham sinfga ulashilmoqda. To'xtatish uchun tray belgisini bosing."); tray yaratilmagan bo'lsa `close` yashirmaydi — ilova yopiladi.
  - Sharing belgisi: 16x16 (yoki 32x32) PNG, qizil nuqtali — kichik Node skript bilan yasalib, base64 konstanta sifatida qo'shiladi.

- [ ] **Step 1: Failing test** — `tray-menu.test.ts`: (a) `sharing:false` → to'xtatish bandi yo'q, tooltip hub'ni o'z ichiga oladi; (b) `sharing:true` → "Ulashishni to'xtatish" bandi `action:'stop'` enabled, tooltip "ekran ulashilmoqda"; (c) `hub:null` → "Hub sozlanmagan" nofaol yorliq; (d) "Chiqish" (`action:'quit'`) har doim bor.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/desktop/test/tray-menu.test.ts`
- [ ] **Step 3: Implement** `tray-menu.ts`, preload, tray/main wiring, build.mjs, sharing icon.
- [ ] **Step 4: Verify** test pass; `pnpm --filter @netschool/desktop build`, `pnpm typecheck`, `pnpm lint`, `apps/desktop/test` green; `pnpm test:e2e:desktop` (agar ishlasa) o'tadi. Commit.

---

### Task 2: Panel — ko'prikka ixtiyoriy hook

**Files:**
- Modify: `apps/web/src/classroom/show-control.tsx`
- Create/Modify: global tip deklaratsiyasi (masalan `apps/web/src/desktop-bridge.d.ts` yoki mavjud `globals`) — `interface Window { netschoolDesktop?: { sharing(on: boolean): void; onStop(cb: () => void): () => void } }`
- Test: `apps/web/test/show-control.test.tsx`

**Interfaces:**
- Consumes: Task 1 ko'prik shakli.
- Produces: `ShowControl` `state === 'showing'` bo'lganda `window.netschoolDesktop?.sharing(true)`, aks holda `sharing(false)` chaqiradi (effect); mount'da `window.netschoolDesktop?.onStop(() => running.current?.())` ro'yxatdan o'tkazadi va unmount'da unsubscribe qiladi.

- [ ] **Step 1: Failing tests** — (a) fake `window.netschoolDesktop` bilan: ulashish boshlanganda `sharing(true)`, to'xtatilganda `sharing(false)`; (b) fake `onStop` callback'ini chaqirish panelning stop'ini bajaradi (state `idle`, trek to'xtaydi); (c) `window.netschoolDesktop` yo'q — avvalgi testlar o'zgarishsiz o'tadi.
- [ ] **Step 2: Run, fail.** `pnpm vitest run --project unit apps/web/test/show-control.test.tsx`
- [ ] **Step 3: Implement** hook + global tip.
- [ ] **Step 4: Run, pass; `pnpm typecheck && pnpm lint`. Commit.**

---

### Task 3: Hujjatlar

**Files:**
- Modify: `apps/desktop/README.md`, `docs/adr/0020-teacher-screen-share.md`

- [ ] **Step 1: Update** — trayda "ulashilmoqda" belgisi, "Ulashishni to'xtatish", yashirganda bildirishnoma; ko'prik (`netschoolDesktop`) va uning chegaralari; haqiqiy Windows sinovi kutilmoqda. Commit.
