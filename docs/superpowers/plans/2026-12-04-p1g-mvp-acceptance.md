# P1g — MVP qabul e2e Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `pnpm test:e2e` spec §15.1 va yo'l xaritasidagi P1 qabul mezonlarining har birini butun stek ustida isbotlaydi yoki yiqiladi.

**Architecture:** `tests/e2e` — yangi vitest loyihasi. Stek: pin qilingan real MeshCentral, real API va session gateway (workerlar yoqiq), real Companion yadrosi (Electron'siz, `apps/companion/src/core`), real `enroll` CLI va admin REST orqali MeshCentral'ga bog'lash. Mavjud `tests/contracts/harness` qayta ishlatiladi va kengaytiriladi. Haqiqiy MeshAgent yo'q: "agent online" holati harness'da ko'rsatiladi, relay'ning agent tomonini test o'zi bajaradi.

**Tech Stack:** TypeScript (ESM), vitest 5, mavjud harness'lar. Yangi tashqi bog'liqlik yo'q.

**Spec:** [arxitektura](../../architecture/NETSCHOOL_ARCHITECTURE_v1.md) §15 (1-bosqich qabuli), §7.1, §10; [yo'l xaritasi](2026-10-27-netschool-roadmap.md) "P1 qabul (§15.1)".

## Qabul mezonlari va hozirgi qamrov

| # | Mezon | Hozir bor | Bo'shliq (shu reja) |
|---|---|---|---|
| A1 | Markaziy IT admin universitet / bino / xonani o'chiradi, qayta yuklaydi, yoqadi; har qurilma natijasi ko'rinadi | `power-*.test.ts` (FakeMesh); adapter contract'da bitta so'rov | API → real MeshCentral → har target natijasi (Task 5) |
| A2 | Boshqa xona / maktab qurilmasiga kirish rad | API unit testlari endpoint bo'yicha tarqoq | Bitta matritsa: boshqa xona, bino, tashkilot (Task 2) |
| A3 | View-only'da klaviatura ishlamaydi | `viewer-policy` unit; gateway contract (faqat `control.ashx`) | Relay kadri agent tomonga yetib bormasligi (Task 3) |
| A4 | Bitta qurilmada ikki control lease yo'q | contract `control_busy` (ketma-ket) | Bir vaqtdagi poyga (Task 3) |
| A5 | End-lesson faol controlni muddatda uzadi | contract (`control.ashx`, ≤ 2 s) | Relay ham uziladi, kiritish to'xtaydi (Task 3) |
| A6 | Server o'chsa overlay cheksiz qolmaydi | Companion unit (soxta hub) | Real hub + real enroll bilan (Task 4) |
| A7 | Reboot / reconnectdan keyin eskirgan lock qaytmaydi | `overlay.test.ts`, bitta agent testi | Reboot, offline unlock, offline end-lesson ssenariylari (Task 4) |

## Global Constraints

- Mahsulot kodi (`apps/*/src`, `packages/*/src`) bu rejada o'zgarmaydi. Qabul testi yiqilsa — bu topilma: superpowers:systematic-debugging bilan sababi topiladi, egasiga aytiladi va alohida `fix(...)` commit bo'ladi. Test hech qachon bo'shashtirilmaydi.
- TLS tekshiruvi o'chirilmaydi (`rejectUnauthorized: false` taqiqlangan).
- `infra/meshcentral/upstream` tahrirlanmaydi.
- MeshCentral protokolini test kodi faqat "agent o'rinbosari"da va `tests/contracts/harness`da biladi.
- Chegaralar: sessiya uzilishi ≤ 2 000 ms (`REVOKE_BUDGET_MS`); overlay lease 120 000 ms (`OVERLAY_LEASE_MS`); view-only'da taqiqlangan desktop buyruqlari `1, 2, 10, 12, 85, 87`.
- Yashirin kutishlar yo'q: har kutish shart bo'yicha poll va aniq timeout bilan.
- Hujjat va izohlar o'zbekcha, commit xabarlari inglizcha (`test(e2e): …`).
- Qabul testlari mavjud xatti-harakatni tekshiradi, shuning uchun birinchi ishga tushishda o'tishi mumkin. Har taskda "tish tekshiruvi" bor: himoya vaqtincha buziladi, test qizarishi shart, keyin `git checkout` bilan qaytariladi. Buzilgan holat commit qilinmaydi.

## Review Focus

1. **Ikki control so'rovi aynan bir vaqtda keladi.** Aniq bitta `201`, ikkinchisi `409 control_busy`; MeshCentral'da bitta principal. Test: Task 3.
2. **View-only'da klaviaturadan boshqa kiritish kodlari (sichqoncha, `10`, `12`, `85`, `87`) yoki protokol tanlanishidan oldingi kadr.** Hech biri agentga yetmaydi, ulanish ochiq qoladi. Test: Task 3.
3. **Faol control paytida hub qayta ishga tushadi.** Relay uziladi, eski ulanish orqali kiritish o'tmaydi. Test: Task 3.
4. **Hub yo'q paytda kompyuterning devor soati orqaga suriladi.** Lease cho'zilmaydi, overlay 120 s da tushadi. Test: Task 4.
5. **Admin quvvat tugmasini ikki marta yuboradi (o'sha `Idempotency-Key`).** Bitta amal, MeshCentral'ga har qurilma uchun bitta `poweraction`. Test: Task 5.

## Fayllar

| Fayl | Vazifasi |
|---|---|
| `tests/e2e/package.json`, `tests/e2e/tsconfig.json` | Yangi workspace `@netschool/e2e-tests` |
| `tests/contracts/harness/api.ts` | Kengaytiriladi: tashkilot id'lari, ixtiyoriy login, node qo'shish va online holati |
| `tests/contracts/harness/viewer.ts` | `remote-sessions.test.ts`dan ko'chiriladi: `attachViewer`, `waitFor`, `closeBy` |
| `tests/e2e/support/student.ts` | Real enroll + bog'lash + Companion yadrosi, boshqariladigan soat |
| `tests/e2e/support/mesh-spy.ts` | MeshCentral so'rovlarini yozib olish (principal parollari, `poweraction`) |
| `tests/e2e/support/relay.ts` | Desktop relay: brauzer tomoni gateway orqali, agent o'rinbosari |
| `tests/e2e/{access,remote,overlay,power}.e2e.ts` | Qabul testlari |
| `vitest.config.ts`, `package.json`, `.github/workflows/ci.yml` | `e2e` loyihasi, `test:e2e`, CI ishi |
| `docs/adr/0016-mvp-acceptance.md` va hujjatlar | Natija va isbotlanmagan qismlar |

---

### Task 1: E2E loyihasi va real o'quvchi kompyuteri

**Files:**
- Create: `tests/e2e/package.json`, `tests/e2e/tsconfig.json`, `tests/e2e/support/student.ts`, `tests/e2e/smoke.e2e.ts`, `tests/contracts/harness/viewer.ts`
- Modify: `tests/contracts/harness/api.ts`, `tests/contracts/remote-sessions.test.ts`, `vitest.config.ts`, `package.json`, `pnpm-lock.yaml`

**Interfaces:**
- Consumes: `startMeshCentral(): Promise<MeshCentralInstance>`, `startApi(mc): Promise<ApiInstance>`, `runEnrollCli(argv, env, io, options)`, `loadEnrollment(dir)`, `createClock(sources)`, `CompanionAgent`.
- Produces:
  - `ApiInstance` qo'shimchalari: `orgId: string`; `siteId: string`; `login(username: string): Promise<string>`; `addMeshNode(name: string): Promise<string>` (node qo'shadi, online deb belgilaydi, `meshNodeId` qaytaradi); `setAgentOnline(meshNodeId: string, online: boolean): void`; `halt(): Promise<void>` (hubni yopadi; agent ulanishlari ochiq bo'lsa va'da ular to'xtaguncha tugamaydi) va `relaunch(): Promise<void>` (`restart(whileDown)` = `halt` + `whileDown` + `relaunch`). `seedLessonWithBoundDevice` `addMeshNode`dan foydalanadi.
  - `harness/viewer.ts`: `attachViewer(api: ApiInstance, cookie: string, sessionId: string): Promise<Viewer>`, `waitFor(check, ms, what)`, `closeBy(ws, deadline)` — xatti-harakat o'zgarmaydi.
  - `student.ts`: `enrollStudent(api: ApiInstance, opts: { roomId: string; name: string }): Promise<Student>`;
    `Student = { deviceId: string; meshNodeId: string; clock: TestClock; start(): Promise<void>; stop(): Promise<void>; reboot(): void; last(): AgentStatus; agent: CompanionAgent; close(): Promise<void> }`;
    `TestClock = { advance(ms: number): void; setWall(deltaMs: number): void }`.

- [ ] **Step 1: Workspace va vitest loyihasi**

`tests/e2e/package.json` — `tests/contracts/package.json` nusxasi, nomi `@netschool/e2e-tests`, dependencies'ga `@netschool/contracts` qo'shiladi, devDependencies'da `@netschool/test-support`. `tsconfig.json` — contracts'niki bilan bir xil. `vitest.config.ts`ga loyiha: `name: 'e2e'`, `include: ['tests/e2e/**/*.e2e.ts']`, `testTimeout: 90_000`, `hookTimeout: 180_000`, `fileParallelism: false`. Root `package.json`: `"test:e2e": "vitest run --project e2e"`.

Run: `pnpm install`
Expected: muvaffaqiyatli, `pnpm-lock.yaml`da yangi importer.

- [ ] **Step 2: `viewer.ts`ni ko'chirish va `ApiInstance`ni kengaytirish**

`attachViewer`, `Viewer`, `waitFor`, `closeBy` `remote-sessions.test.ts`dan `harness/viewer.ts`ga ko'chiriladi (`attachViewer`ga `api` argumenti qo'shiladi).

- [ ] **Step 3: Failing test yozish** — `tests/e2e/smoke.e2e.ts`

```ts
test('a real enrollment, bind and companion reach the hub', async () => {
  const roomId = await seedRoom(api.db.db, api.orgId, api.siteId, 'smoke');
  const student = await enrollStudent(api, { roomId, name: 'pc-smoke' });
  await student.start();
  const admin = await api.login('admin1');
  await waitFor(async () => {
    const res = await api.request('GET', `/api/v1/rooms/${roomId}/devices`, { cookie: admin });
    const d = res.json.devices.find((x) => x.id === student.deviceId);
    return d?.capabilities?.capabilities['classroom.overlay'] !== undefined;
  }, 20_000, 'capabilities reported');
  const nodes = await api.request('GET', `/api/v1/sites/${api.siteId}/mesh-nodes`, { cookie: admin });
  expect(nodes.json.nodes).toContainEqual(
    expect.objectContaining({ meshNodeId: student.meshNodeId, boundDeviceId: student.deviceId }),
  );
});
```

- [ ] **Step 4: Run** `pnpm test:e2e`
Expected: FAIL — `enrollStudent` mavjud emas.

- [ ] **Step 5: `student.ts`ni yozish**

- Enrollment: admin `POST /api/v1/enrollments {siteId, roomId}` → `runEnrollCli(['--hub', api.baseUrl, '--ca', <fayl>], {NETSCHOOL_COMPANION_DIR, NETSCHOOL_ENROLL_TOKEN}, io, { helper: () => null })`; chiqish kodi 0 bo'lmasa xato.
- Bog'lash: `api.addMeshNode(name)` → `PUT /api/v1/devices/:id/mesh-binding {meshNodeId}` (admin), 200 kutiladi.
- Agent: `apps/companion/test/agent.test.ts`dagi `makeAgent` simlari; `loadEnrollment(dir)` identity'si; `StateCache.open(<stateDir>/state.sqlite)` (fayl: qayta ishga tushishda saqlanadi); facts — `win32/x64`, `hardLock` yo'q; thumbnails `null`; tez intervallar o'sha testdagi `FAST`.
- Soat: real manbalar ustiga siljish. `advance(ms)` perf, uptime va wall'ni suradi; `setWall(d)` faqat wall'ni; `reboot()` uptime'ni 1 s ga qaytaradi va wall'ni o'zgartirmaydi (boot vaqti o'zgaradi). `start()` har safar yangi `CompanionAgent` va `StateCache` ochadi; `stop()` agent, hub va cache'ni yopadi.

- [ ] **Step 6: Run** `pnpm test:e2e && pnpm test:contract && pnpm typecheck && pnpm lint`
Expected: hammasi PASS (contract: ko'chirishdan keyin ham 40 testdan 38 passed, 2 skipped).

- [ ] **Step 7: Commit** — `test(e2e): add acceptance project with a real enrolled student`

---

### Task 2: A2 — begona xona, bino va tashkilot

**Files:**
- Create: `tests/e2e/access.e2e.ts`

**Interfaces:**
- Consumes: `enrollStudent`, `ApiInstance`, `seedOrg`/`seedRoom`/`seedUser`.
- Produces: —

- [ ] **Step 1: Test yozish**

Qurbon: B xona, `enrollStudent` + `start()`, egasi — `seedUser` bilan yaratilgan, B xonaga a'zo o'qituvchi (`owner`) darsi, bitta `message.show` buyrug'i, bitta control sessiyasi, `agent.raiseHelp()`.

Hujumchilar (`test.each`): (a) shu binodagi boshqa xona o'qituvchisi; (b) boshqa bino o'qituvchisi; (c) boshqa tashkilot `school_admin`i. Har biri uchun quyidagi so'rovlarning **hammasi** `403` va `error.code === 'scope_denied'`:

```
GET    /api/v1/rooms/{B}/devices
GET    /api/v1/rooms/{B}/lessons/active
POST   /api/v1/rooms/{B}/lessons
GET    /api/v1/lessons/{L}
POST   /api/v1/lessons/{L}/end
POST   /api/v1/lessons/{L}/commands            {type:'overlay.lock', payload:{}}
GET    /api/v1/commands/{C}
POST   /api/v1/lessons/{L}/remote-sessions     {deviceId:D, mode:'view'}
GET    /api/v1/remote-sessions/{S}
POST   /api/v1/remote-sessions/{S}/ticket
POST   /api/v1/remote-sessions/{S}/renew       {}
DELETE /api/v1/remote-sessions/{S}
GET    /api/v1/lessons/{L}/devices/{D}/thumbnail
GET    /api/v1/events?roomId={B}
DELETE /api/v1/help-requests/{H}
POST   /api/v1/power-actions                    {type:'shutdown', scope:{kind:'devices', deviceIds:[D]}}
```

Qo'shimcha test `own lesson cannot reach a foreign device`: (a) hujumchi o'z darsida `deviceId: D` bilan remote session va miniatura so'raydi → `403`.

Oxirida ta'sirsizlik tasdiqlanadi:

```ts
expect((await api.request('GET', `/api/v1/lessons/${L}`, { cookie: owner })).json.status).toBe('active');
expect((await api.request('GET', `/api/v1/remote-sessions/${S}`, { cookie: owner })).json.status).toBe('active');
expect(student.last().overlay.locked).toBe(false);
```

Ijobiy nazorat: egasi o'sha `GET` yo'llarida `200` oladi (aks holda noto'g'ri yo'l ham "rad" bo'lib o'tib ketadi).

Control lease 30 s: matritsa uzoq davom etsa egasi `renew` qiladi.

- [ ] **Step 2: Run** `pnpm vitest run --project e2e tests/e2e/access.e2e.ts`
Expected: PASS. Birorta qator `403 scope_denied` bermasa — Global Constraints bo'yicha topilma.

- [ ] **Step 3: Tish tekshiruvi** — `apps/api/src/common/access.ts`da `require` vaqtincha darhol `return` qiladi; test FAIL bo'lishi shart. Keyin `git checkout apps/api/src/common/access.ts`.

- [ ] **Step 4: Commit** — `test(e2e): cross room, site and organization access is denied`

---

### Task 3: A3–A5 — view-only, control lease, dars tugashi

**Files:**
- Create: `tests/e2e/support/mesh-spy.ts`, `tests/e2e/support/relay.ts`, `tests/e2e/remote.e2e.ts`

**Interfaces:**
- Consumes: `attachViewer`, `waitFor`, `closeBy`, `ApiInstance.seedLessonWithBoundDevice()`.
- Produces:
  - `mesh-spy.ts`: `spyOnMesh(): { requests: { action: string; payload: Record<string, unknown> }[]; restore(): void }` — `vi.spyOn(MeshControlClient.prototype, 'request')`, asl metod chaqiriladi. Task 5 ham ishlatadi.
  - `relay.ts`: `openRelay(opts: { api; mc; spy; cookie; sessionId; meshNodeId }): Promise<Relay>`; `Relay = { viewer: WebSocket; agent: WebSocket; agentFrames: string[]; send(frame: string | Buffer): void; close(): void }` (`agentFrames`: matn o'zicha, binary hex).

Relay qurish (2026-12-04 spike bilan tekshirilgan):
- Brauzer tomoni: ticket → `browser.redeem` → kirish sahifasidagi `var authCookie = '(nsh_…)'` handle'i → `browser.socket('/meshrelay.ashx?browser=1&p=2&nodeid=<enc node//meshNodeId>&id=<tasodifiy [0-9a-z]{1,16}>&auth=<handle>')`.
- Agent o'rinbosari: MeshCentral relay ikki tomon bir foydalanuvchiniki bo'lishini talab qiladi. Shuning uchun spy yozgan oxirgi `adduser` (`username`, `pass`) bilan `control.ashx`ga ulanib (`x-meshauth`, `ca: mc.ca`) `{action:'authcookie'}` yuboriladi, javobdagi `rcookie` bilan to'g'ridan-to'g'ri `/meshrelay.ashx?p=2&nodeid=…&id=<o'sha>&rauth=<rcookie>` ochiladi.
- Tayyorlik: ikkala tomon `'c'` bilan boshlanadigan kadr oladi.
- Desktop kadri: `Buffer` — `[cmd:uint16BE][len:uint16BE][payload]`, `len` butun kadr uzunligi. Protokol tanlash: matn `'2'`. Marker (ruxsat etilgan, refresh): `00 06 00 04`.

- [ ] **Step 1: Testlarni yozish** — `remote.e2e.ts`

1. `view-only: no input command reaches the agent`: view sessiya. `'2'`dan **oldin** klaviatura kadri, keyin `'2'`, keyin `[1, 2, 10, 12, 85, 87]` har biri uchun `[0, cmd, 0, 6, 0, 65]`, keyin marker. `waitFor` marker agentda; keyin `expect(relay.agentFrames.filter((f) => f !== 'c')).toEqual(['2', '00060004'])`; `viewer.readyState === OPEN`.
2. `control: the same keyboard frame does reach the agent` (ijobiy nazorat): `'000100060041'` agentda bor.
3. `two simultaneous control requests: exactly one wins`: `Promise.all` — `teacher1` va `admin1`, bir qurilma, `mode:'control'`. `statuses.sort()` = `[201, 409]`, yutqazgan `control_busy`; `principalSessionIds()`da shu darsning faqat g'olibi. G'olib `DELETE`dan keyin yutqazgan foydalanuvchi `201` oladi.
4. `another teacher of the same room cannot take control`: xonaga a'zo `teacher2` → `403 scope_denied`.
5. `ending the lesson cuts the live relay within two seconds`: control relay ochiq, `closeBy(relay.viewer)` va `closeBy(relay.agent)`; `POST …/end` javobidan `deadline = Date.now() + 2_000`; ikkalasi ham deadline'gacha yopiladi; yopilgandan keyin `viewer.send(keyFrame)` agentga yangi kadr qo'shmaydi.
6. `a hub restart cuts the live relay` (oxirgi test): `api.restart()`; ikkala soket yopiladi; sessiya qatori `closeReason: 'restart'`.

- [ ] **Step 2: Run** `pnpm vitest run --project e2e tests/e2e/remote.e2e.ts`
Expected: FAIL — `./support/relay.ts` yo'q.

- [ ] **Step 3: `mesh-spy.ts` va `relay.ts`ni yozish**

- [ ] **Step 4: Run** o'sha buyruq. Expected: 6 passed.

- [ ] **Step 5: Tish tekshiruvi** — `packages/meshcentral-adapter/src/desktop/viewer-policy.ts`da `VIEW_ONLY_INPUT_COMMANDS` vaqtincha bo'sh `Set`; 1-test FAIL. Qaytarish: `git checkout packages/meshcentral-adapter/src/desktop/viewer-policy.ts`.

- [ ] **Step 6: Commit** — `test(e2e): view-only input, control lease race and lesson end cut`

---

### Task 4: A6–A7 — overlay cheksiz qolmaydi, eskirgan lock qaytmaydi

**Files:**
- Create: `tests/e2e/overlay.e2e.ts`

**Interfaces:**
- Consumes: `enrollStudent`, `Student.clock`, `Student.reboot()`, `api.halt()`, `api.relaunch()`.
- Produces: —

- [ ] **Step 1: Testlarni yozish**

Har test: yangi xona, o'quvchi, `teacher`/`admin1` darsi. `lock(message)` yordamchisi: buyruq `202`, `waitFor(student.last().overlay.locked)`.

1. `with the hub down the overlay falls when the 120 s lease ends`: lock → `const closed = api.halt()` (agent ishlab turadi) → `waitFor` `hub === 'offline'`; `locked === true`; `clock.advance(100_000)` → 200 ms dan keyin hamon `locked`; `clock.advance(20_001)` → `waitFor(!locked)`. Oxirida `student.stop()`, `await closed`, `api.relaunch()`.
2. `moving the wall clock back does not extend the lease`: 1-test bilan bir xil, lekin `advance`dan oldin `clock.setWall(-86_400_000)`.
3. `after a reboot with the hub down the lock does not come back`: lock → `student.stop()` → `student.reboot()` → `await api.halt()` → `student.start()`: birinchi statusdayoq `locked === false` va 1 s davomida shunday qoladi → `student.stop()`, `api.relaunch()`.
4. `an unlock issued while the device was off wins over the cached lock`: lock → `stop()` → `overlay.unlock` buyrug'i → `start()` (reboot'siz) → `waitFor(hub === 'online' && !locked)`; yana 3 s kuzatiladi: `locked` qaytmaydi (eski lock buyrug'i qayta qo'llanmaydi).
5. `a lock issued and cancelled while the device was off is never shown`: `stop()` → lock → unlock → `start()`; 3 s davomida birorta statusda `locked === true` yo'q.
6. `a lesson ended while the device was off leaves nothing locked`: lock → `stop()` → `POST …/end` → `start()` → `waitFor(hub === 'online' && !locked && lessonId === null)`.
7. `a lock the hub still holds is re-applied after reboot` (ijobiy nazorat): lock → `stop()` → `reboot()` → `start()` → `waitFor(locked)`.

- [ ] **Step 2: Run** `pnpm vitest run --project e2e tests/e2e/overlay.e2e.ts`
Expected: 7 passed. 4-testda keshdagi lock birinchi heartbeat'gacha ko'rinishi mumkin — bu dizayn (ADR 0009); tekshiriladigani heartbeat'dan keyingi holat.

- [ ] **Step 3: Tish tekshiruvi** — `apps/companion/src/core/overlay.ts` `restore()`da `sameBoot`ni vaqtincha `true` qilinadi va `tick()` boshiga `return` qo'yiladi; 1 va 3-testlar FAIL. Qaytarish: `git checkout apps/companion/src/core/overlay.ts`.

- [ ] **Step 4: Commit** — `test(e2e): overlay lease and stale lock acceptance`

---

### Task 5: A1 — markaziy quvvat boshqaruvi

**Files:**
- Create: `tests/e2e/power.e2e.ts`

**Interfaces:**
- Consumes: `spyOnMesh()`, `ApiInstance.addMeshNode`/`setAgentOnline`, `seedLessonWithBoundDevice()`, `seedUser`.
- Produces: —

- [ ] **Step 1: Testlarni yozish**

Foydalanuvchilar: `orgadmin` (`school_admin`, `siteId: null`), `teacher1`, boshqa binoning `it_support`i. Qurilmalar: A binoda ikki xonada bittadan bog'langan qurilma. Yordamchi `outcome(actionId, deviceId, status)`: `GET /api/v1/power-actions/{id}`ni target holati kelguncha poll qiladi (20 s). Har test oxirida hamma target yakunlanadi (node offline qilinadi, amal `completed`) va node'lar qayta online qilinadi: ochiq amal keyingi testga o'tmasin va 60 s dan keyingi majburiy buyruq ishga tushmasin.

1. `org admin shuts down the whole organization and sees each device`: `preview` → `deviceCount` son; `confirmDeviceCount` bilan yaratish `202`; spy'da har bog'langan node uchun bitta `poweraction`; `setAgentOnline(node, false)` bitta qurilmaga → uning targeti `succeeded`, ikkinchisi hali `sent` (har qurilma natijasi alohida).
2. `building and room scopes reach exactly their devices`: `{kind:'sites'}` va `{kind:'rooms'}` preview sonlari va targetlari.
3. `reboot succeeds only after the agent leaves and returns`: bitta qurilma; offline → 2 500 ms → target hamon `sent`; online → `succeeded`.
4. `wake on a device without network information fails per device`: `setAgentOnline(false)`; `type:'wake'` → target `failed`, sabab `wake_unsupported` (real MeshCentral javobi).
5. `the same Idempotency-Key sends once`: ikki `POST` bir kalit → bir xil `id`; spy'da shu node uchun bitta `poweraction`.
6. `a teacher and another building's IT support are denied`: ikkalasi `403 scope_denied`; spy'da yangi `poweraction` yo'q.

- [ ] **Step 2: Run** `pnpm vitest run --project e2e tests/e2e/power.e2e.ts`
Expected: 6 passed.

- [ ] **Step 3: Tish tekshiruvi** — 6-test uchun Task 2'dagi `require` buzilishi; FAIL kutiladi; `git checkout`.

- [ ] **Step 4: Commit** — `test(e2e): central power management acceptance`

---

### Task 6: CI va hujjatlar

**Files:**
- Modify: `.github/workflows/ci.yml`, `CLAUDE.md`, `README.md`, `docs/superpowers/plans/2026-10-27-netschool-roadmap.md`
- Create: `docs/adr/0016-mvp-acceptance.md`

- [ ] **Step 1: CI ishi `e2e`** — `contract` ishining nusxasi, `playwright install` qadamisiz, oxirgi qadam `pnpm test:e2e`.

- [ ] **Step 2: Hujjatlar**
- ADR 0016: yuqoridagi mezon jadvali, har mezonga test nomi, va **isbotlanmagan qism**: haqiqiy MeshAgent (ekran, kiritishni OS'da qabul qilish, haqiqiy o'chirish/yoqish), `power.wake` (matrix: `not_tested`), Companion'ning Electron oynalari (companion-e2e'da), Windows kuchli bloklash (P2d1 qo'lda sinovi).
- Roadmap: P1g qatoriga holat va havolalar.
- `CLAUDE.md` Commands va `README.md`: `pnpm test:e2e`. README tuzilma jadvaliga yetishmayotgan `apps/web`, `apps/companion`, `native/helper`, `packages/remote-viewer`, `tests/e2e` qatorlari; "kerak bo'lganda qo'shiladi" jumlasi olib tashlanadi.

- [ ] **Step 3: To'liq tekshiruv**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:contract && pnpm test:e2e`
Expected: hammasi PASS.

- [ ] **Step 4: Commit** — `docs(plan): record MVP acceptance results and run e2e in CI`
