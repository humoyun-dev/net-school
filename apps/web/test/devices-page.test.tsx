// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DevicesPage } from '../src/admin/devices-page.tsx';
import {
  AT,
  type Fake,
  id,
  OTHER_SITE,
  orgAdmin,
  renderPage,
  SITE,
  siteAdmin,
  siteIt,
  sites,
} from './support/admin.tsx';

beforeEach(() => {
  // Viewer sessiya ochilgach renew timer Worker yaratadi; jsdom'da Worker yo'q.
  vi.stubGlobal(
    'Worker',
    class {
      onmessage = null;
      postMessage() {}
      terminate() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROOMED = id(50);
const LOOSE = id(51);
const device = (deviceId: string, hostname: string, roomId: string | null) => ({
  id: deviceId,
  siteId: SITE,
  roomId,
  hostname,
  enrolledAt: AT,
  companion: { presence: 'online', lastHeartbeatAt: AT },
  agent: 'online',
  capabilities: null,
});
const session = {
  id: id(1),
  lessonId: null,
  deviceId: LOOSE,
  actorUserId: id(4),
  mode: 'control',
  status: 'active',
  openedAt: AT,
  expiresAt: AT,
  closedAt: null,
  closeReason: null,
  lease: null,
};
const fake: Fake = {
  get: (p) => {
    if (p === '/api/v1/sites') return { sites };
    if (p === `/api/v1/sites/${SITE}/rooms`) return { rooms: [{ id: id(20), siteId: SITE, name: '101-xona' }] };
    if (p === `/api/v1/sites/${SITE}/devices`)
      return { devices: [device(ROOMED, 'PC-101-01', id(20)), device(LOOSE, 'PC-LOOSE', null)] };
    return undefined;
  },
  send: (_m, path) =>
    path.endsWith('/ticket') ? { url: 'https://hub:8444/rs/redeem?ticket=t1', expiresAt: AT } : session,
};
const row = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;

describe('devices page remote control', () => {
  test.each([
    ['org-wide admin', orgAdmin],
    ['site admin', siteAdmin],
  ])('%s sees View/Control on every row and opens the device route', async (_n, me) => {
    const { sent } = renderPage(<DevicesPage />, me, fake);
    const first = await row('PC-101-01');
    expect(within(first).getByRole('button', { name: "Ko'rish" })).toBeTruthy();
    const loose = await row('PC-LOOSE'); // roomId: null
    fireEvent.click(within(loose).getByRole('button', { name: 'Boshqarish' }));
    await waitFor(() =>
      expect(sent).toContainEqual({
        method: 'POST',
        path: `/api/v1/devices/${LOOSE}/remote-sessions`,
        body: { mode: 'control' },
      }),
    );
    expect(await screen.findByTitle('PC-LOOSE')).toBeTruthy();
    // Panel sahifada bitta.
    expect(screen.getAllByTitle(/PC-/)).toHaveLength(1);
  });

  test('a computer without MeshAgent has no View/Control', async () => {
    const unbound = {
      ...fake,
      get: (p: string) =>
        p === `/api/v1/sites/${SITE}/devices`
          ? { devices: [{ ...device(LOOSE, 'PC-LOOSE', null), agent: 'unbound' }] }
          : fake.get(p),
    };
    renderPage(<DevicesPage />, orgAdmin, unbound as typeof fake);
    const loose = await row('PC-LOOSE');
    expect(within(loose).queryByRole('button', { name: "Ko'rish" })).toBeNull();
    expect(within(loose).queryByRole('button', { name: 'Boshqarish' })).toBeNull();
  });

  test('it_support sees no View/Control', async () => {
    renderPage(<DevicesPage />, siteIt, fake);
    await row('PC-LOOSE');
    expect(screen.queryByRole('button', { name: "Ko'rish" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Boshqarish' })).toBeNull();
  });

  test("admin of another site gets none for this site's devices", async () => {
    const me = {
      ...orgAdmin,
      assignments: [
        { role: 'school_admin' as const, siteId: OTHER_SITE },
        { role: 'it_support' as const, siteId: SITE },
      ],
    };
    renderPage(<DevicesPage />, me, fake);
    await row('PC-LOOSE');
    expect(screen.queryByRole('button', { name: "Ko'rish" })).toBeNull();
  });
});
