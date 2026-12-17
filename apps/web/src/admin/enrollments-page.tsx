import {
  type ChromeosToken,
  type CreateChromeosTokenResponse,
  type CreateEnrollmentResponse,
  chromeosTokenSchema,
  createChromeosTokenResponseSchema,
  createEnrollmentBatchResponseSchema,
  deviceSchema,
  enrollmentSchema,
  roomSchema,
} from '@netschool/contracts';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useErrorText, useI18n } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button, buttonVariants } from '../ui/button.tsx';
import { Field, Input, Select } from '../ui/input.tsx';
import { FormDialog, useAdminSites, useLoad } from './common.tsx';
import { enrollmentsCsv } from './csv.ts';
import { CopyButton, SecretOnce } from './secret-once.tsx';

const enrollmentsSchema = z.object({ enrollments: z.array(enrollmentSchema) });
const chromeosTokensSchema = z.object({ tokens: z.array(chromeosTokenSchema) });
const roomsSchema = z.object({ rooms: z.array(roomSchema) });
const devicesSchema = z.object({ devices: z.array(deviceSchema) });
type Room = z.infer<typeof roomSchema>;

const STATUS_TONE = { pending: 'info', claimed: 'success', expired: 'neutral', revoked: 'danger' } as const;
type Platform = ChromeosToken['platform'];
const PLATFORM_NAME = { chromeos: 'ChromeOS', windows: 'Windows' } as const;
const CHROMEOS_TONE = { active: 'success', expired: 'neutral', revoked: 'danger' } as const;

export function EnrollmentsPage() {
  return (
    <RequireRole anyOf={['school_admin', 'it_support']}>
      <EnrollmentsPanel />
    </RequireRole>
  );
}

function EnrollmentsPanel() {
  const api = useApi();
  const { t, locale } = useI18n();
  const errorText = useErrorText();
  const [params, setParams] = useSearchParams();
  const { sites, error: sitesError } = useAdminSites(['school_admin', 'it_support']);
  const site = sites?.find((s) => s.id === params.get('site')) ?? sites?.[0];
  const [issuing, setIssuing] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  // Ko'p martalik xona tokenlari (ChromeOS va Windows) bir dialog/oqim bilan ishlaydi.
  const [issuingChromeos, setIssuingChromeos] = useState<Platform | null>(null);
  const [revokingChromeos, setRevokingChromeos] = useState<ChromeosToken | null>(null);
  const [issuedChromeos, setIssuedChromeos] = useState<CreateChromeosTokenResponse | null>(null);
  // Tokenlar faqat shu holatda: dialog yopilgach yo'qoladi.
  const [issued, setIssued] = useState<CreateEnrollmentResponse[] | null>(null);
  const data = useLoad(site ? `enrollments:${site.id}` : null, async (signal) => {
    const [{ enrollments }, { rooms }, { devices }, { tokens: chromeosTokens }] = await Promise.all([
      api.get(`/api/v1/sites/${site?.id}/enrollments`, enrollmentsSchema, signal),
      api.get(`/api/v1/sites/${site?.id}/rooms`, roomsSchema, signal),
      api.get(`/api/v1/sites/${site?.id}/devices`, devicesSchema, signal),
      api.get(`/api/v1/sites/${site?.id}/enrollments/chromeos`, chromeosTokensSchema, signal),
    ]);
    return { enrollments, rooms, devices, chromeosTokens };
  });
  const roomName = (id: string | null) => data.data?.rooms.find((r) => r.id === id)?.name ?? t('devices.noRoom');
  const at = (iso: string) => new Date(iso).toLocaleString(locale);
  const problem = sitesError || data.error ? errorText(sitesError ?? data.error) : null;

  return (
    <>
      <Toolbar
        title={t('devices.tokens')}
        leading={
          <Link
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            to={`/admin/devices${site ? `?site=${site.id}` : ''}`}
          >
            ← {t('devices.back')}
          </Link>
        }
      >
        <Select
          aria-label={t('users.site')}
          value={site?.id ?? ''}
          onChange={(e) => setParams({ site: e.target.value })}
        >
          {sites?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Button variant="secondary" disabled={!data.data} onClick={() => setIssuingChromeos('windows')}>
          {t('windows.add')}
        </Button>
        <Button variant="secondary" disabled={!data.data} onClick={() => setIssuingChromeos('chromeos')}>
          {t('chromeos.add')}
        </Button>
        <Button disabled={!data.data} onClick={() => setIssuing(true)}>
          {t('tokens.add')}
        </Button>
      </Toolbar>
      <div className="flex flex-col gap-3 p-5">
        {problem && <Notice tone="error">{problem}</Notice>}
        {!data.data && !problem && <Notice>{t('common.loading')}</Notice>}
        {data.data?.enrollments.length === 0 && <Notice>{t('tokens.empty')}</Notice>}
        {data.data && data.data.enrollments.length > 0 && (
          <ul className="group-box">
            {data.data.enrollments.map((e) => (
              <li key={e.id} className="group-row flex-wrap text-[12px]">
                <span className="w-28 truncate text-[13px] font-medium">{roomName(e.roomId)}</span>
                <Badge tone={STATUS_TONE[e.status]}>{t(`tokens.status.${e.status}`)}</Badge>
                <span className="flex-1 text-muted-foreground">
                  {t('tokens.created')}: {at(e.createdAt)}
                  {e.status === 'pending' && ` · ${t('tokens.expires')}: ${at(e.expiresAt)}`}
                </span>
                <span>{data.data?.devices.find((d) => d.id === e.deviceId)?.hostname}</span>
                {e.status === 'pending' && (
                  <Button variant="ghost" size="sm" onClick={() => setRevoking(e.id)}>
                    {t('tokens.revoke')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {data.data && (
          <>
            <h2 className="mt-2 text-[13px] font-medium">{t('chromeos.title')}</h2>
            {data.data.chromeosTokens.length === 0 && <Notice>{t('chromeos.empty')}</Notice>}
            {data.data.chromeosTokens.length > 0 && (
              <ul className="group-box">
                {data.data.chromeosTokens.map((k) => (
                  <li key={k.id} className="group-row flex-wrap text-[12px]">
                    <span className="w-28 truncate text-[13px] font-medium">{roomName(k.roomId)}</span>
                    <Badge tone="info">{PLATFORM_NAME[k.platform]}</Badge>
                    <Badge tone={CHROMEOS_TONE[k.status]}>{t(`chromeos.status.${k.status}`)}</Badge>
                    <span className="flex-1 text-muted-foreground">
                      {t('tokens.created')}: {at(k.createdAt)} · {t('tokens.expires')}: {at(k.expiresAt)}
                    </span>
                    {k.status === 'active' && (
                      <Button variant="ghost" size="sm" onClick={() => setRevokingChromeos(k)}>
                        {t(k.platform === 'windows' ? 'windows.revoke' : 'chromeos.revoke')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {issuing && site && (
        <IssueDialog
          siteId={site.id}
          rooms={data.data?.rooms ?? []}
          onIssued={(list) => {
            setIssued(list);
            data.reload();
          }}
          onClose={() => setIssuing(false)}
        />
      )}
      {revoking && (
        <FormDialog
          title={t('tokens.revoke')}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            await api.send('DELETE', `/api/v1/enrollments/${revoking}`, undefined, null);
            data.reload();
          }}
          onClose={() => setRevoking(null)}
        />
      )}
      {issuingChromeos && site && (
        <IssueChromeosDialog
          platform={issuingChromeos}
          siteId={site.id}
          rooms={data.data?.rooms ?? []}
          onIssued={(token) => {
            setIssuedChromeos(token);
            data.reload();
          }}
          onClose={() => setIssuingChromeos(null)}
        />
      )}
      {revokingChromeos && (
        <FormDialog
          title={t(revokingChromeos.platform === 'windows' ? 'windows.revoke' : 'chromeos.revoke')}
          description={t(
            revokingChromeos.platform === 'windows' ? 'windows.revoke.confirm' : 'chromeos.revoke.confirm',
          )}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            await api.send('POST', `/api/v1/enrollments/chromeos/${revokingChromeos.id}/revoke`, {}, null);
            data.reload();
          }}
          onClose={() => setRevokingChromeos(null)}
        />
      )}
      {issuedChromeos && (
        <SecretOnce
          title={t(issuedChromeos.platform === 'windows' ? 'windows.issued' : 'chromeos.issued')}
          onClose={() => setIssuedChromeos(null)}
        >
          <p className="text-[12px] text-muted-foreground">
            {t(issuedChromeos.platform === 'windows' ? 'windows.hint' : 'chromeos.hint')}
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate text-[12px] select-all">{issuedChromeos.token}</code>
            <CopyButton text={issuedChromeos.token} />
          </div>
          {issuedChromeos.platform === 'windows' && (
            <div className="flex items-start gap-2">
              <pre className="min-w-0 flex-1 overflow-x-auto rounded bg-hover p-2 text-[11px] select-all">
                {setupCommand(issuedChromeos.token)}
              </pre>
              <CopyButton text={setupCommand(issuedChromeos.token)} label={t('tokens.copyCommand')} />
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t('tokens.expires')}: {at(issuedChromeos.expiresAt)}
          </p>
        </SecretOnce>
      )}
      {issued && (
        <IssuedTokens
          list={issued}
          room={(id) => data.data?.rooms.find((r) => r.id === id)?.name ?? ''}
          onClose={() => setIssued(null)}
        />
      )}
    </>
  );
}

function IssueDialog(props: {
  siteId: string;
  rooms: Room[];
  onIssued: (list: CreateEnrollmentResponse[]) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [roomId, setRoomId] = useState('');
  const [count, setCount] = useState('1');
  const [ttl, setTtl] = useState<'60' | '480' | '1440'>('1440');
  const n = Number(count);
  return (
    <FormDialog
      title={t('tokens.add')}
      submitLabel={t('common.add')}
      disabled={!Number.isInteger(n) || n < 1 || n > 60}
      onSubmit={async () => {
        const { enrollments } = await api.send(
          'POST',
          '/api/v1/enrollments/batch',
          { siteId: props.siteId, ...(roomId ? { roomId } : {}), count: n, expiresInMinutes: Number(ttl) },
          createEnrollmentBatchResponseSchema,
        );
        props.onIssued(enrollments);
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
      <Field label={t('tokens.count')}>
        <Input type="number" min={1} max={60} value={count} onChange={(e) => setCount(e.target.value)} />
      </Field>
      <Field label={t('tokens.ttl')}>
        <Select value={ttl} onChange={(e) => setTtl(e.target.value as typeof ttl)}>
          {(['60', '480', '1440'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`tokens.ttl.${v}`)}
            </option>
          ))}
        </Select>
      </Field>
    </FormDialog>
  );
}

// Windows xona tokeni: setup.cmd va hub-ca.pem bir papkada, administrator sifatida ishga tushiriladi.
const setupCommand = (token: string) => `setup.cmd --hub ${window.location.origin} --token ${token} --ca hub-ca.pem`;

function IssueChromeosDialog(props: {
  platform: Platform;
  siteId: string;
  rooms: Room[];
  onIssued: (token: CreateChromeosTokenResponse) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [roomId, setRoomId] = useState('');
  const windows = props.platform === 'windows';
  const [days, setDays] = useState(windows ? '1' : '30');
  // Windows xonasi uchun standart chegara 40 (tahrirlanadi, bo'shatsa cheklanmaydi).
  const [max, setMax] = useState(windows ? '40' : '');
  const n = Number(days);
  const m = Number(max);
  return (
    <FormDialog
      title={t(windows ? 'windows.add' : 'chromeos.add')}
      submitLabel={t('common.add')}
      disabled={!Number.isInteger(n) || n < 1 || n > 365 || (max !== '' && (!Number.isInteger(m) || m < 1 || m > 5000))}
      onSubmit={async () => {
        props.onIssued(
          await api.send(
            'POST',
            '/api/v1/enrollments/chromeos',
            {
              siteId: props.siteId,
              ...(roomId ? { roomId } : {}),
              expiresInDays: n,
              ...(max ? { maxDevices: m } : {}),
              ...(windows ? { platform: 'windows' } : {}),
            },
            createChromeosTokenResponseSchema,
          ),
        );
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
      <Field label={t('chromeos.days')}>
        <Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
      </Field>
      <Field label={t('chromeos.maxDevices')}>
        <Input type="number" min={1} max={5000} value={max} onChange={(e) => setMax(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function IssuedTokens(props: {
  list: CreateEnrollmentResponse[];
  room: (id: string | null) => string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  // Token bir martalik — har kompyuterga o'z buyrug'i. Ikki qator: cmd.exe `set X=... && ...` qiymat oxiriga
  // bo'sh joy qo'shadi.
  const command = (token: string) => `set "NETSCHOOL_ENROLL_TOKEN=${token}"\nenroll.cmd --hub ${location.origin}`;
  const download = () => {
    const csv = enrollmentsCsv(
      props.list.map((e) => ({ token: e.token, room: props.room(e.roomId), expiresAt: e.expiresAt })),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'enrollment-tokens.csv';
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <SecretOnce title={t('tokens.issued')} onClose={props.onClose}>
      <p className="text-[12px] text-muted-foreground">{t('tokens.command')}</p>
      <ul className="group-box max-h-72 overflow-y-auto">
        {props.list.map((e) => (
          <li key={e.id} className="group-row flex-col items-stretch gap-1">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate text-[12px] select-all">{e.token}</code>
              <CopyButton text={e.token} />
              <CopyButton text={command(e.token)} label={t('tokens.copyCommand')} />
            </div>
            <pre data-testid="enroll-command" className="overflow-x-auto rounded bg-hover p-2 text-[11px] select-all">
              {command(e.token)}
            </pre>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <CopyButton text={props.list.map((e) => e.token).join('\n')} label={t('tokens.copyAll')} />
        <Button variant="secondary" size="sm" onClick={download}>
          {t('tokens.csv')}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">{t('tokens.ca')}</p>
    </SecretOnce>
  );
}
