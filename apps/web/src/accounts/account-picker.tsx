import {
  type AccountActionType,
  type AccountInventory,
  accountInventorySchema,
  siteSchema,
} from '@netschool/contracts';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Field, Select } from '../ui/input.tsx';
import { ChoiceRow, Section } from '../ui/section.tsx';

const sitesSchema = z.object({ sites: z.array(siteSchema) });
const MAX_ACCOUNTS = 10;

interface Option {
  name: string;
  adminOnDevices?: number;
}

// Hisob nomi hech qachon qo'lda yozilmaydi: o'tkazish — admin inventaridan, qaytarish — hub'ning `demoted` ro'yxatidan.
// Amal turi o'zgarsa ota-komponent `key` bilan qayta mount qiladi (tanlov tozalanadi).
export function AccountPicker(props: {
  type: AccountActionType;
  orgWide: boolean;
  onChange: (accounts: string[]) => void;
}) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const demote = props.type === 'demote';
  const [sites, setSites] = useState<{ id: string; name: string }[]>([]);
  // '' — butun tashkilot (faqat org admin); null — bino hali tanlanmagan.
  const [site, setSite] = useState<string | null>(props.orgWide ? '' : null);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [coverage, setCoverage] = useState<AccountInventory | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const { onChange } = props;

  useEffect(() => {
    const abort = new AbortController();
    api
      .get('/api/v1/sites', sitesSchema, abort.signal)
      .then((r) => {
        setSites(r.sites);
        setSite((s) => s ?? r.sites[0]?.id ?? null);
      })
      .catch((err) => !abort.signal.aborted && setError(err));
    return () => abort.abort();
  }, [api]);

  useEffect(() => {
    setOptions(null);
    setCoverage(null);
    setChosen([]);
    if (site === null) return;
    setError(null);
    const abort = new AbortController();
    api
      .get(`/api/v1/account-actions/inventory${site ? `?siteId=${site}` : ''}`, accountInventorySchema, abort.signal)
      .then((r) => {
        setCoverage(demote ? r : null);
        setOptions(demote ? r.accounts : r.demoted);
      })
      .catch((err) => !abort.signal.aborted && setError(err));
    return () => abort.abort();
  }, [api, demote, site]);

  useEffect(() => onChange(chosen), [chosen, onChange]);

  const toggle = (name: string) => setChosen((c) => (c.includes(name) ? c.filter((x) => x !== name) : [...c, name]));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="sr-only">{t('account.names')}</legend>
      <Field label={t('account.inventorySite')} className="px-3.5">
        <Select value={site ?? ''} onChange={(e) => setSite(e.target.value)}>
          {props.orgWide && <option value="">{t('policy.scope.org')}</option>}
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Section
        title={t('account.names')}
        footer={coverage && t('account.coverage', { r: coverage.devicesReporting, t: coverage.devicesTotal })}
      >
        {error ? (
          <p className="px-3.5 py-2 text-[12px] text-destructive" role="alert">
            {errorText(error)}
          </p>
        ) : !options ? (
          <p className="px-3.5 py-2 text-[12px] text-muted-foreground">{t('common.loading')}</p>
        ) : options.length === 0 ? (
          <p className="px-3.5 py-2 text-[12px] text-muted-foreground">{t(`account.noNames.${props.type}`)}</p>
        ) : (
          <div className="max-h-64 overflow-y-auto">
            {options.map((o) => (
              <ChoiceRow
                key={o.name}
                control={
                  <input
                    type="checkbox"
                    checked={chosen.includes(o.name)}
                    disabled={!chosen.includes(o.name) && chosen.length >= MAX_ACCOUNTS}
                    onChange={() => toggle(o.name)}
                  />
                }
              >
                {o.adminOnDevices === undefined ? o.name : t('account.adminOn', { name: o.name, n: o.adminOnDevices })}
              </ChoiceRow>
            ))}
          </div>
        )}
      </Section>
    </fieldset>
  );
}
