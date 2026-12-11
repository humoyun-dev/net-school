import type { WallpaperImage } from '@netschool/contracts';
import { useT } from '../i18n/i18n.tsx';
import { Field, inputClass } from '../ui/input.tsx';
import { Section } from '../ui/section.tsx';
import { type AllowedAppRow, AllowedAppsEditor, parseAllowedApps } from './allowed-apps.tsx';
import { parsePatterns } from './patterns.ts';
import { WallpaperImageField } from './wallpaper-image.tsx';

export interface BaselineForm {
  blocked: string;
  managed: boolean;
  incognito: boolean;
  devTools: boolean;
  standardUser: boolean;
  blockAppInstall: boolean;
  lockWallpaper: boolean;
  allowedApps: AllowedAppRow[];
  wallpaperImage: WallpaperImage | null;
}

export const blocksApps = (doc: unknown) =>
  (doc as { os?: { blockAppInstall?: boolean } } | null)?.os?.blockAppInstall === true;

// Hujjat (faqat shu ko'lamning o'zi) → forma; meros qolgan qiymatlar alohida "amaldagi" ro'yxatda ko'rinadi.
export function formOf(doc: unknown): BaselineForm {
  const d = (doc ?? {}) as {
    web?: { blocked?: string[] };
    browser?: { managed?: boolean; incognito?: string; devTools?: string };
    os?: {
      standardUser?: boolean;
      blockAppInstall?: boolean;
      lockWallpaper?: boolean;
      allowedApps?: AllowedAppRow[];
      wallpaperImage?: WallpaperImage | null;
    };
  };
  return {
    blocked: (d.web?.blocked ?? []).join('\n'),
    managed: d.browser?.managed === true,
    incognito: d.browser?.incognito === 'disabled',
    devTools: d.browser?.devTools === 'disabled',
    standardUser: d.os?.standardUser === true,
    blockAppInstall: d.os?.blockAppInstall === true,
    lockWallpaper: d.os?.lockWallpaper === true,
    allowedApps: d.os?.allowedApps ?? [],
    wallpaperImage: d.os?.wallpaperImage ?? null,
  };
}

// Forma → hujjat; noto'g'ri sayt andozasi bo'lsa `invalid` shu andoza, noto'g'ri istisno qatori bo'lsa `appsInvalid`.
export function documentOf(form: BaselineForm) {
  const parsed = parsePatterns(form.blocked);
  const allowed = parseAllowedApps(form.allowedApps);
  return {
    invalid: parsed.invalid,
    appsInvalid: allowed.invalid,
    document: {
      schemaVersion: 1 as const,
      web: { blocked: parsed.patterns },
      browser: {
        managed: form.managed,
        incognito: form.incognito ? ('disabled' as const) : ('allowed' as const),
        devTools: form.devTools ? ('disabled' as const) : ('allowed' as const),
      },
      os: {
        standardUser: form.standardUser,
        blockAppInstall: form.blockAppInstall,
        lockWallpaper: form.lockWallpaper,
        allowedApps: allowed.apps,
        // Rasm yo'q bo'lsa kalit yozilmaydi: hujjat mazmuni (va hash'i) eskisidek qoladi.
        ...(form.wallpaperImage ? { wallpaperImage: form.wallpaperImage } : {}),
      },
    },
  };
}

// Bazaviy siyosat maydonlari: siyosat sahifasi va kampus amallari dialogi uchun umumiy.
// `wallpaper` berilsa (maktab hub'ining siyosat sahifasi) oboi rasmi boshqaruvi ko'rinadi; kampus dialogida yo'q:
// rasm baytlari maktab hub'iga yuklanadi.
export function BaselineFields(props: {
  form: BaselineForm;
  onChange: (form: BaselineForm) => void;
  wallpaper?: { siteId: string | null };
}) {
  const t = useT();
  const { form, onChange } = props;
  const check = (key: Exclude<keyof BaselineForm, 'blocked' | 'allowedApps' | 'wallpaperImage'>, label: string) => (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" checked={form[key]} onChange={(e) => onChange({ ...form, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <>
      <Section title={t('policy.web')}>
        <Field label={t('policy.blocked')}>
          <textarea
            className={`${inputClass} h-32 py-1.5 font-mono`}
            value={form.blocked}
            onChange={(e) => onChange({ ...form, blocked: e.target.value })}
          />
        </Field>
        <p className="mt-1 text-[11px] text-muted-foreground">{t('policy.blockedHint')}</p>
      </Section>
      <Section title={t('policy.browser')}>
        <div className="flex flex-col gap-2">
          {check('managed', t('policy.managed'))}
          {check('incognito', t('policy.incognito'))}
          {check('devTools', t('policy.devTools'))}
        </div>
      </Section>
      <Section title={t('policy.os')}>
        <p className="mb-2 text-[11px] text-muted-foreground">{t('policy.osHint')}</p>
        <div className="flex flex-col gap-2">
          {check('standardUser', t('policy.os.standardUser'))}
          {check('blockAppInstall', t('policy.os.blockAppInstall'))}
          <AllowedAppsEditor
            rows={form.allowedApps}
            invalid={parseAllowedApps(form.allowedApps).invalid}
            onChange={(allowedApps) => onChange({ ...form, allowedApps })}
          />
          {check('lockWallpaper', t('policy.os.lockWallpaper'))}
          {props.wallpaper && (
            <WallpaperImageField
              value={form.wallpaperImage}
              siteId={props.wallpaper.siteId}
              onChange={(wallpaperImage) => onChange({ ...form, wallpaperImage })}
            />
          )}
        </div>
      </Section>
    </>
  );
}
