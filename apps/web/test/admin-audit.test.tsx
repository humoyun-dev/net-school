// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { AuditPage } from '../src/admin/audit-page.tsx';
import { AT, type Fake, id, orgAdmin, renderPage, SITE, siteAdmin, sites } from './support/admin.tsx';

afterEach(cleanup);

const ROOM = id(20);
const event = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(100 + n),
  at: AT,
  siteId: SITE,
  actorUserId: id(4),
  actorName: 'Boss',
  action: 'room.create',
  targetType: 'room',
  targetId: ROOM,
  result: 'succeeded',
  correlationId: `corr-${n}`,
  details: { n },
  ...over,
});
const device = {
  id: id(50),
  siteId: SITE,
  roomId: null,
  hostname: 'PC-101-07',
  enrolledAt: AT,
  companion: { presence: 'online', lastHeartbeatAt: AT },
  agent: 'online',
  capabilities: null,
};
const fake: Fake = {
  get: (p) => {
    if (p === '/api/v1/sites') return { sites };
    if (p === `/api/v1/sites/${SITE}/rooms`) return { rooms: [{ id: ROOM, siteId: SITE, name: '101-xona' }] };
    if (p.endsWith('/rooms')) return { rooms: [] };
    if (p === `/api/v1/sites/${SITE}/devices`) return { devices: [device] };
    if (p.endsWith('/devices')) return { devices: [] };
    if (p.startsWith('/api/v1/users')) return { users: [] };
    if (p.startsWith('/api/v1/audit-events')) {
      if (p.includes('before=next'))
        return {
          events: [event(2, { action: 'x.unknown', actorName: null, actorUserId: null, result: 'denied' })],
          nextCursor: null,
        };
      const retired = event(3, { action: 'device.retire', targetType: 'device', targetId: id(50) });
      return { events: [event(1), retired], nextCursor: 'next' };
    }
    return undefined;
  },
};

describe('audit page', () => {
  test('shows names, translated actions and details', async () => {
    renderPage(<AuditPage />, orgAdmin, fake);
    expect(await screen.findByText('Xona yaratildi')).toBeTruthy();
    expect(await screen.findByText('101-xona')).toBeTruthy();
    expect(screen.getByText('PC-101-07')).toBeTruthy();
    expect(screen.getAllByText('Boss')).toHaveLength(2);
    expect(screen.queryByText(/corr-1/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Xona yaratildi/ }));
    expect(screen.getByText(/corr-1/)).toBeTruthy();
  });

  test('loads more with the cursor and keeps unknown actions raw', async () => {
    renderPage(<AuditPage />, orgAdmin, fake);
    fireEvent.click(await screen.findByRole('button', { name: "Ko'proq yuklash" }));
    expect(await screen.findByText('x.unknown')).toBeTruthy();
    expect(screen.getByText('Xona yaratildi')).toBeTruthy();
    expect(screen.getByText('Tizim yoki qurilma')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "Ko'proq yuklash" })).toBeNull();
  });

  test('filters go into the query', async () => {
    const { gets } = renderPage(<AuditPage />, orgAdmin, fake);
    await screen.findByText('Xona yaratildi');
    fireEvent.change(screen.getByLabelText('Amal turi'), { target: { value: 'power' } });
    fireEvent.change(screen.getByLabelText('Bino'), { target: { value: SITE } });
    await waitFor(() => expect(gets).toContain(`/api/v1/audit-events?siteId=${SITE}&action=power.*`));
    // "Tokenlar" guruhi ChromeOS tokenlarini ham oladi.
    fireEvent.change(screen.getByLabelText('Amal turi'), { target: { value: 'enrollment' } });
    await waitFor(() =>
      expect(gets).toContain(`/api/v1/audit-events?siteId=${SITE}&action=enrollment.*,chromeos_token.*`),
    );
  });

  test('a site admin cannot ask for the whole university', async () => {
    const { gets } = renderPage(<AuditPage />, siteAdmin, fake);
    await screen.findByText('Xona yaratildi');
    expect(gets.filter((p) => p.startsWith('/api/v1/audit-events'))).toEqual([`/api/v1/audit-events?siteId=${SITE}`]);
    const siteSelect = screen.getByLabelText('Bino') as HTMLSelectElement;
    expect([...siteSelect.options].map((o) => o.value)).toEqual([SITE]);
  });
});
