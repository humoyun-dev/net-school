import { allowedAppSchema, MAX_ALLOWED_APPS } from '@netschool/contracts';
import { useT } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/input.tsx';

export interface AllowedAppRow {
  name: string;
  publisher: string;
  product: string;
}

// To'liq bo'sh qatorlar tashlanadi; qolganlari server bilan bir xil chegaralar bo'yicha tekshiriladi.
export function parseAllowedApps(rows: AllowedAppRow[]): { apps: AllowedAppRow[]; invalid: boolean } {
  const filled = rows
    .map((r) => ({ name: r.name.trim(), publisher: r.publisher.trim(), product: r.product.trim() }))
    .filter((r) => r.name !== '' || r.publisher !== '' || r.product !== '');
  const ok = filled.length <= MAX_ALLOWED_APPS && filled.every((r) => allowedAppSchema.safeParse(r).success);
  return { apps: filled, invalid: !ok };
}

// P2h: dastur taqiqidan istisno (imzo bo'yicha). Satrlarni olish: Get-AppLockerFileInformation.
export function AllowedAppsEditor({
  rows,
  onChange,
  invalid,
}: {
  rows: AllowedAppRow[];
  onChange: (rows: AllowedAppRow[]) => void;
  invalid: boolean;
}) {
  const t = useT();
  const set = (i: number, key: keyof AllowedAppRow, value: string) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
      <span className="field-label">{t('policy.allowedApps')}</span>
      <p className="text-[11px] text-muted-foreground">{t('policy.allowedAppsHint')}</p>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_2fr_1fr_auto] items-center gap-2">
          <Input
            aria-label={`${t('policy.allowedApps.name')} ${i + 1}`}
            placeholder={t('policy.allowedApps.name')}
            maxLength={80}
            value={r.name}
            onChange={(e) => set(i, 'name', e.target.value)}
          />
          <Input
            aria-label={`${t('policy.allowedApps.publisher')} ${i + 1}`}
            placeholder="O=TELEGRAM FZ-LLC, L=DUBAI, C=AE"
            className="font-mono"
            maxLength={400}
            value={r.publisher}
            onChange={(e) => set(i, 'publisher', e.target.value)}
          />
          <Input
            aria-label={`${t('policy.allowedApps.product')} ${i + 1}`}
            placeholder={t('policy.allowedApps.product')}
            className="font-mono"
            maxLength={200}
            value={r.product}
            onChange={(e) => set(i, 'product', e.target.value)}
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            {t('policy.allowedApps.remove')}
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={rows.length >= MAX_ALLOWED_APPS}
          onClick={() => onChange([...rows, { name: '', publisher: '', product: '' }])}
        >
          {t('policy.allowedApps.add')}
        </Button>
        {invalid ? (
          <p role="alert" className="text-[12px] text-destructive">
            {t('policy.allowedApps.invalid')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
