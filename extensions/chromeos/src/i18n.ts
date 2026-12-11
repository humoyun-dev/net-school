// Blok sahifasi va popup matni (uz/ru/en), brauzer tiliga ko'ra; standart — o'zbekcha (P2c naqshi).
const uz = {
  lockTitle: 'Dars bloklangan',
  lockBody: "O'qituvchi kompyuterlarni vaqtincha blokladi. Iltimos, o'qituvchini tinglang.",
  unlocked: 'Blok olindi. Bu sahifani yopishingiz mumkin.',
  help: "Yordam so'rash",
  helpSent: "Yordam so'raldi. O'qituvchi ko'radi.",
  noLesson: "Hozir dars yo'q.",
  helpFailed: "So'rov yuborilmadi. Birozdan keyin qayta urinib ko'ring.",
  online: 'Maktab tizimiga ulangan',
  offline: "Maktab tizimi bilan aloqa yo'q",
  notEnrolled: "Kompyuter ro'yxatdan o'tmagan",
  messageTitle: "O'qituvchi xabari",
  messageLabel: 'Xabar',
  blockedTitle: 'Sayt cheklangan',
  blockedBody: "O'qituvchi yoki IT admin bu saytni cheklagan.",
};

export type Text = Record<keyof typeof uz, string>;

const TEXT: Record<'uz' | 'ru' | 'en', Text> = {
  uz,
  ru: {
    lockTitle: 'Урок заблокирован',
    lockBody: 'Учитель временно заблокировал компьютеры. Пожалуйста, слушайте учителя.',
    unlocked: 'Блокировка снята. Эту страницу можно закрыть.',
    help: 'Попросить помощь',
    helpSent: 'Запрос отправлен. Учитель его увидит.',
    noLesson: 'Сейчас нет урока.',
    helpFailed: 'Запрос не отправлен. Попробуйте чуть позже.',
    online: 'Подключено к школьной системе',
    offline: 'Нет связи со школьной системой',
    notEnrolled: 'Компьютер не зарегистрирован',
    messageTitle: 'Сообщение учителя',
    messageLabel: 'Сообщение',
    blockedTitle: 'Сайт ограничен',
    blockedBody: 'Учитель или IT-администратор ограничил этот сайт.',
  },
  en: {
    lockTitle: 'Lesson locked',
    lockBody: 'Your teacher has locked the computers for now. Please listen to your teacher.',
    unlocked: 'The lock is off. You can close this page.',
    help: 'Ask for help',
    helpSent: 'Help requested. Your teacher will see it.',
    noLesson: 'There is no lesson right now.',
    helpFailed: 'The request was not sent. Please try again shortly.',
    online: 'Connected to the school system',
    offline: 'No connection to the school system',
    notEnrolled: 'This computer is not enrolled',
    messageTitle: 'Message from your teacher',
    messageLabel: 'Message',
    blockedTitle: 'Site restricted',
    blockedBody: 'Your teacher or IT admin has restricted this site.',
  },
};

export function text(language: string): Text {
  const lang = language.toLowerCase().slice(0, 2);
  return lang === 'ru' || lang === 'en' ? TEXT[lang] : TEXT.uz;
}
