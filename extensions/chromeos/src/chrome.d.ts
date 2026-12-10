// Ishlatiladigan chrome.* API'larining minimal tiplari (@types/chrome qo'shilmagan).
declare namespace chrome {
  namespace runtime {
    const onStartup: { addListener(fn: () => void): void };
    const onInstalled: { addListener(fn: () => void): void };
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
  }
  namespace alarms {
    function create(name: string, info: { periodInMinutes: number }): void;
    const onAlarm: { addListener(fn: (alarm: { name: string }) => void): void };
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
