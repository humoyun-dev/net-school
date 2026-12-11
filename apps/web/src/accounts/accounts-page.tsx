import {
  type AccountActionType,
  type AccountPreview,
  accountActionSchema,
  accountActionTypeSchema,
  accountPreviewSchema,
  type PowerScope,
  type PreviewAccountActionRequest,
} from '@netschool/contracts';
import { useCallback, useState } from 'react';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { isOrgAdmin, useMe } from '../auth/session.tsx';
import { useT } from '../i18n/i18n.tsx';
import { Toolbar } from '../layout/toolbar.tsx';
import { PowerColumns } from '../power/power-columns.tsx';
import { ScopePicker } from '../power/scope-picker.tsx';
import { useConfirmedFlow } from '../power/use-confirmed-request.tsx';
import { Button } from '../ui/button.tsx';
import { ChoiceRow, Section } from '../ui/section.tsx';
import { AccountPicker } from './account-picker.tsx';
import { AccountDetail, AccountList } from './account-results.tsx';

export function AccountsPage() {
  return (
    <RequireRole anyOf={['school_admin', 'it_support']}>
      <AccountsPanel />
    </RequireRole>
  );
}

// Dizayn §5.3: ko'lam va hisob nomlari → preview → tasdiq → har kompyuter natijasi.
function AccountsPanel() {
  const api = useApi();
  const t = useT();
  const orgWide = isOrgAdmin(useMe());
  const [type, setType] = useState<AccountActionType>('demote');
  const [scope, setScope] = useState<PowerScope | null>(null);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const onScope = useCallback((s: PowerScope | null) => setScope(s), []);
  const onAccounts = useCallback((a: string[]) => setAccounts(a), []);
  const request = useConfirmedFlow<PreviewAccountActionRequest, AccountPreview>(
    {
      preview: (body) => api.send('POST', '/api/v1/account-actions/preview', body, accountPreviewSchema),
      submit: async (body, count, key) => {
        const created = await api.send(
          'POST',
          '/api/v1/account-actions',
          { ...body, confirmDeviceCount: count },
          accountActionSchema,
          { idempotencyKey: key },
        );
        setOpened(created.id);
      },
      title: (body) => t('account.confirm.title', { type: t(`account.type.${body.type}`) }),
      facts: (p, body) => (
        <>
          <li>{t('account.confirm.accounts', { names: body.accounts.join(', ') })}</li>
          {/* Qaytarishda admin sonlari "allaqachon admin" ma'nosida — ko'rsatilmaydi. */}
          {body.type === 'demote' && (
            <>
              <li>{t('account.confirm.adminDevices', { n: p.adminDevices })}</li>
              <li className={p.noOtherAdmin > 0 ? 'font-semibold text-warning' : undefined}>
                {t('account.confirm.noOtherAdmin', { n: p.noOtherAdmin })}
              </li>
              {p.remainingAdmins.length > 0 && (
                <li>
                  {t('account.confirm.remaining', {
                    names: p.remainingAdmins.map((a) => `${a.name} (${a.devices})`).join(', '),
                  })}
                </li>
              )}
            </>
          )}
          <li className="text-muted-foreground">{t('account.confirm.offline', { n: p.offline })}</li>
          <li className="text-muted-foreground">{t('account.confirm.noInventory', { n: p.noInventory })}</li>
          <li className="mt-1 text-[11px] text-muted-foreground">{t('account.confirm.advisory')}</li>
        </>
      ),
    },
    () => setRefresh((n) => n + 1),
  );
  const ready = scope !== null && accounts.length > 0;

  return (
    <>
      <Toolbar title={t('account.title')} subtitle={t('account.subtitle')} />
      <PowerColumns
        form={
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) void request.preview({ type, scope, accounts });
            }}
          >
            <fieldset>
              <legend className="sr-only">{t('account.type')}</legend>
              <Section title={t('account.type')}>
                {accountActionTypeSchema.options.map((o) => (
                  <ChoiceRow
                    key={o}
                    control={
                      <input
                        type="radio"
                        name="account-type"
                        checked={type === o}
                        onChange={() => {
                          setType(o);
                          setAccounts([]);
                        }}
                      />
                    }
                  >
                    {t(`account.type.${o}`)}
                  </ChoiceRow>
                ))}
              </Section>
            </fieldset>
            <ScopePicker orgWide={orgWide} onChange={onScope} />
            <AccountPicker key={type} type={type} orgWide={orgWide} onChange={onAccounts} />
            {request.error && (
              <p className="text-[12px] text-destructive" role="alert">
                {request.error}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!ready}>
                {t('power.continue')}
              </Button>
            </div>
          </form>
        }
      >
        {opened ? (
          <AccountDetail key={opened} id={opened} onBack={() => setOpened(null)} />
        ) : (
          <AccountList key={refresh} onOpen={setOpened} />
        )}
        {request.dialog}
      </PowerColumns>
    </>
  );
}
