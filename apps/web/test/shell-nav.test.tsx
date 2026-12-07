// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { Shell } from '../src/layout/shell.tsx';
import { orgAdmin, renderPage, siteAdmin, siteIt, sites } from './support/admin.tsx';

afterEach(cleanup);

const fake = { get: (p: string) => (p === '/api/v1/sites' ? { sites } : { rooms: [] }) };
const links = ['Dasturlar', 'Kompyuterlar', 'Binolar va xonalar', 'Foydalanuvchilar', 'Audit'];
const shown = () => links.filter((name) => screen.queryByRole('link', { name }));

describe('admin links in the sidebar', () => {
  test('administrators see all, IT support software and computers, a teacher none', () => {
    const teacher = { ...orgAdmin, assignments: [{ role: 'teacher' as const, siteId: sites[0]?.id ?? null }] };
    for (const [me, expected] of [
      [orgAdmin, links],
      [siteAdmin, links],
      [siteIt, ['Dasturlar', 'Kompyuterlar']],
      [teacher, []],
    ] as const) {
      renderPage(<Shell />, me, fake);
      expect(shown()).toEqual(expected);
      cleanup();
    }
  });
});
