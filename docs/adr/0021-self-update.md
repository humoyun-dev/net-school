# ADR 0021: NetSchool'ni markazdan yangilash

Sana: 2026-12-08 · Holat: qabul qilingan (egasi 2026-12-08'da "o'z imzo kaliti" yo'lini tanladi) · Kontekst: spec §13 ("signed update va rollback"), P2e, ADR 0014, ADR 0018

## Muammo

Har yangi versiya har kompyuterga qo'lda o'rnatilardi. Yangilanish SYSTEM huquqida ishlaydi, shuning uchun uni kim bera olishi muhim.

## Qaror

- **Reliz kaliti (Ed25519)** faqat reliz yig'iladigan kompyuterda (`~/.netschool/update-signing.key`). Ochiq kalit Helper ichiga yig'iladi va hub sozlamasida (`UPDATE_PUBLIC_KEY`). Hub yoki admin paroli egallansa ham begona kod o'rnatilmaydi.
- **Paket (`.nsu`):** imzolangan manifest (maqsad, versiya, tartib raqami, arxitektura, zip o'lchami va SHA-256) va zip. Tartib raqami kompyuterdagidan katta bo'lmasa rad: eski imzoli versiyani qayta tarqatib bo'lmaydi (qaytarish kerak bo'lsa eski kod yangi raqam bilan qayta imzolanadi).
- **Tarqatish** P2g mexanizmi bilan (partiyalar, natija, pauza); `update` amali faqat bosh administratorga. Darsdagi kompyuterga berilmaydi.
- **Orqaga qaytarish:** o'rnatuvchi yangi Helper hub'dan javob olguncha eski nusxani saqlaydi; 3 daqiqada bo'lmasa qaytaradi. Natijani tirik qolgan Helper aytadi (`done` yoki `rolled_back`).

## Cheklovlar

- Faqat Windows x64. MeshAgent yangilanmaydi (spec: mustaqil ko'r-ko'rona auto-update yo'q).
- Birinchi marta qo'lda o'rnatiladi. Kalit yo'qolsa yoki almashtirilsa (eski kalit bilan o'tish relizi bo'lmasa) yana qo'lda.
- Dars boshlanishi bilan o'rnatish boshlanishi orasida kichik oyna qoladi.

## Sinov

2026-12-08, bitta noutbuk (Windows 11 Home, x64), hub'dan yuborilgan relizlar:

- **Yangilanish:** `296e52a-dirty` → `4a4a8e3.1796720987`, taxminan 30 soniyada `done`; Companion va MeshAgent ishlashda davom etdi.
- **Orqaga qaytarish:** ataylab buzilgan reliz (Helper dars holatini ololmaydi) o'rnatildi, 3 daqiqadan keyin eskisi o'zi qaytdi, natija `rolled_back`, Companion ishladi.

Sinalmagan: bir nechta kompyuterga partiyalab tarqatish, o'rnatish o'rtasida o'chib qolish, Pro/Education va ARM64.
