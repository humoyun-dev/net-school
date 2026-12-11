export interface Config {
  hubOrigin: string;
  enrollmentToken: string;
}

// Qabul testi build'i: sozlama va qurilma id'si bundle'ga yozilgan (build.mjs `define`).
export interface TestBuild extends Config {
  machineId: string;
}

declare const NETSCHOOL_TEST_BUILD: TestBuild | null;
// Oddiy build'da `define` buni literal `null` qiladi (runtime'da global o'qilmaydi); vitest'da identifikator yo'q.
export const TEST_BUILD: TestBuild | null = typeof NETSCHOOL_TEST_BUILD === 'undefined' ? null : NETSCHOOL_TEST_BUILD;

// Faqat yalang'och https origin (https://host[:port]): TLS hech qachon o'chirilmaydi, yo'l va http qabul qilinmaydi.
function isHttpsOrigin(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    URL.canParse(value) &&
    new URL(value).protocol === 'https:' &&
    new URL(value).origin === value
  );
}

// Sozlama faqat `chrome.storage.managed`dan (admin siyosati). Boshqa manbaga qaytilmaydi: test build'da ham faqat
// bundle'dagi qiymat.
export async function loadConfig(): Promise<Config | null> {
  let raw: { hubOrigin?: unknown; enrollmentToken?: unknown };
  try {
    raw = TEST_BUILD ?? (await chrome.storage.managed.get(['hubOrigin', 'enrollmentToken']));
  } catch {
    return null;
  }
  const { hubOrigin, enrollmentToken } = raw;
  if (!isHttpsOrigin(hubOrigin) || typeof enrollmentToken !== 'string' || !enrollmentToken) return null;
  return { hubOrigin, enrollmentToken };
}
