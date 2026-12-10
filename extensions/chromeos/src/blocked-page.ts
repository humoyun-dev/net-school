import { text } from './i18n.ts';

// Cheklangan sayt o'rniga ko'rsatiladigan sahifa (P2c `blocked.html` naqshi): matn faqat textContent.
const t = text(chrome.i18n.getUILanguage());
document.title = t.blockedTitle;
const h1 = document.querySelector('h1');
const p = document.querySelector('p');
if (h1) h1.textContent = t.blockedTitle;
if (p) p.textContent = t.blockedBody;
