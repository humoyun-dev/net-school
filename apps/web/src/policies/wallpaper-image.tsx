import { WALLPAPER_MAX_BYTES, type WallpaperImage, wallpaperImageSchema } from '@netschool/contracts';
import { useRef, useState } from 'react';
import { useApi } from '../api/api-context.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';

// Oboi rasmi: yuklash, kichik ko'rinish, olib tashlash. Rasm hub'ga darhol yuklanadi, siyosatga esa faqat "Saqlash"
// bilan tushadi (bazaviy siyosatning o'z If-Match oqimi).
export function WallpaperImageField(props: {
  value: WallpaperImage | null;
  siteId: string | null;
  onChange: (image: WallpaperImage | null) => void;
}) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Yuklangan, lekin hali saqlanmagan rasm hub'dan o'qilmaydi: fayl o'zidan ko'rsatiladi.
  const [local, setLocal] = useState<{ sha256: string; url: string } | null>(null);
  const { value } = props;
  const query = props.siteId ? `?siteId=${props.siteId}` : '';

  const pick = async (file: File) => {
    setError(null);
    if (file.size === 0 || file.size > WALLPAPER_MAX_BYTES || !/^image\/(jpeg|png)$/.test(file.type)) {
      setError(t('policy.wallpaper.invalid'));
      return;
    }
    // Sarlavhasi to'g'ri, lekin buzuq fayl hub orqali kompyuterlarga tarqalmasin: brauzer uni dekodlay olishi shart.
    if (typeof createImageBitmap === 'function') {
      try {
        (await createImageBitmap(file)).close();
      } catch {
        setError(t('policy.wallpaper.invalid'));
        return;
      }
    }
    setBusy(true);
    try {
      const image = await api.upload(`/api/v1/policies/wallpaper-image${query}`, file, wallpaperImageSchema);
      if (typeof URL.createObjectURL === 'function') setLocal({ sha256: image.sha256, url: URL.createObjectURL(file) });
      props.onChange(image);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const src = value
    ? local?.sha256 === value.sha256
      ? local.url
      : `/api/v1/policies/wallpaper-image/${value.sha256}${query}`
    : null;
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
      <span className="field-label">{t('policy.wallpaper')}</span>
      <p className="text-[11px] text-muted-foreground">{t('policy.wallpaper.hint')}</p>
      {src ? (
        <img
          src={src}
          alt={t('policy.wallpaper.preview')}
          className="h-24 w-40 rounded-[var(--radius-control)] object-cover ring-[0.5px] ring-control-border"
        />
      ) : (
        <p className="text-[12px] text-muted-foreground">{t('policy.wallpaper.none')}</p>
      )}
      <div className="flex gap-2">
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png"
          className="sr-only"
          aria-label={t('policy.wallpaper.choose')}
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void pick(file);
          }}
        />
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          {t('policy.wallpaper.choose')}
        </Button>
        {value && (
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => props.onChange(null)}>
            {t('policy.wallpaper.remove')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
