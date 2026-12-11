import {
  baselinePolicyResponseSchema,
  type PolicyVersion,
  policyImpactSchema,
  policyVersionSchema,
  policyVersionsResponseSchema,
  siteSchema,
} from '@netschool/contracts';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { ApiFailure } from '../api/client.ts';
import { RequireRole } from '../auth/require-role.tsx';
import { isOrgAdmin, useMe } from '../auth/session.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Toolbar } from '../layout/toolbar.tsx';
import { useConfirmedFlow } from '../power/use-confirmed-request.tsx';
import { Button } from '../ui/button.tsx';
import { Select } from '../ui/input.tsx';
import { Section } from '../ui/section.tsx';
import { BaselineFields, type BaselineForm, blocksApps, documentOf, formOf } from './baseline-fields.tsx';
import { SuspensionsSection } from './suspensions.tsx';

const sitesSchema = z.object({ sites: z.array(siteSchema) });

type Effective = z.infer<typeof baselinePolicyResponseSchema>['effective'];
// Yozish so'rovi (saqlash yoki tiklash); `confirmDeviceCount` tasdiqdan keyin qo'shiladi.
interface Req {
  method: 'PUT' | 'POST';
  path: string;
  body: unknown;
}

export function PoliciesPage() {
  return (
    <RequireRole anyOf={['school_admin', 'it_support']}>
      <PoliciesPanel />
    </RequireRole>
  );
}

function PoliciesPanel() {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const me = useMe();
  const orgWide = isOrgAdmin(me);
  const [sites, setSites] = useState<{ id: string; name: string }[]>([]);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [current, setCurrent] = useState<PolicyVersion | null>(null);
  const [effective, setEffective] = useState<Effective | null>(null);
  const [versions, setVersions] = useState<PolicyVersion[]>([]);
  const [form, setForm] = useState<BaselineForm>(formOf(null));
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const query = siteId ? `?siteId=${siteId}` : '';

  useEffect(() => {
    const abort = new AbortController();
    api
      .get('/api/v1/sites', sitesSchema, abort.signal)
      .then((r) => {
        setSites(r.sites);
        if (!orgWide) setSiteId((s) => s ?? r.sites[0]?.id ?? null);
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [api, orgWide]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!orgWide && siteId === null) return;
      const [base, list] = await Promise.all([
        api.get(`/api/v1/policies/baseline${query}`, baselinePolicyResponseSchema, signal),
        api.get(`/api/v1/policies/baseline/versions${query}`, policyVersionsResponseSchema, signal),
      ]);
      setCurrent(base.current);
      setEffective(base.effective);
      setForm(formOf(base.current?.document));
      setVersions(list.versions);
    },
    [api, query, orgWide, siteId],
  );
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal).catch(() => undefined);
    return () => abort.abort();
  }, [load]);

  const fail = (err: unknown) => {
    const conflict = err instanceof ApiFailure && err.code === 'conflict';
    setMessage({ tone: 'error', text: conflict ? t('policy.conflict') : errorText(err) });
  };

  const submit = async (r: Req, count?: number) => {
    const sep = r.path.includes('?') ? '&' : '?';
    const saved = await api.send(
      r.method,
      count === undefined ? r.path : `${r.path}${sep}confirmDeviceCount=${count}`,
      r.body,
      policyVersionSchema,
      { headers: { 'if-match': String(current?.version ?? 0) } },
    );
    setMessage({ tone: 'ok', text: t('policy.saved', { v: saved.version }) });
    setCurrent(saved);
    await load().catch(() => undefined);
  };
  // Dastur taqiqi o'chiqdan yoqiqqa o'tsa — ta'sir qiladigan qurilmalar sonini tasdiqlash (spec §5.1).
  const confirmFlow = useConfirmedFlow<Req, { deviceCount: number }>(
    {
      preview: () => api.get(`/api/v1/policies/baseline/impact${query}`, policyImpactSchema),
      submit: (r, count) => submit(r, count),
      title: () => t('policy.confirm.title'),
      facts: () => <li className="text-muted-foreground">{t('policy.confirm.hint')}</li>,
    },
    () => undefined,
  );
  const run = async (r: Req, doc: unknown) => {
    if (blocksApps(doc) && !blocksApps(current?.document)) {
      await confirmFlow.preview(r);
      return;
    }
    setPending(true);
    try {
      await submit(r);
    } catch (err) {
      fail(err);
    } finally {
      setPending(false);
    }
  };

  const save = async () => {
    const { document: body, invalid, appsInvalid } = documentOf(form);
    if (invalid !== null) {
      setMessage({ tone: 'error', text: t('policy.invalidPattern', { p: invalid }) });
      return;
    }
    if (appsInvalid) return; // xato matni AllowedAppsEditor'da ko'rinadi
    await run({ method: 'PUT', path: `/api/v1/policies/baseline${query}`, body }, body);
  };

  const restore = (v: PolicyVersion) =>
    run({ method: 'POST', path: `/api/v1/policies/baseline/versions/${v.id}/restore`, body: undefined }, v.document);

  return (
    <>
      <Toolbar title={t('policy.title')} subtitle={t('policy.subtitle')}>
        <Select
          aria-label={t('policy.scope')}
          value={siteId ?? ''}
          onChange={(e) => {
            setMessage(null);
            setSiteId(e.target.value === '' ? null : e.target.value);
          }}
        >
          {orgWide && <option value="">{t('policy.scope.org')}</option>}
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Toolbar>
      <div className="mx-auto grid w-full max-w-[920px] gap-5 p-5 md:grid-cols-[1fr_260px]">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <BaselineFields form={form} onChange={setForm} wallpaper={{ siteId }} />
          {confirmFlow.error ? (
            <p role="alert" className="text-[12px] text-destructive">
              {confirmFlow.error}
            </p>
          ) : null}
          {message ? (
            <p
              role={message.tone === 'error' ? 'alert' : 'status'}
              className={message.tone === 'error' ? 'text-[12px] text-destructive' : 'text-[12px] text-success'}
            >
              {message.text}
            </p>
          ) : null}
          <Button type="submit" disabled={pending} className="self-start">
            {t('policy.save')}
          </Button>
        </form>
        {siteId !== null && (
          <div className="md:col-span-2">
            <SuspensionsSection siteId={siteId} />
          </div>
        )}
        <aside className="flex flex-col gap-5">
          {effective && siteId !== null && (
            <Section title={t('policy.effective')}>
              <ul className="text-[12px] text-muted-foreground">
                {effective.web.blocked.map((p) => (
                  <li key={p} className="font-mono">
                    {p}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title={t('policy.versions')}>
            {versions.length === 0 ? (
              <p className="text-[12px] text-muted-foreground">{t('policy.none')}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="tabular">
                      v{v.version} · {new Date(v.createdAt).toLocaleString()}
                      {v.restoredFrom ? ` · ${t('policy.restoredFrom')}` : ''}
                    </span>
                    {v.version !== current?.version && (
                      <Button size="sm" variant="secondary" disabled={pending} onClick={() => void restore(v)}>
                        {t('policy.restore', { v: v.version })}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </aside>
      </div>
      {confirmFlow.dialog}
    </>
  );
}
