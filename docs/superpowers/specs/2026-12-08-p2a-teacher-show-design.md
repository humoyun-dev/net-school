# P2a — o'qituvchi ekranini sinfga uzatish — dizayn

Sana: 2026-12-08. **Holat: egasi `/goal` bilan davom etishni talab qilgach eng ehtiyotkor variant qurildi** (A;
o'z sertifikat tekshiruvisiz, CA Windows'ga; standart o'rnatishda o'chiq — [ADR 0020](../../adr/0020-teacher-screen-share.md)).
5-banddagi savollar egasining tekshiruvini kutadi.
Asos: spec §3 ("Self-hosted LiveKit SFU"), §5 (SFU sessiyalari alohida revoke), §11, yo'l xaritasi P2a.

## 1. Nima uchun tasdiq kerak

Bu ish mavjud xavfsizlik chegaralarini o'zgartiradi:

1. **O'quvchi dasturining tarmoq qulfi ochiladi.** Hozir Companion oynalari faqat `file:` yuklaydi
   (`connect-src 'none'`). Ekranni ko'rsatadigan oyna hub'ga WebRTC bilan ulanishi kerak.
2. **O'z sertifikat tekshiruvi yoziladi.** Companion hub CA'ga Node orqali ishonadi, Chromium esa uni bilmaydi.
3. **Yangi tarmoq xizmati:** LiveKit konteyneri, maktab tarmog'ida UDP port diapazoni va TCP 7881.
4. **Yangi bog'liqlik:** `livekit-client` (panel va Companion).

## 2. Yondashuvlar

- **A — LiveKit, signalizatsiya hub orqali (tavsiya).** API `/rtc` WebSocket'ni LiveKit'ga proxy qiladi: panel
  uchun bir origin va bitta TLS sertifikati; media UDP/TCP to'g'ridan-to'g'ri (DTLS-SRTP).
- B — LiveKit alohida port va sertifikat bilan: proxy kodi kam, lekin ikkinchi TLS sozlamasi va CSP o'zgarishi.
- C — SFU'siz: o'qituvchi ekranini miniatura kanali orqali sekin kadrlar bilan uzatish. Yangi server va ochiq port
  yo'q, lekin 1–2 fps — dars ko'rsatish uchun sifat past. Spec LiveKit'ni tanlagan.

## 3. Qarorlar (A uchun)

> Qurilgan variant [ADR 0020](../../adr/0020-teacher-screen-share.md)da: quyidagi o'z sertifikat tekshiruvi va
> `secrets/` bandlari **qilinmagan** (CA Windows'ga o'rnatiladi, kalit `.env`da).

- Hub: `POST/DELETE /api/v1/lessons/{id}/show` (dars egasi yoki bino admini). Token — HS256, qisqa umrli, xona =
  dars id'si; o'qituvchi faqat `screen_share` publish, o'quvchi faqat subscribe. Dars tugasa yoki "to'xtatish"
  bosilsa LiveKit xonasi o'chiriladi (outbox orqali, qayta urinish bilan) va bu testlanadi.
- Kompyuter ko'rsatuvni heartbeat'dagi `show` belgisidan biladi (kech qo'shilgan va qayta ulangan ham oladi) va
  o'z tokenini imzolangan so'rov bilan oladi.
- Companion: faqat bitta alohida oyna va alohida sessiya; faqat hub origin'iga (`wss`/`https`) so'rov;
  `setCertificateVerifyProc` zanjirni `hub-ca.pem` bo'yicha tekshiradi, mos kelmasa **rad etadi**; sandbox va
  contextIsolation o'zgarmaydi; boshqa hamma origin bekor qilinishini test isbotlaydi.
  Muqobil: hub CA'ni Windows ishonch omboriga o'rnatish — unda o'z tekshiruvimiz kerak emas, lekin har
  kompyuterda qo'shimcha o'rnatish qadami. **Sizning tanlovingiz.**
- LiveKit image digest bilan, npm versiyasi aniq pin. API kaliti compose `secrets/`da.
- Kadrlar hech qayerga yozilmaydi.

## 4. Mac'da tekshirib bo'lmaydigan narsalar

UDP media (Docker Desktop'da ishonchsiz), TURN, "cheklangan UDP" qabul bandi, 30 qabul qiluvchida tarmoq yuki.
Testlar TCP fallback bilan; qolgani real sinfda.

## 5. Savollar

1. A, B yoki C?
2. Companion uchun: o'z sertifikat tekshiruvi yoki CA'ni Windows'ga o'rnatish?
3. Maktab tarmog'ida UDP portlarni ochish mumkinmi?
