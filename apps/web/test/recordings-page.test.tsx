// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { RecordingsPage } from '../src/admin/recordings-page.tsx';
import { type Fake, id, renderPage, SITE, siteAdmin, siteIt, sites } from './support/admin.tsx';

const ROOM = id(20);
const T0 = Date.parse('2026-12-17T09:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const seg = (n: number, startMs: number, durationMs: number) => ({
  id: id(100 + n),
  seq: Math.floor(startMs / 1000),
  startedAt: iso(startMs),
  durationMs,
  size: 1000,
});
const lessons = [
  {
    lessonId: id(70),
    title: 'Algebra darsi',
    startedAt: iso(T0),
    endedAt: iso(T0 + 600_000),
    devices: [
      {
        deviceId: id(50),
        hostname: 'PC-101-01',
        // 1-bo'lak T0+60s da tugaydi, 2-si T0+90s da boshlanadi: 30 s uzilish; 3-si ulanib ketadi.
        segments: [seg(2, T0 + 90_000, 60_000), seg(1, T0, 60_000), seg(3, T0 + 150_000, 60_000)],
      },
    ],
  },
];
const fake: Fake = {
  get: (p) => {
    if (p === '/api/v1/sites') return { sites };
    if (p === `/api/v1/sites/${SITE}/rooms`) return { rooms: [{ id: ROOM, siteId: SITE, name: '101-xona' }] };
    if (p === `/api/v1/rooms/${ROOM}/recordings`) return lessons;
    return undefined;
  },
};

const fetchMock = vi.fn(async () => new Response(new Blob(['x'])));
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = vi.fn(() => 'blob:seg');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

describe('recordings page', () => {
  test('school admin sees lessons, computers, segments and one time gap', async () => {
    renderPage(<RecordingsPage />, siteAdmin, fake);
    expect(await screen.findByText('Algebra darsi')).toBeTruthy();
    expect(screen.getByText('PC-101-01')).toBeTruthy();
    // Faqat 1-2 orasida uzilish; 2-3 orasi ulangan (seq emas, vaqt bo'yicha).
    expect(screen.getAllByText(/uzilgan/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Ijro etish' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`/api/v1/recordings/${id(101)}/content`, expect.anything()),
    );
  });

  test('it_support is denied', async () => {
    const { gets } = renderPage(<RecordingsPage />, siteIt, fake);
    expect(await screen.findByText(/ruxsat|Ruxsat/)).toBeTruthy();
    expect(screen.queryByText('Algebra darsi')).toBeNull();
    expect(gets.some((p) => p.includes('recordings'))).toBe(false);
  });
});
