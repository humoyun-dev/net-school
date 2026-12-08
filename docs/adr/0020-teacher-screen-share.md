# ADR 0020: o'qituvchi ekranini sinfga uzatish

Sana: 2026-12-08 · Holat: qabul qilingan (egasi tekshiruvini kutmoqda) · Kontekst: P2a, spec §3, §5 · Dizayn: [p2a-teacher-show](../superpowers/specs/2026-12-08-p2a-teacher-show-design.md)

## Qaror

- **Standart o'rnatishda o'chiq.** LiveKit alohida `infra/compose/compose.media.yaml`da; usiz API'da media yo'q: panelda tugma, `/rtc` yo'li va ochiq portlar ham yo'q.
- Signalizatsiya hub'ning o'z TLS'i orqali (`/rtc` WebSocket proxy, panel cookie'si media serverga uzatilmaydi); media to'g'ridan-to'g'ri (DTLS-SRTP, UDP yoki TCP 7881).
- Token: HS256, 10 daqiqa, xona = dars. O'qituvchi faqat ekranini publish qiladi, kompyuter faqat tomosha qiladi. Xonani faqat hub yaratadi (`auto_create: false`); to'xtatish va dars tugashi xonani outbox orqali o'chiradi.
- **Companion:** faqat bitta alohida oyna va sessiya tarmoqqa chiqadi, faqat hub origin'iga. Sertifikat tekshiruvi **almashtirilmaydi** — hub CA'si Windows ishonch omboriga o'rnatiladi (fail-closed). Qolgan oynalar avvalgidek `connect-src 'none'`.
- Kadrlar hech qayerga yozilmaydi.
- LiveKit server 1.13.11 va `livekit-client` 2.24.1 — ikkalasi Apache-2.0.

## Cheklovlar

- UDP media, TURN va "cheklangan UDP" qabul bandi sinalmagan; 30 qabul qiluvchida yuk o'lchanmagan.
- Desktop qobig'idan ekran ulashib bo'lmaydi — brauzer panelidan.
- Ovoz uzatilmaydi.
- Haqiqiy Windows kompyuterida sinalmagan.
