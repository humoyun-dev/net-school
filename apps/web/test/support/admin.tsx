import type { MeResponse } from '@netschool/contracts';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { ApiProvider } from '../../src/api/api-context.tsx';
import type { Api } from '../../src/api/client.ts';
import { SessionContextForTest } from '../../src/auth/session.tsx';
import { LocaleProvider } from '../../src/i18n/i18n.tsx';

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SITE = id(2);
export const OTHER_SITE = id(3);
export const AT = '2026-12-08T10:00:00.000Z';

export const orgAdmin: MeResponse = {
  user: { id: id(4), username: 'boss', displayName: 'Boss', mustChangePassword: false },
  organizationId: id(9),
  assignments: [{ role: 'school_admin', siteId: null }],
  roomIds: [],
};
export const siteAdmin: MeResponse = { ...orgAdmin, assignments: [{ role: 'school_admin', siteId: SITE }] };
export const siteIt: MeResponse = { ...orgAdmin, assignments: [{ role: 'it_support', siteId: SITE }] };

export const sites = [
  { id: SITE, name: 'Bosh bino', meshDomainId: null as string | null },
  { id: OTHER_SITE, name: 'Ikkinchi bino', meshDomainId: '' },
];

export interface Sent {
  method: string;
  path: string;
  body: unknown;
}
export interface Fake {
  get: (path: string) => unknown;
  send?: (method: string, path: string, body: unknown) => unknown;
}

// Soxta API: so'rovlarni yozib oladi; javobni test beradi (Error tashlasa — xato yo'li).
export function renderPage(element: ReactElement, me: MeResponse, fake: Fake, path = '/') {
  const gets: string[] = [];
  const sent: Sent[] = [];
  const api = {
    get: vi.fn(async (p: string) => {
      gets.push(p);
      const out = fake.get(p);
      if (out === undefined) throw new Error(`unexpected GET ${p}`);
      return out;
    }),
    send: vi.fn(async (method: string, p: string, body: unknown) => {
      sent.push({ method, path: p, body });
      return fake.send?.(method, p, body) ?? null;
    }),
    upload: vi.fn(async (p: string, file: Blob) => {
      sent.push({ method: 'UPLOAD', path: p, body: file });
      return fake.send?.('UPLOAD', p, file) ?? null;
    }),
  } as unknown as Api;
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: [path] });
  const view = render(
    <LocaleProvider initial="uz">
      <ApiProvider api={api}>
        <SessionContextForTest me={me}>
          <RouterProvider router={router} />
        </SessionContextForTest>
      </ApiProvider>
    </LocaleProvider>,
  );
  return { gets, sent, router, ...view };
}
