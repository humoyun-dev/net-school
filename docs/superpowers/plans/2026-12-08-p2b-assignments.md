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

## Bajarish natijasi (2026-12-08)

Tekshiruv: `pnpm test` 1672 o'tdi / 9 skip; API testlari haqiqiy PostgreSQL 17'da 494/494; e2e 29, web 7, companion (haqiqiy Electron, macOS) 6. **Haqiqiy kompyuterda sinalmagan.**

Review: Critical yo'q. Tuzatildi: fayl yuborish dars tugashi bilan deadlock qilardi; uzilgan yuklab olish hech qachon takrorlanmasdi; bitta kompyuter butun tashkilot omborini to'ldira olardi (endi har darsda 20 fayl / 300 MiB, o'quvchi ishlari kvotaning 80%i, o'qituvchi faylni o'chira oladi); yo'nalishni almashtiruvchi belgilar `.exe`ni boshqa kengaytma qilib ko'rsatishi mumkin edi.

**Qarorlar (noto'g'ri bo'lsa nima bo'ladi):**
- Yuqoridagi chegaralar kodda qotirilgan — katta loyiha fayllari bilan ishlaydigan darsda yetmasligi mumkin.
- Panelda faqat xonaning oxirgi darsi fayllari: undan oldingi topshirilgan ishlar 30 kun saqlanadi, lekin paneldan olinmaydi.
- Companion bridge'iga `submitWork` qo'shildi.

**Qoldirilgan mayda kamchiliklar:**
- Server qulasa `.upload-*`, Companion qulasa `.part` fayllar qoladi (o'quvchiga ko'rinadi).
- `COM¹`, `CONIN$`, `nul .txt` kabi Windows nomlari tozalanmaydi (fayl papkadan chiqmaydi, lekin ochilmasligi mumkin).
- "Ishni topshirish" tugmasi uzoq yuklashda qayta faollashadi; jarayon ko'rsatkichi va xato sababi yo'q.
- Juda sekin tarmoqda 100 MiB yuklash Node'ning 5 daqiqalik chegarasiga urilishi mumkin.
- API javoblarida `nosniff` yo'q (`attachment` baribir ochilishga yo'l qo'ymaydi).
