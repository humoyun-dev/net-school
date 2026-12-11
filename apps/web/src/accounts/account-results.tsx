import { type AccountAction, type AccountTargetStatus, accountActionSchema } from '@netschool/contracts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { ApiFailure } from '../api/client.ts';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Notice } from '../layout/toolbar.tsx';
import { Badge } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';

const actionsSchema = z.object({ actions: z.array(accountActionSchema) });
const LIST_REFRESH_MS = 5_000;
const DETAIL_REFRESH_MS = 2_000;
const TONE = { pending: 'neutral', done: 'success', failed: 'danger', expired: 'warning' } as const;

function Summary(props: { summary: AccountAction['summary'] }) {
  const t = useT();
  return (
    <span className="tabular flex flex-wrap gap-1">
      {(Object.keys(TONE) as AccountTargetStatus[])
        .filter((s) => props.summary[s] > 0)
        .map((s) => (
          <Badge key={s} tone={TONE[s]}>
            {t(`account.target.${s}`)}: {props.summary[s]}
          </Badge>
        ))}
    </span>
  );
}

// Yangi amaldan keyin ota-komponent `key` bilan qayta mount qiladi.
export function AccountList(props: { onOpen: (id: string) => void }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const [actions, setActions] = useState<AccountAction[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        setActions((await api.get('/api/v1/account-actions?limit=50', actionsSchema, abort.signal)).actions);
        setError(null);
      } catch (err) {
        if (!abort.signal.aborted) setError(err);
      }
      if (!abort.signal.aborted) timer = setTimeout(load, LIST_REFRESH_MS);
    };
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [api]);
  if (!actions)
    return error ? <Notice tone="error">{errorText(error)}</Notice> : <Notice>{t('common.loading')}</Notice>;
  if (actions.length === 0)
    return (
      <div className="group-box">
        <Notice>{t('power.actions.empty')}</Notice>
      </div>
    );
  return (
    <ul className="group-box overflow-hidden">
      {actions.map((a) => (
        <li key={a.id} className="group-row p-0">
          <button
            type="button"
            className="flex min-h-12 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-left hover:bg-hover"
            onClick={() => props.onOpen(a.id)}
          >
            <span className="flex min-w-[140px] flex-1 flex-col">
              <strong className="text-[13px] font-medium">
                {t(`account.type.${a.type}`)}: {a.accounts.join(', ')}
              </strong>
              <span className="tabular text-[11px] text-muted-foreground">
                {new Date(a.createdAt).toLocaleString()}
              </span>
            </span>
            <Summary summary={a.summary} />
            <ChevronRight aria-hidden className="size-4 text-muted-foreground/70" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// Har kompyuter natijasi; kutilayotgani bor ekan 2 s da yangilanadi.
export function AccountDetail(props: { id: string; onBack: () => void }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const [action, setAction] = useState<AccountAction | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const a = await api.get(`/api/v1/account-actions/${props.id}`, accountActionSchema, abort.signal);
        setAction(a);
        setError(null);
        if (a.summary.pending > 0) timer = setTimeout(load, DETAIL_REFRESH_MS);
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(err);
        // 4xx (ruxsat yo'q, topilmadi) takrorlanganda ham o'zgarmaydi; tarmoq xatosi va 5xx qayta uriniladi.
        if (err instanceof ApiFailure && err.status >= 400 && err.status < 500) return;
        timer = setTimeout(load, DETAIL_REFRESH_MS);
      }
    };
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [api, props.id]);

  return (
    <section className="flex flex-col gap-4">
      <Button variant="link" className="self-start" onClick={props.onBack}>
        <ChevronLeft />
        {t('power.back')}
      </Button>
      {error ? (
        <p className="text-[12px] text-destructive" role="alert">
          {errorText(error)}
        </p>
      ) : null}
      {action && (
        <>
          <div className="group-box flex flex-col gap-2 p-4">
            <h2 className="font-display text-[17px] font-semibold">
              {t(`account.type.${action.type}`)}: {action.accounts.join(', ')}
            </h2>
            <p className="tabular text-[12px] text-muted-foreground">{new Date(action.createdAt).toLocaleString()}</p>
            <Summary summary={action.summary} />
          </div>
          <div className="group-box overflow-hidden">
            <table className="w-full border-collapse text-[13px]">
              <tbody>
                {(action.targets ?? []).map((target) => (
                  <tr key={target.deviceId} className="border-separator [&+&]:border-t-[0.5px]">
                    <td className="px-3.5 py-2 font-medium">{target.hostname}</td>
                    <td className="px-2 py-2">
                      <Badge tone={TONE[target.status]}>{t(`account.target.${target.status}`)}</Badge>
                    </td>
                    <td className="px-3.5 py-2 text-[12px] text-muted-foreground">
                      {target.reason && <p>{t(`account.code.${target.reason}`)}</p>}
                      {target.results.map((r) => (
                        <p key={r.account}>
                          {r.account}: {t(`account.target.${r.outcome}`)}
                          {r.code && `. ${t(`account.code.${r.code}`)}`}
                        </p>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
