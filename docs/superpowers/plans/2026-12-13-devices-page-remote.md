# Devices page remote control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** School admins open View/Control on any computer from the "Kompyuterlar" page, including computers without a room.

**Architecture:** The lessonless device route from admin-live-room accepts room-less devices (`remote_sessions.room_id` nullable, room events skipped); the devices page reuses `useRemoteViewer()`.

**Tech Stack:** NestJS + Drizzle (apps/api), React (apps/web), vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-devices-page-remote-design.md`

## Global Constraints

- Comments/docs in Uzbek; English conventional commits ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never stage AGENTS.md; `git add` by name.
- Migration via `cd apps/api && pnpm exec drizzle-kit generate`; generated SQL not hand-edited.
- Authorization target for room-less devices: `{ organizationId, siteId }` without `ownerUserId` (teacher, it_support, student denied).
- Every business record keeps `organization_id`; media never written to DB/outbox/audit.

## Review Focus

- A teacher or it_support opening a session on a room-less device → 403 `scope_denied`. (Task 1)
- Device assigned to a room between read and insert → 409, no session written. (Task 1)
- Closing a room-less session (admin close, lease expiry, unbind, retire) writes audit + `remote.revoke`, no room event, no crash. (Task 1)
- `it_support` on the devices page sees no remote buttons. (Task 2)

---

### Task 1: API — room-less lessonless sessions

**Files:** `apps/api/src/db/schema.ts` (`remoteSessions.roomId` nullable) + generated migration; `apps/api/src/modules/remote-sessions/remote-sessions.service.ts` (`openForDevice`, `#launch` target `roomId: string | null`, activation event ~line 530 only with a room), `apps/api/src/modules/remote-sessions/closing.ts` (room events / `lockRooms` / `notify.rooms` only for sessions with a room), `apps/api/src/modules/remote-sessions/reconciler.ts` and `apps/api/src/modules/events/events.service.ts` (check null-safety), `packages/contracts/src/api/v1/remote-sessions.ts` (`roomId` nullable if exposed). Test: `apps/api/test/remote-sessions-device.test.ts`.

- [ ] **Step 1: Failing tests:** admin opens view/control on a room-less device → 201, row `room_id` null, `lesson_id` null; teacher and it_support → 403; device moved into a room during open (reuse the existing `mesh.beforeList` race pattern) → 409 and no row; admin close / unbind / retire / lease expiry of a room-less session → closed with audit + `remote.revoke` outbox row and no `events` row; existing room-device tests unchanged.
- [ ] **Step 2:** `pnpm vitest run --project unit apps/api/test/remote-sessions-device.test.ts` — FAIL.
- [ ] **Step 3:** Implement per spec; remove the `Device is not in a room` 409.
- [ ] **Step 4:** focused remote-session tests (`remote-sessions*.test.ts`, `events*.test.ts`), `pnpm typecheck`, `pnpm lint` — PASS.
- [ ] **Step 5: Commit** `feat(api): lessonless remote sessions on computers without a room`.

### Task 2: Web — devices page View/Control

**Files:** `apps/web/src/admin/devices-page.tsx`; test `apps/web/test/devices-page.test.tsx` (create if missing, follow `room-page.test.tsx` patterns).

- [ ] **Step 1: Failing tests:** school_admin (org-wide, and same-site) sees "Ko'rish"/"Boshqarish" per device row, including a device with `roomId: null`, and clicking opens the device route (`POST /api/v1/devices/{id}/remote-sessions` with `{ mode }`); it_support sees no such buttons; school_admin of another site sees none for that site's device.
- [ ] **Step 2:** run the test — FAIL.
- [ ] **Step 3:** use `useRemoteViewer()` (`apps/web/src/classroom/remote-panel.tsx`): `viewer.actions(d.id, null, d.hostname)` in the row actions for admins of the device's site; render the viewer panel once.
- [ ] **Step 4:** test, `pnpm typecheck`, `pnpm exec biome check apps/web` — PASS.
- [ ] **Step 5: Commit** `feat(web): view and control computers from the devices page`.

### Task 3: Docs (controller)

ADR 0008 and 0011 short "Qo'shimcha" lines; admin-live-room spec "Maqsad emas" line points here.
