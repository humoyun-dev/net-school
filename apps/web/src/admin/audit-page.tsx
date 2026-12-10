import { type AuditEvent, auditEventSchema, deviceSchema, roomSchema, userSchema } from '@netschool/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useErrorText, useI18n } from '../i18n/i18n.tsx';
import { type StringKey, strings } from '../i18n/strings.ts';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';
import { Select } from '../ui/input.tsx';
import { type Site, useAdminSites, useLoad } from './common.tsx';

const pageSchema = z.object({ events: z.array(auditEventSchema), nextCursor: z.string().nullable() });
const usersSchema = z.object({ users: z.array(userSchema) });
const roomsSchema = z.object({ rooms: z.array(roomSchema) });
const devicesSchema = z.object({ devices: z.array(deviceSchema) });

// Hub yozadigan amal guruhlari (`<guruh>.<amal>`).
const GROUPS = [
  'user',
  'role',
  'auth',
  'site',
  'room',
  'enrollment',
  'device',
  'lesson',
  'command',
  'power',
  'policy',
  'account',
  'software',
  'remote_session',
  'mesh',
  'hub',
] as const;

export function AuditPage() {
  return (
    <RequireRole anyOf={['school_admin']}>
      <AuditPanel />
    </RequireRole>
  );
}

function AuditPanel() {
  const api = useApi();
  const { t } = useI18n();
  const { sites, orgWide } = useAdminSites(['school_admin']);
  const [filter, setFilter] = useState('');
  const [actor, setActor] = useState('');
  const [group, setGroup] = useState('');
  const siteId = filter || (orgWide ? '' : (sites?.[0]?.id ?? null));
  // Aktyor ro'yxati va obyekt nomlari: tanlangan ko'lamdagi foydalanuvchilar, xonalar va kompyuterlar.
  const names = useLoad(siteId === null || !sites ? null : `names:${siteId}`, async (signal) => {
    const scope = siteId ? sites?.filter((s) => s.id === siteId) : sites;
    const [{ users }, rooms, devices] = await Promise.all([
      api.get(`/api/v1/users${siteId ? `?siteId=${siteId}` : ''}`, usersSchema, signal),
      Promise.all((scope ?? []).map((s) => api.get(`/api/v1/sites/${s.id}/rooms`, roomsSchema, signal))),
      Promise.all((scope ?? []).map((s) => api.get(`/api/v1/sites/${s.id}/devices`, devicesSchema, signal))),
    ]);
    return { users, rooms: rooms.flatMap((r) => r.rooms), devices: devices.flatMap((d) => d.devices) };
  });
  const query = new URLSearchParams();
  if (siteId) query.set('siteId', siteId);
  if (actor) query.set('actorUserId', actor);
  // "Tokenlar" guruhiga ChromeOS tokenlari ham kiradi.
  if (group) query.set('action', group === 'enrollment' ? 'enrollment.*,chromeos_token.*' : `${group}.*`);
  // `*` va `,` URL'da ruxsatli belgi: o'qilishi oson qolsin.
  const search = query.toString().replaceAll('%2A', '*').replaceAll('%2C', ',');

  return (
    <>
      <Toolbar title={t('nav.audit')} subtitle={t('audit.subtitle')}>
        <Select
          aria-label={t('users.site')}
          value={siteId ?? ''}
          onChange={(e) => {
            setFilter(e.target.value);
            setActor('');
          }}
        >
          {orgWide && <option value="">{t('common.all')}</option>}
          {sites?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select aria-label={t('audit.actor')} value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">{t('common.all')}</option>
          {names.data?.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </Select>
        <Select aria-label={t('audit.group')} value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">{t('common.all')}</option>
          {GROUPS.map((g) => (
            <option key={g} value={g}>
              {t(`audit.group.${g}`)}
            </option>
          ))}
        </Select>
      </Toolbar>
      {siteId !== null && sites && (
        <Journal
          key={search}
          search={search}
          sites={sites}
          rooms={names.data?.rooms ?? []}
          users={names.data?.users ?? []}
          devices={names.data?.devices ?? []}
        />
      )}
    </>
  );
}

function Journal(props: {
  search: string;
  sites: Site[];
  rooms: { id: string; name: string }[];
  users: { id: string; displayName: string }[];
  devices: { id: string; hostname: string }[];
}) {
  const api = useApi();
  const { t, locale } = useI18n();
  const errorText = useErrorText();
  // Keyingi sahifalar birinchi sahifaga qo'shiladi; filtr o'zgarsa komponent qayta yaratiladi (key).
  const [more, setMore] = useState<{ events: AuditEvent[]; nextCursor: string | null } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [open, setOpen] = useState<string | null>(null);
  const url = (before?: string) => {
    const parts = [props.search, before ? `before=${encodeURIComponent(before)}` : ''].filter(Boolean).join('&');
    return `/api/v1/audit-events${parts ? `?${parts}` : ''}`;
  };
  const first = useLoad(url(), (signal) => api.get(url(), pageSchema, signal));
  const events = [...(first.data?.events ?? []), ...(more?.events ?? [])];
  const next = more ? more.nextCursor : (first.data?.nextCursor ?? null);
  const loadMore = async () => {
    if (!next) return;
    setFailed(null);
    try {
      const page = await api.get(url(next), pageSchema);
      setMore((m) => ({ events: [...(m?.events ?? []), ...page.events], nextCursor: page.nextCursor }));
    } catch (err) {
      setFailed(err);
    }
  };
  const actionName = (action: string) => {
    const key = `audit.a.${action}` as StringKey;
    return key in strings.uz ? t(key) : action;
  };
  const target = (e: AuditEvent) => {
    const name =
      e.targetType === 'room'
        ? props.rooms.find((r) => r.id === e.targetId)?.name
        : e.targetType === 'site'
          ? props.sites.find((s) => s.id === e.targetId)?.name
          : e.targetType === 'user'
            ? props.users.find((u) => u.id === e.targetId)?.displayName
            : e.targetType === 'device'
              ? props.devices.find((d) => d.id === e.targetId)?.hostname
              : undefined;
    return name ?? (e.targetType ? `${e.targetType} ${e.targetId?.slice(0, 8) ?? ''}` : t('common.none'));
  };
  const error = failed ?? first.error;

  return (
    <div className="flex flex-col gap-3 p-5">
      {error ? <Notice tone="error">{errorText(error)}</Notice> : null}
      {!first.data && !error && <Notice>{t('common.loading')}</Notice>}
      {first.data && events.length === 0 && <Notice>{t('audit.empty')}</Notice>}
      {events.length > 0 && (
        <ul className="group-box">
          {events.map((e) => (
            <li key={e.id} className="flex flex-col">
              <button
                type="button"
                aria-expanded={open === e.id}
                className="group-row flex-wrap text-left text-[12px] hover:bg-hover"
                onClick={() => setOpen(open === e.id ? null : e.id)}
              >
                <span className="w-36 text-muted-foreground">{new Date(e.at).toLocaleString(locale)}</span>
                <span className="w-32 truncate">{e.actorName ?? t('audit.system')}</span>
                <span className="w-56 font-medium">{actionName(e.action)}</span>
                <span className="min-w-0 flex-1 truncate">{target(e)}</span>
                <Badge tone={e.result === 'denied' || e.result === 'failed' ? 'danger' : 'success'}>
                  {t(`audit.result.${e.result}`)}
                </Badge>
              </button>
              {open === e.id && (
                <pre className="overflow-x-auto bg-hover px-3 py-2 text-[11px]">
                  {`${e.action} · ${e.correlationId}\n${JSON.stringify(e.details, null, 2)}`}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <div>
          <Button variant="secondary" onClick={() => void loadMore()}>
            {t('audit.more')}
          </Button>
        </div>
      )}
    </div>
  );
}
