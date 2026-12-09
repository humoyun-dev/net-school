// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { CampusesPage } from '../src/admin/campuses-page.tsx';
import { type Fake, id, orgAdmin, renderPage } from './support/admin.tsx';

afterEach(cleanup);

const HUB = id(50);
const SITE = id(60);
const SITE2 = id(62);
const ROOM = id(61);
const hub = (over = {}) => ({
  id: HUB,
  name: 'Shimoliy kampus',
  claimedAt: '2026-12-01T08:00:00.000Z',
  revokedAt: null,
  lastSyncAt: '2026-12-09T09:30:00.000Z',
  stale: false,
  devices: { total: 3, online: 2 },
  policyFailed: 0,
  ...over,
});
const device = (n: number, siteId: string, roomId: string | null) => ({
  id: id(70 + n),
  siteId,
  roomId,
  hostname: `PC-${n}`,
  os: null,
  online: true,
  lastSeenAt: null,
  helperVersion: null,
  policy: null,
});
const snapshot = {
  hubVersion: '1.4.0',
  takenAt: '2026-12-09T09:30:00.000Z',
  sites: [
    {
      id: SITE,
      name: 'Shimoliy bino',
      baseline: {
        version: 3,
        document: { schemaVersion: 1, web: { blocked: ['games.example'] }, os: { blockAppInstall: false } },
      },
    },
    { id: SITE2, name: 'Janubiy bino' },
  ],
  rooms: [{ id: ROOM, siteId: SITE, name: '201-xona' }],
  devices: [device(1, SITE, ROOM), device(2, SITE, null), device(3, SITE2, null)],
  activeLessons: 0,
};
const action = (n: number, over = {}) => ({
  id: id(300 + n),
  hubId: HUB,
  kind: 'power',
  payload: { type: 'shutdown', scope: { kind: 'sites', siteIds: [SITE] }, confirmDeviceCount: 2 },
  requestedBy: { id: id(4), name: 'Boss' },
  createdAt: '2026-12-09T10:00:00.000Z',
  expiresAt: '2026-12-09T10:15:00.000Z',
  deliveredAt: null,
  status: 'pending',
  result: null,
  updatedAt: '2026-12-09T10:00:00.000Z',
  ...over,
});

const fake = (over: { hub?: object; actions?: object[] } & Partial<Fake> = {}): Fake => ({
  get: (p) => {
    if (p === '/api/v1/campus-hubs') return [hub(over.hub)];
    if (p === `/api/v1/campus-hubs/${HUB}`) return { ...hub(over.hub), snapshot, snapshotAt: snapshot.takenAt };
    if (p.startsWith(`/api/v1/campus-hubs/${HUB}/audit`)) return { events: [], next: null };
    if (p.startsWith(`/api/v1/campus-hubs/${HUB}/actions`)) return { actions: over.actions ?? [] };
    return undefined;
  },
  send: over.send,
});

async function openCampus(over: Parameters<typeof fake>[0] = {}) {
  const view = renderPage(<CampusesPage />, orgAdmin, fake(over));
  fireEvent.click(await screen.findByRole('button', { name: 'Shimoliy kampus' }));
  await screen.findByRole('heading', { name: 'Amallar' });
  return view;
}

describe('campus actions', () => {
  test('power action picks scope from the campus snapshot and confirms the device count', async () => {
    const { sent } = await openCampus({ send: () => action(1) });
    fireEvent.click(screen.getByRole('button', { name: 'Quvvat amali' }));
    const form = await screen.findByRole('dialog');
    fireEvent.click(within(form).getByLabelText('Qayta yuklash'));
    fireEvent.click(within(form).getByLabelText('Binolar'));
    const next = within(form).getByRole('button', { name: 'Davom etish' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(within(form).getByLabelText('Shimoliy bino'));
    fireEvent.click(next);
    // Shimoliy binoda 2 ta kompyuter (snapshot'dan): son qo'lda yoziladi.
    const confirm = await screen.findByRole('dialog', { name: 'Tasdiqlang: Qayta yuklash' });
    expect(within(confirm).getByText('2 ta kompyuter')).toBeTruthy();
    const ok = within(confirm).getByRole('button', { name: 'Tasdiqlash' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    fireEvent.change(within(confirm).getByLabelText('Qurilmalar sonini yozing'), { target: { value: '2' } });
    fireEvent.click(ok);
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: 'POST',
          path: `/api/v1/campus-hubs/${HUB}/actions`,
          body: {
            kind: 'power',
            payload: { type: 'reboot', scope: { kind: 'sites', siteIds: [SITE] }, confirmDeviceCount: 2 },
          },
        },
      ]),
    );
  });

  test('baseline editor starts from the campus site document and sends expectedVersion', async () => {
    const { sent } = await openCampus({ send: () => action(2, { kind: 'baseline' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Shimoliy bino: bazaviy siyosat' }));
    const form = await screen.findByRole('dialog');
    const blocked = within(form).getByLabelText('Bloklangan saytlar') as HTMLTextAreaElement;
    expect(blocked.value).toBe('games.example');
    fireEvent.change(blocked, { target: { value: 'games.example\nvideo.example' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Yuborish' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: `/api/v1/campus-hubs/${HUB}/actions`,
      body: {
        kind: 'baseline',
        payload: {
          siteId: SITE,
          expectedVersion: 3,
          document: { schemaVersion: 1, web: { blocked: ['games.example', 'video.example'] } },
        },
      },
    });
    expect(sent[0]?.body).not.toHaveProperty('payload.confirmDeviceCount');
  });

  test('enabling the app install block asks for the site device count and a site without a policy sends null', async () => {
    const { sent } = await openCampus({ send: () => action(2, { kind: 'baseline' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Shimoliy bino: bazaviy siyosat' }));
    const form = await screen.findByRole('dialog');
    fireEvent.click(within(form).getByLabelText("Dastur o'rnatish va o'chirishni taqiqlash"));
    fireEvent.click(within(form).getByRole('button', { name: 'Yuborish' }));
    const confirm = await screen.findByRole('dialog', { name: "Tasdiqlang: dastur o'rnatish taqiqi" });
    expect(sent).toEqual([]);
    fireEvent.change(within(confirm).getByLabelText('Qurilmalar sonini yozing'), { target: { value: '2' } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ payload: { expectedVersion: 3, confirmDeviceCount: 2 } });

    cleanup();
    const second = await openCampus({ send: () => action(3, { kind: 'baseline' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Janubiy bino: bazaviy siyosat' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yuborish' }));
    await waitFor(() => expect(second.sent).toHaveLength(1));
    expect(second.sent[0]?.body).toMatchObject({ payload: { siteId: SITE2, expectedVersion: null } });
  });

  test('actions list shows status and result summary and cancels a pending action', async () => {
    const pending = action(1);
    const running = action(2, {
      status: 'delivered',
      result: { code: null, summary: { total: 5, succeeded: 2, failed: 1, unknown: 0 } },
    });
    const done = action(3, {
      kind: 'baseline',
      payload: { siteId: SITE },
      status: 'done',
      result: { code: null, summary: { version: 4 } },
    });
    const noAnswer = action(4, { status: 'expired', result: { code: 'no_answer', summary: {} } });
    const notDelivered = action(5, { status: 'expired', result: { code: 'not_delivered', summary: {} } });
    const { sent } = await openCampus({
      actions: [pending, running, done, noAnswer, notDelivered],
      send: () => ({ ...pending, status: 'cancelled' }),
    });
    const list = await screen.findByRole('list', { name: "Amallar ro'yxati" });
    const rows = within(list).getAllByRole('listitem');
    expect(within(rows[0] as HTMLElement).getByText('Kutilmoqda')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText('Yetkazildi')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("jami 5, bajarildi 2, xato 1, noma'lum 0")).toBeTruthy();
    expect(within(rows[2] as HTMLElement).getByText('Bajarildi')).toBeTruthy();
    expect(
      within(rows[3] as HTMLElement).getByText("kampus javob bermadi; amal bajarilgan bo'lishi mumkin"),
    ).toBeTruthy();
    expect(within(rows[4] as HTMLElement).getByText('kampusga yetib bormadi')).toBeTruthy();
    // Faqat kutilayotgan amalni bekor qilish mumkin.
    expect(within(list).getAllByRole('button', { name: /^Bekor qilish/ })).toHaveLength(1);
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', { name: /^Bekor qilish: / }));
    await waitFor(() =>
      expect(sent).toEqual([
        { method: 'POST', path: `/api/v1/campus-hubs/${HUB}/actions/${pending.id}/cancel`, body: undefined },
      ]),
    );
  });

  test('actions are disabled for a stale or revoked campus with the reason shown', async () => {
    await openCampus({ hub: { stale: true } });
    expect(screen.getByText("Kampus eskirgan: amal yuborib bo'lmaydi")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Quvvat amali' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Shimoliy bino: bazaviy siyosat' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    cleanup();
    await openCampus({ hub: { revokedAt: '2026-12-09T10:00:00.000Z' } });
    expect(screen.getByText("Kampus uzilgan: amal yuborib bo'lmaydi")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Quvvat amali' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
