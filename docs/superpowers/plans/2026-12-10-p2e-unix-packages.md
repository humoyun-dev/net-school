# P2e macOS va Linux paketlari Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Companion + helper uchun `.deb`, `.rpm` va `.pkg` paketlari.

**Architecture:** `pack-win.mjs` naqshi; Linux paketlari Docker'da `dpkg-deb`/`rpmbuild`, macOS `pkgbuild` shu Mac'da.

**Tech Stack:** Node ESM skriptlar, `@electron/get`, Docker (debian/fedora), pkgbuild/codesign, vitest.

**Spec:** [2026-12-10-p2e-unix-packages-design.md](../specs/2026-12-10-p2e-unix-packages-design.md)

## Global Constraints
- Hujjat/izoh o'zbekcha; commit inglizcha conventional, `Co-Authored-By`; `AGENTS.md` stage qilinmaydi.
- Hech narsa egasining Mac'iga yoki haqiqiy kompyuterga o'rnatilmaydi (faqat Docker konteynerlari); repo'ga kalit/sertifikat yo'q; ishlayotgan compose (`netschool`) ga tegilmaydi.
- Windows paketlash (`pack-win.mjs`, `pnpm release`) o'zgarmaydi.
- Joylashuv ADR 0027 bilan bir xil (`layout.ForOS`).

## Review Focus
1. Paket o'chirilganda (`apt remove`, `dnf remove`) helper xizmati va fayllari qolib ketmaydi; yangilashda (`apt install` yangi versiya) helper kaliti va `device.json` saqlanadi.
2. macOS bundle o'zgartirilgach ishga tushadigan imzoga ega (ad-hoc), fuse'lar to'g'ri.
3. Postinst/prerm skriptlari xatoda aniq to'xtaydi, paket menejerini yarim holatda qoldirmaydi.

---

### Task 1: Linux paketlari
**Files:** `apps/companion/scripts/pack-linux.mjs` (+ `.d.mts`), umumiy qismlar `pack-win.mjs`dan ajratilsa — Windows natijasi baytma-bayt o'zgarmasin, `package.json` `pack:linux`, testlar.
- [ ] **Step 1: Testlar:** fayl ro'yxati va ruxsatlar (helper 0755 root), deb `control` va rpm spec matni, postinst/prerm (yangilashda `uninstall` chaqirilmaydi: deb `prerm` argumenti `remove`/`upgrade`, rpm `%preun` `$1`), fuse'lar.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS; integratsiya: ubuntu:24.04 da `.deb`, fedora:41 da `.rpm` o'rnatish/o'chirish skripti (Docker).
- [ ] **Step 5: Commit** `build(companion): package the Companion and helper for Linux`.

### Task 2: macOS paketi
**Files:** `apps/companion/scripts/pack-mac.mjs` (+ `.d.mts`), `package.json` `pack:mac`, testlar.
- [ ] **Step 1: Testlar:** Info.plist o'zgarishlari, bundle nomi, postinstall matni, payload fayl ro'yxati (`pkgutil --payload-files`), ad-hoc imzo (`codesign --verify`), fuse'lar.
- [ ] **Step 2–4:** FAIL → amalga oshiring → PASS (shu Mac'da yig'ish; **o'rnatmaslik**).
- [ ] **Step 5: Commit** `build(companion): package the Companion and helper for macOS`.

### Task 3: Hujjatlar
**Files:** `docs/install/linux.md`, `docs/install/macos.md` (paketdan o'rnatish), ADR 0029 (Unix paketlari), runbook qatorlari (`pending`), roadmap P2e qatori.
- [ ] **Step 1:** `pnpm test && pnpm typecheck && pnpm lint && node scripts/poc/matrix.mjs` → PASS.
- [ ] **Step 2: Commit** `docs(adr): record macOS and Linux packages`.
