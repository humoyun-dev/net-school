import { text } from './i18n.ts';
import { writeState } from './state.ts';

const NOTIFICATION_ID = 'netschool-message';
const MAX_LENGTH = 500;

// O'qituvchi xabari (`message.show`): bildirishnoma + popup uchun oxirgi xabar. Payload — Companion'dagi `messagePayload`
// bilan bir xil (faqat `text`, 1..500); noto'g'ri bo'lsa `error`, sikl buzilmaydi.
export async function showMessage(
  payload: unknown,
): Promise<{ status: 'succeeded' } | { status: 'failed'; reason: 'error' }> {
  const body = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<string, unknown>;
  const message = body.text;
  if (
    Object.keys(body).length !== 1 ||
    typeof message !== 'string' ||
    message.length < 1 ||
    message.length > MAX_LENGTH
  ) {
    return { status: 'failed', reason: 'error' };
  }
  try {
    await writeState({ lastMessage: { text: message, at: Date.now() } });
    // Bir xil id: yangi xabar oldingisini almashtiradi, tray to'lib ketmaydi.
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon.png'),
      title: text(chrome.i18n.getUILanguage()).messageTitle,
      message,
    });
    return { status: 'succeeded' };
  } catch {
    return { status: 'failed', reason: 'error' };
  }
}
