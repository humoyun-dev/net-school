import type { CapabilityReport } from '@netschool/contracts';
import { ensureEnrolled } from './enroll.ts';

// ChromeOS managed extension'ning service worker'i. Hozircha faqat ro'yxatdan o'tish; heartbeat, capability
// hisoboti, dars bloki va yordam so'rovi 3-vazifada ulanadi. Hisobot halol: hali hech qanday imkoniyat yo'q.
const REPORT: CapabilityReport = {
  protocolVersion: 1,
  os: 'chromeos',
  architecture: 'unknown',
  desktopSession: null,
  capabilities: {},
};

const run = () => void ensureEnrolled(REPORT).catch(() => undefined);
// SW o'lgan bo'lsa ham alarm uni uyg'otadi (managed siyosat keyinroq kelishi ham shu yo'l bilan ushlanadi).
chrome.alarms.create('netschool-enroll', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(run);
chrome.runtime.onStartup.addListener(run);
chrome.runtime.onInstalled.addListener(run);
run();
