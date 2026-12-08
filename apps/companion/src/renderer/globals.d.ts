import type { NetschoolBridge } from '../preload/bridge.ts';
import type { NetschoolShowBridge } from '../preload/show-bridge.ts';

declare global {
  interface Window {
    netschool: NetschoolBridge;
    // Faqat o'qituvchi ekrani oynasida (show-preload).
    netschoolShow: NetschoolShowBridge;
  }
}
