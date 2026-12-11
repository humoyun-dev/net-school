import {
  type AppBlockSuspension,
  appBlockSuspensionSchema,
  type PowerScope,
  powerPreviewSchema,
} from '@netschool/contracts';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { ScopePicker } from '../power/scope-picker.tsx';
import { useConfirmedFlow } from '../power/use-confirmed-request.tsx';
import { Button } from '../ui/button.tsx';
import { Field, Input, Select } from '../ui/input.tsx';
import { Section } from '../ui/section.tsx';
import { hhmm } from './hhmm.ts';

const listSchema = z.object({ suspensions: z.array(appBlockSuspensionSchema) });
const BASE = '/api/v1/policies/app-block-suspensions';
const MAX_MINUTES = 720;
const PRESETS = [
  { value: '45', label: 'suspend.d45' },
  { value: '90', label: 'suspend.d90' },
  { value: '240', label: 'suspend.d240' },
  { value: '720', label: 'suspend.d720' },
] as const;

interface Req {
  scope: PowerScope;
  minutes: number;
}

// Dastur taqiqini xona yoki kompyuterlar uchun vaqtincha olib turish (faqat IT admin; dizayn §5.4–5.5).
export function SuspensionsSection({ siteId }: { siteId: string }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const [scope, setScope] = useState<PowerScope | null>(null);
  const [choice, setChoice] = useState<string>('45');
  const [custom, setCustom] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [list, setList] = useState<AppBlockSuspension[]>([]);
  const [error, setError] = useState<string | null>(null);
  const onScope = useCallback((s: PowerScope | null) => setScope(s), []);

  const load = useCallback(
    (signal?: AbortSignal) =>
      api
        .get(`${BASE}?siteId=${siteId}`, listSchema, signal)
        .then((r) => setList(r.suspensions))
        .catch(() => undefined),
    [api, siteId],
  );
  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  // Ko'p qurilmali amal: hub ko'rsatgan son (power preview xuddi shu ko'lam hal qilgichidan foydalanadi).
  const flow = useConfirmedFlow<Req, { deviceCount: number }>(
    {
      preview: (r) =>
        api.send('POST', '/api/v1/power-actions/preview', { type: 'shutdown', scope: r.scope }, powerPreviewSchema),
      submit: (r, count, key) =>
        api.send(
          'POST',
          BASE,
          { scope: r.scope, minutes: r.minutes, confirmDeviceCount: count },
          appBlockSuspensionSchema,
          {
            idempotencyKey: key,
          },
        ),
      title: () => t('suspend.confirm.title'),
      facts: (_p, r) => (
        <li className="text-muted-foreground">
          {t('suspend.confirm.until', { time: hhmm(Date.now() + r.minutes * 60_000) })}
        </li>
      ),
    },
    () => void load(),
  );

  const minutes = choice === 'custom' ? Number(custom) : Number(choice);
  const start = () => {
    if (!scope) return;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void flow.preview({ scope, minutes });
  };
  const cancel = async (s: AppBlockSuspension) => {
    setError(null);
    try {
      await api.send('POST', `${BASE}/${s.id}/cancel`, undefined, appBlockSuspensionSchema);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Section title={t('suspend.title')} footer={t('suspend.hint')}>
      <div className="flex flex-col gap-3 p-3">
        <ScopePicker orgWide={false} kinds={['rooms', 'devices']} site={siteId} onChange={onScope} />
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('suspend.duration')}>
            <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {t(p.label)}
                </option>
              ))}
              <option value="custom">{t('suspend.custom')}</option>
            </Select>
          </Field>
          {choice === 'custom' && (
            <Field label={t('suspend.minutes')}>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_MINUTES}
                className="w-24 tabular"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </Field>
          )}
          <Button type="button" disabled={!scope} onClick={start}>
            {t('suspend.start')}
          </Button>
        </div>
        {[invalid ? t('suspend.invalid', { max: MAX_MINUTES }) : null, flow.error, error].map((m) =>
          m ? (
            <p key={m} role="alert" className="text-[12px] text-destructive">
              {m}
            </p>
          ) : null,
        )}
        <h3 className="text-[12px] font-semibold text-muted-foreground">{t('suspend.active')}</h3>
        {list.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t('suspend.none')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {list.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="tabular">{t('suspend.row', { n: s.deviceCount, time: hhmm(s.endsAt) })}</span>
                <Button size="sm" variant="secondary" onClick={() => void cancel(s)}>
                  {t('suspend.cancel')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {flow.dialog}
    </Section>
  );
}
