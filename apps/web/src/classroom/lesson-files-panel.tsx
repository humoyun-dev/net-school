import { type LessonFile, lessonFileSchema } from '@netschool/contracts';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { FormDialog, useLoad } from '../admin/common.tsx';
import { useApi } from '../api/api-context.tsx';
import { useErrorText, useI18n } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';

const filesSchema = z.object({ lessonId: z.uuid().nullable(), files: z.array(lessonFileSchema) });
const REFRESH_MS = 10_000;

// Dars fayllari: o'qituvchi sinfga yuboradi, kompyuterlar topshirgan ishlar yuklab olinadi (dars tugagach ham).
export function LessonFilesPanel(props: { roomId: string; lessonId: string | null; canShare: boolean }) {
  const api = useApi();
  const { t, locale } = useI18n();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Fayl tanlagich boshqarilmaydi: yuborilgach qayta yaratiladi (o'sha faylni yana tanlash mumkin).
  const [round, setRound] = useState(0);
  const [removing, setRemoving] = useState<LessonFile | null>(null);
  const url = `/api/v1/rooms/${props.roomId}/lesson-files`;
  const list = useLoad(`${props.roomId}:${props.lessonId}`, (signal) => api.get(url, filesSchema, signal));
  const { reload } = list;
  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const share = async (file: File) => {
    setBusy(true);
    setFailed(null);
    try {
      const query = new URLSearchParams({ name: file.name });
      await api.upload(`/api/v1/lessons/${props.lessonId}/files?${query}`, file, lessonFileSchema);
      reload();
    } catch (err) {
      setFailed(errorText(err));
    }
    setBusy(false);
    setRound((r) => r + 1);
  };
  const files: LessonFile[] = list.data?.files ?? [];
  if (!props.canShare && files.length === 0) return null;

  return (
    <section className="mx-auto mb-6 w-full max-w-[640px] rounded-[var(--radius-window)] bg-card p-4 text-foreground shadow-window">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-[14px] font-semibold">{t('files.title')}</h2>
        {props.canShare && (
          <label className="ml-auto flex items-center gap-2 text-[12px] text-muted-foreground">
            {busy ? t('files.sending') : t('files.share')}
            <input
              key={round}
              type="file"
              aria-label={t('files.share')}
              disabled={busy}
              className="max-w-56 text-[12px]"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void share(file);
              }}
            />
          </label>
        )}
      </div>
      {(failed ?? list.error) ? (
        <p className="mt-2 text-[12px] text-destructive" role="alert">
          {failed ?? errorText(list.error)}
        </p>
      ) : null}
      <ul className="mt-2 flex flex-col">
        {files.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-2 py-1 text-[12px]">
            <a
              className="min-w-0 flex-1 truncate text-primary hover:underline"
              href={`/api/v1/lesson-files/${f.id}/content`}
              download
            >
              {f.name}
            </a>
            <span className="text-muted-foreground">{f.kind === 'material' ? t('files.shared') : f.hostname}</span>
            <span className="tabular text-muted-foreground">{(f.size / 1_000_000).toFixed(1)} MB</span>
            <span className="tabular text-muted-foreground">{new Date(f.createdAt).toLocaleTimeString(locale)}</span>
            <Button variant="ghost" size="sm" onClick={() => setRemoving(f)}>
              {t('files.delete', { name: f.name })}
            </Button>
          </li>
        ))}
      </ul>
      {removing && (
        <FormDialog
          title={t('files.delete', { name: removing.name })}
          submitLabel={t('common.confirm')}
          destructive
          onSubmit={async () => {
            await api.send('DELETE', `/api/v1/lesson-files/${removing.id}`, undefined, null);
            reload();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}
