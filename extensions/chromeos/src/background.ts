import { reconcile } from './lock.ts';
import { raiseHelp, start } from './loop.ts';

// ChromeOS managed extension'ning service worker'i: ro'yxatdan o'tish, heartbeat, yumshoq dars bloki va yordam so'rovi.
// Listener'lar yuqori darajada va sinxron ulanadi: SW'ni uyg'otgan hodisa yo'qolmaydi.
const wake = () => {
  start();
  void reconcile();
};

// SW o'lgan bo'lsa alarm uni uyg'otadi (managed siyosat keyinroq kelishi ham shu yo'l bilan ushlanadi); lease alarm'i ham shu.
chrome.alarms.create('netschool-loop', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(wake);
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);
// Blokda o'quvchi boshqa tab yoki oynaga o'tsa blok sahifasi yana oldinga chiqadi.
chrome.tabs.onActivated.addListener(() => void reconcile());
chrome.windows.onCreated.addListener(() => void reconcile());
// Faqat o'z sahifalarimizdan (popup): boshqa kengaytma yoki sahifa yordam so'ray olmaydi.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || (message as { type?: unknown } | null)?.type !== 'help') return false;
  void raiseHelp()
    .then(respond)
    .catch(() => respond({ error: 'error' }));
  return true;
});
wake();
