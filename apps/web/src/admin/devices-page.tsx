import { type Device, deviceSchema, type MeshNode, meshNodeSchema, roomSchema } from '@netschool/contracts';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useMe } from '../auth/session.tsx';
import { useRemoteViewer } from '../classroom/remote-panel.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button, buttonVariants } from '../ui/button.tsx';
import { Field, Select } from '../ui/input.tsx';
import { canManageSite, FormDialog, type Site, useAdminSites, useLoad } from './common.tsx';

const devicesSchema = z.object({ devices: z.array(deviceSchema) });
const roomsSchema = z.object({ rooms: z.array(roomSchema) });
const nodesSchema = z.object({ nodes: z.array(meshNodeSchema) });
type Room = z.infer<typeof roomSchema>;

export function DevicesPage() {
  return (
    <RequireRole anyOf={['school_admin', 'it_support']}>
      <DevicesPanel />
    </RequireRole>
  );
}

type Open = { kind: 'move' | 'bind' | 'unbind' | 'retire'; device: Device };

const PRESENCE_TONE = { online: 'success', stale: 'warning', never: 'neutral' } as const;
const AGENT_TONE = { online: 'success', offline: 'warning', unknown: 'neutral', unbound: 'neutral' } as const;

function DevicesPanel() {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const me = useMe();
  const { sites, error: sitesError } = useAdminSites(['school_admin', 'it_support']);
  // Bino URL'da: tokenlar sahifasidan qaytganda tanlov saqlanadi.
  const [params, setParams] = useSearchParams();
  const [room, setRoom] = useState('all');
  const [open, setOpen] = useState<Open | null>(null);
  // Viewer paneli sahifada bitta; tugmalar faqat maktab admini uchun (it_support'da device.manage yo'q).
  const viewer = useRemoteViewer();
  const site = sites?.find((s) => s.id === params.get('site')) ?? sites?.[0];
  const data = useLoad(site ? `devices:${site.id}` : null, async (signal) => {
    const [{ devices }, { rooms }] = await Promise.all([
      api.get(`/api/v1/sites/${site?.id}/devices`, devicesSchema, signal),
      api.get(`/api/v1/sites/${site?.id}/rooms`, roomsSchema, signal),
    ]);
    return { devices, rooms };
  });
  // it_support: faqat ro'yxat va tokenlar (device.manage yo'q).
  const manage = site ? canManageSite(me, site.id) : false;
  const shown = data.data?.devices.filter((d) => room === 'all' || (d.roomId ?? '') === room);
  const roomName = (id: string | null) => data.data?.rooms.find((r) => r.id === id)?.name ?? t('devices.noRoom');
  const problem = sitesError || data.error ? errorText(sitesError ?? data.error) : null;
  const close = () => setOpen(null);

  return (
    <>
      <Toolbar title={t('nav.devices')} subtitle={t('devices.subtitle')}>
        <Select
          aria-label={t('users.site')}
          value={site?.id ?? ''}
          onChange={(e) => {
            setParams({ site: e.target.value });
            setRoom('all');
          }}
        >
          {sites?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select aria-label={t('devices.room')} value={room} onChange={(e) => setRoom(e.target.value)}>
          <option value="all">{t('common.all')}</option>
          <option value="">{t('devices.noRoom')}</option>
          {data.data?.rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
        {site && (
          <Link className={buttonVariants()} to={`/admin/devices/enrollments?site=${site.id}`}>
            {t('devices.tokens')}
          </Link>
        )}
      </Toolbar>
      <div className="flex flex-col gap-3 p-5">
        {problem && <Notice tone="error">{problem}</Notice>}
        {manage && site?.meshDomainId === null && (
          <p className="text-[12px] text-warning">{t('devices.bind.noDomain')}</p>
        )}
        {!data.data && !problem && <Notice>{t('common.loading')}</Notice>}
        {shown?.length === 0 && <Notice>{t('devices.empty')}</Notice>}
        {site && shown && shown.length > 0 && (
          <ul className="group-box">
            {shown.map((d) => (
              <li key={d.id} className="group-row flex-wrap">
                <span className="w-44 truncate text-[13px] font-medium">{d.hostname}</span>
                <span className="w-28 truncate text-[12px] text-muted-foreground">{roomName(d.roomId)}</span>
                <span className="flex min-w-0 flex-1 gap-1">
                  <Badge tone={PRESENCE_TONE[d.companion.presence]}>
                    {t(`devices.companion.${d.companion.presence}`)}
                  </Badge>
                  <Badge tone={AGENT_TONE[d.agent]}>{t(`devices.agent.${d.agent}`)}</Badge>
                  {d.helperVersion && <Badge>{t('devices.helper', { version: d.helperVersion })}</Badge>}
                </span>
                {manage && (
                  <>
                    {/* TileButton'lar qorong'i sahna uchun (och matn): qatorda ham o'qilishi uchun qorong'i fon. */}
                    {d.agent !== 'unbound' && (
                      <span className="rounded-md bg-stage p-0.5">{viewer.actions(d.id, null, d.hostname)}</span>
                    )}
                    {d.agent === 'unbound' ? (
                      <Button
                        size="sm"
                        disabled={site.meshDomainId === null}
                        onClick={() => setOpen({ kind: 'bind', device: d })}
                      >
                        {t('devices.bind', { name: d.hostname })}
                      </Button>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'unbind', device: d })}>
                        {t('devices.unbind', { name: d.hostname })}
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: 'move', device: d })}>
                      {t('devices.move', { name: d.hostname })}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'retire', device: d })}>
                      {t('devices.retire', { name: d.hostname })}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {viewer.panel}
      {open?.kind === 'move' && (
        <MoveDialog device={open.device} rooms={data.data?.rooms ?? []} onDone={data.reload} onClose={close} />
      )}
      {open?.kind === 'bind' && site && (
        <BindDialog site={site} device={open.device} onDone={data.reload} onClose={close} />
      )}
      {(open?.kind === 'unbind' || open?.kind === 'retire') && (
        <FormDialog
          title={t(open.kind === 'unbind' ? 'devices.unbind' : 'devices.retire', { name: open.device.hostname })}
          description={t(open.kind === 'unbind' ? 'devices.unbind.confirm' : 'devices.retire.confirm')}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            const suffix = open.kind === 'unbind' ? '/mesh-binding' : '';
            await api.send('DELETE', `/api/v1/devices/${open.device.id}${suffix}`, undefined, null);
            data.reload();
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function MoveDialog(props: { device: Device; rooms: Room[]; onDone: () => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const [roomId, setRoomId] = useState(props.device.roomId ?? '');
  return (
    <FormDialog
      title={t('devices.move', { name: props.device.hostname })}
      submitLabel={t('common.save')}
      onSubmit={async () => {
        await api.send('PUT', `/api/v1/devices/${props.device.id}/room`, { roomId: roomId || null }, null);
        props.onDone();
      }}
      onClose={props.onClose}
    >
      <Field label={t('devices.room')}>
        <Select value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">{t('devices.noRoom')}</option>
          {props.rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>
    </FormDialog>
  );
}

// Avtomatik bog'lash yo'q (spec §6): nomi mos node yuqorida taklif qilinadi, admin tasdiqlaydi.
function BindDialog(props: { site: Site; device: Device; onDone: () => void; onClose: () => void }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const host = props.device.hostname.toLowerCase();
  const matches = (n: MeshNode) => (n.hostname ?? n.name).toLowerCase() === host;
  const rank = (n: MeshNode) => (n.boundDeviceId ? 2 : matches(n) ? 0 : 1);
  const nodes = useLoad(`nodes:${props.site.id}`, async (signal) =>
    (await api.get(`/api/v1/sites/${props.site.id}/mesh-nodes`, nodesSchema, signal)).nodes.toSorted(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
    ),
  );
  const [choice, setChoice] = useState('');
  const selected = choice || (nodes.data?.find((n) => !n.boundDeviceId)?.meshNodeId ?? '');
  return (
    <FormDialog
      title={t('devices.bind', { name: props.device.hostname })}
      submitLabel={t('common.confirm')}
      disabled={!selected}
      onSubmit={async () => {
        await api.send('PUT', `/api/v1/devices/${props.device.id}/mesh-binding`, { meshNodeId: selected }, null);
        props.onDone();
      }}
      onClose={props.onClose}
    >
      {nodes.error ? <Notice tone="error">{errorText(nodes.error)}</Notice> : null}
      {nodes.data?.length === 0 && <Notice>{t('devices.bind.none')}</Notice>}
      {nodes.data && nodes.data.length > 0 && (
        <Field label={t('devices.bind.node')}>
          <Select value={selected} onChange={(e) => setChoice(e.target.value)}>
            {nodes.data.map((n) => (
              <option key={n.meshNodeId} value={n.meshNodeId} disabled={n.boundDeviceId !== null}>
                {n.name}
                {n.boundDeviceId ? ` (${t('devices.bind.bound')})` : matches(n) ? ` (${t('devices.bind.match')})` : ''}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </FormDialog>
  );
}
