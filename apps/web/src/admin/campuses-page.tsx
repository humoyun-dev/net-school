import {
  type CampusAuditEvent,
  type CampusHub,
  type CampusPairing,
  type CampusSnapshot,
  campusAuditPageSchema,
  campusHubDetailSchema,
  campusHubSchema,
  campusPairingSchema,
} from '@netschool/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { isOrgAdmin, useMe } from '../auth/session.tsx';
import { useErrorText, useI18n } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';
import { Field, Input } from '../ui/input.tsx';
import { Section } from '../ui/section.tsx';
import { CampusActions } from './campus-actions.tsx';
import { FormDialog, useLoad } from './common.tsx';
import { CopyButton, SecretOnce } from './secret-once.tsx';

const hubsSchema = z.array(campusHubSchema);
const AUDIT_LIMIT = 50;

// Faqat butun tashkilot IT admini (UI darajasida; server baribir 403 beradi).
export function CampusesPage() {
  const me = useMe();
  const { t } = useI18n();
  if (!isOrgAdmin(me)) return <p className="notice">{t('common.forbidden')}</p>;
  return <CampusesPanel />;
}

function useTime() {
  const { locale } = useI18n();
  return { dateTime: (at: string) => new Date(at).toLocaleString(locale) };
}

function CampusesPanel() {
  const api = useApi();
  const { t } = useI18n();
  const errorText = useErrorText();
  const time = useTime();
  const hubs = useLoad('campus-hubs', (signal) => api.get('/api/v1/campus-hubs', hubsSchema, signal));
  const [selected, setSelected] = useState<CampusHub | null>(null);
  const [dialog, setDialog] = useState<'add' | CampusHub | null>(null);
  const [issued, setIssued] = useState<CampusPairing | null>(null);

  return (
    <>
      <Toolbar title={t('nav.campuses')} subtitle={t('campuses.subtitle')}>
        {selected ? (
          <Button variant="secondary" onClick={() => setSelected(null)}>
            {t('campuses.back')}
          </Button>
        ) : (
          <Button onClick={() => setDialog('add')}>{t('campuses.add')}</Button>
        )}
      </Toolbar>
      {selected ? (
        <CampusDetail key={selected.id} hub={selected} />
      ) : (
        <div className="flex flex-col gap-3 p-5">
          {hubs.error ? <Notice tone="error">{errorText(hubs.error)}</Notice> : null}
          {!hubs.data && !hubs.error && <Notice>{t('common.loading')}</Notice>}
          {hubs.data?.length === 0 && <Notice>{t('campuses.empty')}</Notice>}
          {hubs.data && hubs.data.length > 0 && (
            <div className="group-box overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <caption className="sr-only">{t('campuses.list')}</caption>
                <thead className="text-[12px] text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('campuses.col.name')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('campuses.col.sync')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('campuses.col.devices')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('campuses.col.failed')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('campuses.col.status')}
                    </th>
                    <td className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {hubs.data.map((h) => (
                    <tr key={h.id} className="border-t-[0.5px] border-separator">
                      <th scope="row" className="px-3 py-2 font-medium">
                        <button type="button" className="text-left hover:underline" onClick={() => setSelected(h)}>
                          {h.name}
                        </button>
                      </th>
                      <td className="px-3 py-2 text-muted-foreground">
                        {h.lastSyncAt ? time.dateTime(h.lastSyncAt) : t('campuses.never')}
                      </td>
                      <td className="tabular px-3 py-2">{`${h.devices.online} / ${h.devices.total}`}</td>
                      <td className="tabular px-3 py-2">{h.policyFailed}</td>
                      <td className="px-3 py-2">
                        <StatusBadge hub={h} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!h.revokedAt && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('campuses.revoke', { name: h.name })}
                            onClick={() => setDialog(h)}
                          >
                            {t('campuses.revoke.short')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {dialog === 'add' && (
        <PairingDialog
          onIssued={(pairing) => {
            setIssued(pairing);
            hubs.reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog && dialog !== 'add' && (
        <FormDialog
          title={t('campuses.revoke', { name: dialog.name })}
          description={t('campuses.revoke.confirm', { name: dialog.name })}
          submitLabel={t('campuses.revoke.short')}
          destructive
          onSubmit={async () => {
            await api.send('POST', `/api/v1/campus-hubs/${dialog.id}/revoke`, undefined, null);
            hubs.reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {issued && (
        <SecretOnce
          title={t('campuses.token.title')}
          hint={t('campuses.token.hint', { name: issued.name, time: time.dateTime(issued.expiresAt) })}
          onClose={() => setIssued(null)}
        >
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-[12px] select-all">{issued.token}</code>
            <CopyButton text={issued.token} />
          </div>
        </SecretOnce>
      )}
    </>
  );
}

function StatusBadge({ hub }: { hub: CampusHub }) {
  const { t } = useI18n();
  if (hub.revokedAt) return <Badge tone="danger">{t('campuses.revoked')}</Badge>;
  if (!hub.claimedAt) return <Badge tone="info">{t('campuses.pending')}</Badge>;
  return hub.stale ? (
    <Badge tone="warning">{t('campuses.stale')}</Badge>
  ) : (
    <Badge tone="success">{t('campuses.fresh')}</Badge>
  );
}

function PairingDialog(props: { onIssued: (pairing: CampusPairing) => void; onClose: () => void }) {
  const api = useApi();
  const { t } = useI18n();
  const [name, setName] = useState('');
  return (
    <FormDialog
      title={t('campuses.add')}
      submitLabel={t('common.save')}
      disabled={name.trim() === ''}
      onSubmit={async () => {
        props.onIssued(
          await api.send('POST', '/api/v1/campus-hubs/pairings', { name: name.trim() }, campusPairingSchema),
        );
      }}
      onClose={props.onClose}
    >
      <Field label={t('campuses.name')}>
        <Input value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function CampusDetail({ hub }: { hub: CampusHub }) {
  const api = useApi();
  const { t } = useI18n();
  const errorText = useErrorText();
  const time = useTime();
  const detail = useLoad(hub.id, (signal) => api.get(`/api/v1/campus-hubs/${hub.id}`, campusHubDetailSchema, signal));
  const snapshot = detail.data?.snapshot;
  const stale = detail.data?.stale ?? hub.stale;

  return (
    <div className="flex flex-col gap-5 p-5">
      {detail.error ? <Notice tone="error">{errorText(detail.error)}</Notice> : null}
      {!detail.data && !detail.error && <Notice>{t('common.loading')}</Notice>}
      {detail.data && !snapshot && <Notice>{t('campuses.noSnapshot')}</Notice>}
      {detail.data && snapshot && (
        <>
          <Section title={hub.name}>
            <div className="group-row flex-wrap gap-x-6 text-[13px]">
              <span>{`${t('campuses.col.devices')}: ${detail.data.devices.online} / ${detail.data.devices.total}`}</span>
              <span>{`${t('campuses.activeLessons')}: ${snapshot.activeLessons}`}</span>
              <span>
                {t('campuses.hubVersion')}: <b>{snapshot.hubVersion}</b>
              </span>
              {detail.data.snapshotAt && (
                <span className={stale ? 'font-medium text-warning' : 'text-muted-foreground'}>
                  {stale
                    ? t('campuses.asOf', { time: time.dateTime(detail.data.snapshotAt) })
                    : time.dateTime(detail.data.snapshotAt)}
                </span>
              )}
            </div>
          </Section>
          <CampusActions
            hubId={hub.id}
            snapshot={snapshot}
            blocked={detail.data.revokedAt ? 'revoked' : stale ? 'stale' : null}
          />
          <SnapshotSites snapshot={snapshot} stale={stale} />
        </>
      )}
      <AuditHistory hubId={hub.id} />
    </div>
  );
}

function SnapshotSites({ snapshot, stale }: { snapshot: CampusSnapshot; stale: boolean }) {
  const { t } = useI18n();
  if (snapshot.sites.length === 0) return <Notice>{t('campuses.noSites')}</Notice>;
  return snapshot.sites.map((site) => {
    const devices = snapshot.devices.filter((d) => d.siteId === site.id);
    const groups = [
      ...snapshot.rooms
        .filter((r) => r.siteId === site.id)
        .map((r) => ({ key: r.id, name: r.name, devices: devices.filter((d) => d.roomId === r.id) })),
      { key: 'none', name: t('campuses.noRoom'), devices: devices.filter((d) => d.roomId === null) },
    ].filter((g) => g.key !== 'none' || g.devices.length > 0);
    return (
      <Section key={site.id} title={site.name}>
        {groups.map((g) => (
          <DeviceTable key={g.key} name={g.name} devices={g.devices} stale={stale} />
        ))}
      </Section>
    );
  });
}

// Eskirgan kampusda eski snapshot'dagi "onlayn" hozirgi holat emas: neytral "noma'lum".
function DeviceTable(props: { name: string; devices: CampusSnapshot['devices']; stale: boolean }) {
  const { t } = useI18n();
  const time = useTime();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <caption className="px-3.5 py-2 text-left text-[12px] font-semibold">{props.name}</caption>
        <thead className="text-[12px] text-muted-foreground">
          <tr>
            {(['host', 'os', 'state', 'seen', 'helper', 'policy'] as const).map((c) => (
              <th key={c} scope="col" className="px-3 py-1 font-medium">
                {t(`campuses.dev.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.devices.map((d) => (
            <tr key={d.id} className="border-t-[0.5px] border-separator">
              <th scope="row" className="px-3 py-1.5 font-medium">
                {d.hostname}
              </th>
              <td className="px-3 py-1.5 text-muted-foreground">{d.os ?? t('common.none')}</td>
              <td className="px-3 py-1.5">
                {props.stale ? (
                  <Badge tone="neutral">{t('campuses.dev.unknown')}</Badge>
                ) : (
                  <Badge tone={d.online ? 'success' : 'neutral'}>
                    {d.online ? t('campuses.dev.online') : t('campuses.dev.offline')}
                  </Badge>
                )}
              </td>
              <td className="px-3 py-1.5 text-muted-foreground">
                {d.lastSeenAt ? time.dateTime(d.lastSeenAt) : t('common.none')}
              </td>
              <td className="px-3 py-1.5">{d.helperVersion ?? t('common.none')}</td>
              <td className="px-3 py-1.5 text-[12px]">
                {d.policy ? t('campuses.policy', d.policy) : t('common.none')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Audit aktori markazda foydalanuvchi emas: ism `details`da bo'lsagina ko'rsatiladi.
function actorLabel(e: CampusAuditEvent, t: ReturnType<typeof useI18n>['t']) {
  const name = e.details.actorName ?? e.details.displayName;
  return typeof name === 'string' && name ? t('campuses.audit.actorNamed', { name }) : t('campuses.audit.actor');
}

function AuditHistory({ hubId }: { hubId: string }) {
  const api = useApi();
  const { t } = useI18n();
  const errorText = useErrorText();
  const time = useTime();
  const url = (before?: { at: string; id: string }) =>
    `/api/v1/campus-hubs/${hubId}/audit?limit=${AUDIT_LIMIT}${before ? `&before=${encodeURIComponent(before.at)},${before.id}` : ''}`;
  const first = useLoad(hubId, (signal) => api.get(url(), campusAuditPageSchema, signal));
  // Eski sahifalar birinchi sahifaga qo'shiladi; birinchi sahifa o'zgarsa (qayta yuklash) tozalanadi.
  const [more, setMore] = useState<z.infer<typeof campusAuditPageSchema> | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const events = [...(first.data?.events ?? []), ...(more?.events ?? [])];
  const next = more ? more.next : (first.data?.next ?? null);
  const loadMore = async () => {
    if (!next) return;
    setFailed(null);
    try {
      const page = await api.get(url(next), campusAuditPageSchema);
      setMore((m) => ({ events: [...(m?.events ?? []), ...page.events], next: page.next }));
    } catch (err) {
      setFailed(err);
    }
  };
  const error = failed ?? first.error;

  return (
    <Section title={t('campuses.audit')}>
      {error ? <Notice tone="error">{errorText(error)}</Notice> : null}
      {!first.data && !error && <Notice>{t('common.loading')}</Notice>}
      {first.data && events.length === 0 && <Notice>{t('audit.empty')}</Notice>}
      {events.length > 0 && (
        <ul>
          {events.map((e) => (
            <li key={e.id} className="group-row flex-wrap text-[12px]">
              <span className="w-36 text-muted-foreground">{time.dateTime(e.at)}</span>
              <span className="w-48 truncate">{actorLabel(e, t)}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{e.action}</span>
              <Badge tone={e.result === 'denied' || e.result === 'failed' ? 'danger' : 'success'}>
                {t(`audit.result.${e.result}`)}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {next && (
        <div className="group-row">
          <Button variant="secondary" onClick={() => void loadMore()}>
            {t('audit.more')}
          </Button>
        </div>
      )}
    </Section>
  );
}
