// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { UsersPage } from '../src/admin/users-page.tsx';
import { type Fake, id, orgAdmin, renderPage, SITE, siteAdmin, sites } from './support/admin.tsx';

afterEach(cleanup);

const U = id(30);
const people = [
  {
    id: U,
    username: 'akarimov',
    displayName: 'A. Karimov',
    mustChangePassword: false,
    disabled: false,
    roles: [{ id: id(40), role: 'teacher', siteId: SITE }],
  },
  {
    id: id(31),
    username: 'stursunov',
    displayName: 'S. Tursunov',
    mustChangePassword: false,
    disabled: true,
    roles: [],
  },
];
const fake: Fake = {
  get: (p) => {
    if (p === '/api/v1/sites') return { sites };
    if (p.startsWith('/api/v1/users')) return { users: people };
    return undefined;
  },
  send: (_m, path) => (path.endsWith('/password-reset') ? { password: 'bir-martalik-parol' } : {}),
};
const dialog = () => screen.findByRole('dialog');
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

describe('users page', () => {
  test('the organization admin sees everyone and can search', async () => {
    const { gets } = renderPage(<UsersPage />, orgAdmin, fake);
    expect(await screen.findByText('A. Karimov')).toBeTruthy();
    expect(screen.getByText("O'qituvchi · Bosh bino")).toBeTruthy();
    expect(gets).toContain('/api/v1/users');
    fireEvent.change(screen.getByLabelText('Qidirish'), { target: { value: 'tursun' } });
    expect(screen.queryByText('A. Karimov')).toBeNull();
    expect(screen.getByText('S. Tursunov')).toBeTruthy();
  });

  test('a site admin lists the own site only', async () => {
    const { gets } = renderPage(<UsersPage />, siteAdmin, fake);
    await screen.findByText('A. Karimov');
    expect(gets).not.toContain('/api/v1/users');
    expect(gets).toContain(`/api/v1/users?siteId=${SITE}`);
  });

  test('a new user gets a generated password shown once', async () => {
    const { sent } = renderPage(<UsersPage />, orgAdmin, fake);
    await press("Foydalanuvchi qo'shish");
    const d = await dialog();
    fireEvent.change(within(d).getByLabelText('Ism'), { target: { value: 'Yangi Odam' } });
    fireEvent.change(within(d).getByLabelText('Login'), { target: { value: 'yangi' } });
    fireEvent.click(within(d).getByRole('button', { name: "Qo'shish" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0]?.body as { password: string };
    expect(body.password).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/users',
      body: { username: 'yangi', displayName: 'Yangi Odam', roles: [{ role: 'teacher', siteId: SITE }] },
    });
    expect(await screen.findByText(body.password)).toBeTruthy();
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Yopish' }));
    await waitFor(() => expect(screen.queryByText(body.password)).toBeNull());
  });

  test('a password reset asks first and shows the result once', async () => {
    const { sent } = renderPage(<UsersPage />, orgAdmin, fake);
    await press('A. Karimov parolini tiklash');
    expect(sent).toEqual([]);
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Tasdiqlash' }));
    expect(await screen.findByText('bir-martalik-parol')).toBeTruthy();
    expect(sent[0]).toMatchObject({ method: 'POST', path: `/api/v1/users/${U}/password-reset` });
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Yopish' }));
    await waitFor(() => expect(screen.queryByText('bir-martalik-parol')).toBeNull());
  });

  test('disabling asks first; enabling does not', async () => {
    const { sent } = renderPage(<UsersPage />, orgAdmin, fake);
    await press("A. Karimovni o'chirib qo'yish");
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await press('S. Tursunovni yoqish');
    await waitFor(() =>
      expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
        ['PATCH', `/api/v1/users/${U}`, { disabled: true }],
        ['PATCH', `/api/v1/users/${id(31)}`, { disabled: false }],
      ]),
    );
  });

  test('roles are added and removed with confirmation', async () => {
    const { sent } = renderPage(<UsersPage />, orgAdmin, fake);
    await press('A. Karimov rollari');
    const d = await dialog();
    fireEvent.change(within(d).getByLabelText('Rol'), { target: { value: 'it_support' } });
    fireEvent.click(within(d).getByRole('button', { name: "Rol qo'shish" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    fireEvent.click(within(d).getByRole('button', { name: "O'qituvchi · Bosh binoni olish" }));
    expect(sent).toHaveLength(1);
    fireEvent.click(within(d).getByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() =>
      expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
        ['POST', `/api/v1/users/${U}/roles`, { role: 'it_support', siteId: SITE }],
        ['DELETE', `/api/v1/users/${U}/roles/${id(40)}`, undefined],
      ]),
    );
  });
});
