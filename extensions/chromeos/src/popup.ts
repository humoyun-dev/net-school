import { text } from './i18n.ts';
import { readState } from './state.ts';

// Popup hech narsani imzolamaydi: yordam so'rovini service worker yuboradi (imzo va timestamp tartibi faqat worker'da).
const t = text(chrome.i18n.getUILanguage());
const status = document.getElementById('status');
const help = document.getElementById('help') as HTMLButtonElement | null;
const result = document.getElementById('result');
const message = document.getElementById('message');

const [enrollment, state, last] = await Promise.all([
  readState('enrollment'),
  readState('status'),
  readState('lastMessage'),
]);
// textContent: o'qituvchi matni HTML sifatida talqin qilinmaydi.
if (message && last) message.textContent = `${t.messageLabel}: ${last.text}`;
if (status) status.textContent = !enrollment ? t.notEnrolled : state?.online ? t.online : t.offline;
if (result && state?.help) result.textContent = t.helpSent;
if (help) {
  help.textContent = t.help;
  help.addEventListener('click', async () => {
    help.disabled = true;
    const res = (await chrome.runtime.sendMessage({ type: 'help' }).catch(() => undefined)) as
      | { ok: true }
      | { error: string }
      | undefined;
    if (result) {
      result.textContent = res && 'ok' in res ? t.helpSent : res?.error === 'conflict' ? t.noLesson : t.helpFailed;
    }
    help.disabled = false;
  });
}
