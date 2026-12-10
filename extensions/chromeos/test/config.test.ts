import { afterEach, describe, expect, test, vi } from 'vitest';
import { CONFIG, install, TOKEN } from './fakes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const loadConfig = async () => (await import('../src/config.ts')).loadConfig();

describe('managed config', () => {
  test('config comes only from managed storage and requires an https hub origin', async () => {
    // O'quvchi yoza oladigan joylardagi qiymat hisobga olinmaydi.
    const { chrome } = install();
    Object.assign(chrome.storage.local.data, CONFIG);
    Object.assign(chrome.storage.sync.data, CONFIG);
    expect(await loadConfig()).toBeNull();

    for (const hubOrigin of ['http://hub.school.example', 'https://hub.school.example/api', 'hub.school.example']) {
      install({ managed: { hubOrigin, enrollmentToken: TOKEN } });
      expect(await loadConfig()).toBeNull();
    }
    install({ managed: { hubOrigin: CONFIG.hubOrigin, enrollmentToken: '' } });
    expect(await loadConfig()).toBeNull();

    install({ managed: { ...CONFIG, extra: 'ignored' } });
    expect(await loadConfig()).toEqual(CONFIG);

    const broken = install();
    broken.chrome.storage.managed.get = async () => {
      throw new Error('managed storage unavailable');
    };
    expect(await loadConfig()).toBeNull();
  });

  test('a test build uses only the config baked into the bundle', async () => {
    install({ managed: { hubOrigin: 'https://other.example', enrollmentToken: TOKEN } });
    vi.stubGlobal('NETSCHOOL_TEST_BUILD', { ...CONFIG, machineId: 'test-machine' });
    expect(await loadConfig()).toEqual(CONFIG);

    vi.resetModules();
    vi.stubGlobal('NETSCHOOL_TEST_BUILD', { ...CONFIG, hubOrigin: 'http://hub.school.example', machineId: 'm' });
    expect(await loadConfig()).toBeNull(); // test build'da ham TLS majburiy
  });
});
