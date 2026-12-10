// Ishlatiladigan chrome.* API'larining minimal tiplari (@types/chrome qo'shilmagan).
declare namespace chrome {
  namespace runtime {
    const id: string;
    function getURL(path: string): string;
    function sendMessage(message: unknown): Promise<unknown>;
    const onStartup: { addListener(fn: () => void): void };
    const onInstalled: { addListener(fn: () => void): void };
    // `true` qaytarilsa javob keyinroq `respond` bilan beriladi.
    const onMessage: {
      addListener(
        fn: (message: unknown, sender: { id?: string }, respond: (response: unknown) => void) => boolean,
      ): void;
    };
  }
  namespace storage {
    interface Area {
      get(keys?: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    // Faqat admin siyosati (Google Admin) yozadi; kengaytma va o'quvchi o'zgartira olmaydi.
    const managed: Area;
    const local: Area;
    const onChanged: { addListener(fn: (changes: Record<string, unknown>, areaName: string) => void): void };
  }
  namespace alarms {
    function create(name: string, info: { periodInMinutes?: number; when?: number }): void;
    function clear(name: string): Promise<boolean>;
    const onAlarm: { addListener(fn: (alarm: { name: string }) => void): void };
  }
  namespace tabs {
    interface Tab {
      id: number;
      windowId: number;
      active: boolean;
      url?: string;
      pendingUrl?: string;
    }
    function query(query: object): Promise<Tab[]>;
    function create(props: { windowId?: number; url: string; active?: boolean }): Promise<Tab>;
    function update(tabId: number, props: { active?: boolean }): Promise<Tab>;
    function remove(tabId: number): Promise<void>;
    function goBack(tabId: number): Promise<void>;
    // Faol tab (hozirgi oyna), data: URL. Chrome sekundiga ko'pi bilan 2 chaqiruvga ruxsat beradi.
    function captureVisibleTab(
      windowId: number | undefined,
      options: { format: 'jpeg'; quality: number },
    ): Promise<string>;
    const onActivated: { addListener(fn: () => void): void };
  }
  namespace windows {
    function getAll(query: { windowTypes: 'normal'[] }): Promise<{ id: number }[]>;
    const onCreated: { addListener(fn: () => void): void };
  }
  namespace declarativeNetRequest {
    function updateSessionRules(options: { removeRuleIds?: number[]; addRules?: unknown[] }): Promise<void>;
    function updateDynamicRules(options: { removeRuleIds?: number[]; addRules?: unknown[] }): Promise<void>;
    function getDynamicRules(): Promise<{ id: number }[]>;
  }
  namespace notifications {
    function create(
      id: string,
      options: { type: 'basic'; iconUrl: string; title: string; message: string },
    ): Promise<string>;
  }
  namespace i18n {
    function getUILanguage(): string;
  }
  // Faqat boshqariladigan ChromeOS'da majburan o'rnatilgan kengaytmaga beriladi; boshqa joyda yo'q.
  const enterprise:
    | {
        deviceAttributes?: Record<
          'getDirectoryDeviceId' | 'getDeviceHostname' | 'getDeviceAssetId' | 'getDeviceSerialNumber',
          (callback: (value: string) => void) => void
        >;
      }
    | undefined;
}
