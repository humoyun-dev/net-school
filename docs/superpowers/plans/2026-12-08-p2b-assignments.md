# P2b — topshiriq fayllari: amalga oshirish rejasi

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline).

**Goal:** Darsda fayl tarqatish va o'quvchi ishini yig'ish.

**Spec:** [2026-12-08-p2b-assignments-design.md](../specs/2026-12-08-p2b-assignments-design.md)

## Global Constraints

- DB'da faqat metadata; har yozuvda `organization_id`; auditda fayl mazmuni yo'q.
- Yuklash oqimi umumiy yordamchi orqali (`pipeline`, chegara, SHA-256) — P2g katalogi ham shuni ishlatadi.
- Qurilma tanasi e'lon qilingan `size`+`sha256` ga mos bo'lmasa diskda hech narsa qolmaydi.

## Review Focus

- `content-length`siz (chunked) so'rov imzo tekshiruvini chetlab tana o'tkaza olmaydi.
- Boshqa qurilma yoki boshqa dars faylini olib/yozib bo'lmaydi.
- Companion nomdan katalogdan tashqariga yozmaydi va mavjud faylni bosib ketmaydi.
- Katta yuklab olish dars bloklash buyrug'ini kechiktirmaydi.
- Kvota parallel yuklashda sezilarli oshib ketmaydi.

### Task 1: Hub (API)
- [ ] Umumiy oqim yordamchisi; `lesson_files`; endpointlar; `file.deliver`; tozalash → commit `feat(api): lesson files`
### Task 2: Companion
- [ ] `core/files.ts` (nom, saqlash, yuklash/topshirish), buyruq, oyna tugmasi → commit `feat(companion): receive and submit lesson files`
### Task 3: Panel
- [ ] "Fayllar" bo'limi → commit `feat(web): lesson files`
### Task 4: Hujjat va tekshiruv
- [ ] ADR 0019, yo'l xaritasi, compose volume → commit `docs: P2b lesson files`
