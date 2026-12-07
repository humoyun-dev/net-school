import { passwordResetResponseSchema, type User, userSchema } from '@netschool/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../ui/dialog.tsx';
import { Field, Input, Select } from '../ui/input.tsx';
import { FormDialog, type Site, useAdminSites, useLoad } from './common.tsx';
import { CopyButton, SecretOnce } from './secret-once.tsx';

const usersSchema = z.object({ users: z.array(userSchema) });
type Role = User['roles'][number]['role'];

// 16 belgi, chalkashadigan belgilarsiz: admin parol o'ylab topmaydi.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export function generatePassword(): string {
  const limit = 256 - (256 % ALPHABET.length);
  let out = '';
  while (out.length < 16) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && out.length < 16) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

export function UsersPage() {
  return (
    <RequireRole anyOf={['school_admin']}>
      <UsersPanel />
    </RequireRole>
  );
}

function useRoleName(sites: Site[]) {
  const t = useT();
  return (r: { role: Role; siteId: string | null }) =>
    `${t(`role.${r.role}`)} · ${r.siteId === null ? t('role.orgWide') : (sites.find((s) => s.id === r.siteId)?.name ?? '…')}`;
}

// Rol + bino tanlagich. Org admin "Butun universitet"ni faqat admin roliga tanlay oladi.
function RoleFields(props: {
  sites: Site[];
  orgWide: boolean;
  value: { role: Role; siteId: string | null };
  onChange: (value: { role: Role; siteId: string | null }) => void;
}) {
  const t = useT();
  // Bino admini school_admin bera olmaydi (authorize qoidasi).
  const roles: Role[] = props.orgWide ? ['teacher', 'it_support', 'school_admin'] : ['teacher', 'it_support'];
  const first = props.sites[0]?.id ?? null;
  return (
    <div className="flex flex-wrap gap-2">
      <Field label={t('users.role')}>
        <Select
          value={props.value.role}
          onChange={(e) => {
            const role = e.target.value as Role;
            props.onChange({
              role,
              siteId: role === 'school_admin' ? props.value.siteId : (props.value.siteId ?? first),
            });
          }}
        >
          {roles.map((r) => (
            <option key={r} value={r}>
              {t(`role.${r}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('users.site')}>
        <Select
          value={props.value.siteId ?? ''}
          onChange={(e) => props.onChange({ ...props.value, siteId: e.target.value || null })}
        >
          {props.orgWide && props.value.role === 'school_admin' && <option value="">{t('role.orgWide')}</option>}
          {props.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

type Open =
  | { kind: 'create' }
  | { kind: 'roles'; user: User }
  | { kind: 'reset'; user: User }
  | { kind: 'disable'; user: User }
  | { kind: 'password'; name: string; password: string };

function UsersPanel() {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const { sites, orgWide, error: sitesError } = useAdminSites(['school_admin']);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Open | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const roleName = useRoleName(sites ?? []);
  // Org admin default "Hammasi"; bino admini faqat o'z binosi (API shuni talab qiladi).
  const siteId = filter || (orgWide ? '' : (sites?.[0]?.id ?? null));
  const users = useLoad(siteId === null ? null : `users:${siteId}`, (signal) =>
    api.get(`/api/v1/users${siteId ? `?siteId=${siteId}` : ''}`, usersSchema, signal),
  );
  const needle = search.trim().toLowerCase();
  const shown = users.data?.users.filter(
    (u) => u.displayName.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle),
  );
  const close = () => setOpen(null);
  const enable = async (u: User) => {
    setFailed(null);
    try {
      await api.send('PATCH', `/api/v1/users/${u.id}`, { disabled: false }, null);
      users.reload();
    } catch (err) {
      setFailed(errorText(err));
    }
  };
  const problem = failed ?? (sitesError || users.error ? errorText(sitesError ?? users.error) : null);

  return (
    <>
      <Toolbar title={t('nav.users')} subtitle={t('users.subtitle')}>
        <Select aria-label={t('users.site')} value={siteId ?? ''} onChange={(e) => setFilter(e.target.value)}>
          {orgWide && <option value="">{t('common.all')}</option>}
          {sites?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Input
          aria-label={t('users.search')}
          placeholder={t('users.search')}
          className="w-44"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button disabled={!sites?.length} onClick={() => setOpen({ kind: 'create' })}>
          {t('users.add')}
        </Button>
      </Toolbar>
      <div className="flex flex-col gap-3 p-5">
        {problem && <Notice tone="error">{problem}</Notice>}
        {siteId && <p className="text-[11px] text-muted-foreground">{t('users.rolesHere')}</p>}
        {!users.data && !problem && <Notice>{t('common.loading')}</Notice>}
        {shown?.length === 0 && <Notice>{t('users.empty')}</Notice>}
        {shown && shown.length > 0 && (
          <ul className="group-box">
            {shown.map((u) => (
              <li key={u.id} className="group-row flex-wrap">
                <span className="w-44 truncate text-[13px] font-medium">{u.displayName}</span>
                <span className="w-28 truncate text-[12px] text-muted-foreground">{u.username}</span>
                <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                  {u.roles.map((r) => (
                    <Badge key={r.id}>{roleName(r)}</Badge>
                  ))}
                </span>
                <Badge tone={u.disabled ? 'danger' : 'success'}>
                  {u.disabled ? t('users.disabled') : t('users.active')}
                </Badge>
                <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: 'roles', user: u })}>
                  {t('users.roles', { name: u.displayName })}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'reset', user: u })}>
                  {t('users.reset', { name: u.displayName })}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => (u.disabled ? void enable(u) : setOpen({ kind: 'disable', user: u }))}
                >
                  {t(u.disabled ? 'users.enable' : 'users.disable', { name: u.displayName })}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {open?.kind === 'create' && sites && (
        <CreateUser
          sites={sites}
          orgWide={orgWide}
          onCreated={(name, password) => {
            users.reload();
            setOpen({ kind: 'password', name, password });
          }}
          onClose={() => setOpen((o) => (o?.kind === 'create' ? null : o))}
        />
      )}
      {open?.kind === 'roles' && sites && (
        <RolesDialog
          user={users.data?.users.find((u) => u.id === open.user.id) ?? open.user}
          sites={sites}
          orgWide={orgWide}
          onChanged={users.reload}
          onClose={close}
        />
      )}
      {open?.kind === 'reset' && (
        <FormDialog
          title={t('users.reset', { name: open.user.displayName })}
          description={t('users.reset.confirm')}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            const { password } = await api.send(
              'POST',
              `/api/v1/users/${open.user.id}/password-reset`,
              {},
              passwordResetResponseSchema,
            );
            setOpen({ kind: 'password', name: open.user.displayName, password });
          }}
          onClose={() => setOpen((o) => (o?.kind === 'reset' ? null : o))}
        />
      )}
      {open?.kind === 'disable' && (
        <FormDialog
          title={t('users.disable', { name: open.user.displayName })}
          description={t('users.disable.confirm')}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            await api.send('PATCH', `/api/v1/users/${open.user.id}`, { disabled: true }, null);
            users.reload();
          }}
          onClose={close}
        />
      )}
      {open?.kind === 'password' && (
        <SecretOnce
          title={t('users.password.title', { name: open.name })}
          hint={t('users.password.hint')}
          onClose={close}
        >
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded bg-hover px-2 py-1 text-[14px] select-all">{open.password}</code>
            <CopyButton text={open.password} />
          </div>
        </SecretOnce>
      )}
    </>
  );
}

function CreateUser(props: {
  sites: Site[];
  orgWide: boolean;
  onCreated: (name: string, password: string) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const t = useT();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<{ role: Role; siteId: string | null }>({
    role: 'teacher',
    siteId: props.sites[0]?.id ?? null,
  });
  return (
    <FormDialog
      title={t('users.add')}
      submitLabel={t('common.add')}
      disabled={!displayName.trim() || !/^[a-z0-9][a-z0-9._-]{2,63}$/i.test(username)}
      onSubmit={async () => {
        const password = generatePassword();
        await api.send(
          'POST',
          '/api/v1/users',
          { username, displayName: displayName.trim(), password, roles: [role] },
          null,
        );
        props.onCreated(displayName.trim(), password);
      }}
      onClose={props.onClose}
    >
      <Field label={t('users.name')}>
        <Input value={displayName} maxLength={100} autoFocus onChange={(e) => setDisplayName(e.target.value)} />
      </Field>
      <Field label={t('users.username')}>
        <Input value={username} maxLength={64} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />
      </Field>
      <RoleFields sites={props.sites} orgWide={props.orgWide} value={role} onChange={setRole} />
    </FormDialog>
  );
}

// Rollar: qo'shish darhol, olish — shu dialog ichida tasdiq bilan.
function RolesDialog(props: {
  user: User;
  sites: Site[];
  orgWide: boolean;
  onChanged: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const roleName = useRoleName(props.sites);
  const [role, setRole] = useState<{ role: Role; siteId: string | null }>({
    role: 'teacher',
    siteId: props.sites[0]?.id ?? null,
  });
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const run = async (send: () => Promise<unknown>) => {
    setFailed(null);
    try {
      await send();
      props.onChanged();
    } catch (err) {
      setFailed(errorText(err));
    }
    setRemoving(null);
  };
  const base = `/api/v1/users/${props.user.id}/roles`;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[min(92vw,520px)]">
        <DialogTitle>{t('users.roles', { name: props.user.displayName })}</DialogTitle>
        <ul className="group-box mt-3">
          {props.user.roles.map((r) => (
            <li key={r.id} className="group-row flex-wrap">
              <span className="flex-1 text-[13px]">{roleName(r)}</span>
              <Button variant="ghost" size="sm" onClick={() => setRemoving(r.id)}>
                {t('users.role.remove', { role: roleName(r) })}
              </Button>
              {removing === r.id && (
                <span className="flex w-full items-center gap-2 text-[12px]">
                  <span className="flex-1">{t('users.role.removeConfirm')}</span>
                  <Button variant="secondary" size="sm" onClick={() => setRemoving(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void run(() => api.send('DELETE', `${base}/${r.id}`, undefined, null))}
                  >
                    {t('common.confirm')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <RoleFields sites={props.sites} orgWide={props.orgWide} value={role} onChange={setRole} />
          <Button variant="secondary" onClick={() => void run(() => api.send('POST', base, role, null))}>
            {t('users.role.add')}
          </Button>
        </div>
        {failed && (
          <p className="mt-2 text-[12px] text-destructive" role="alert">
            {failed}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={props.onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
