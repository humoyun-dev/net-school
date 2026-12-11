import { text } from './i18n.ts';
import { readState } from './state.ts';

// Blok sahifasi: o'qituvchi matni (bo'lmasa standart matn). Matn faqat textContent — HTML sifatida o'qilmaydi.
const t = text(chrome.i18n.getUILanguage());
const title = document.getElementById('title');
const message = document.getElementById('message');

async function render(): Promise<void> {
  const lock = await readState('lock');
  document.title = t.lockTitle;
  if (title) title.textContent = t.lockTitle;
  if (message) message.textContent = lock?.locked ? (lock.message ?? t.lockBody) : t.unlocked;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'lock' in changes) void render();
});
void render();
