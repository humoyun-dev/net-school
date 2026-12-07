import { type RoomRestart, roomRestartSchema } from '@netschool/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../api/api-context.tsx';
import { useIntent } from '../api/intent.ts';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';

// Dars tugagach hali boshlanmagan qayta yuklash: o'qituvchi hozir bajaradi yoki bekor qiladi.
export function RestartBanner({ roomId, lessonStatus }: { roomId: string; lessonStatus: string | undefined }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const [restart, setRestart] = useState<RoomRestart['restart']>(null);

  const load = useCallback(
    () =>
      api
        .get(`/api/v1/rooms/${roomId}/restart`, roomRestartSchema)
        .then((r) => setRestart(r.restart))
        .catch(() => {}),
    [api, roomId],
  );
  // Dars holati o'zgarganda (vaqt tugab yopilgani ham) qayta o'qiladi.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lessonStatus — qayta o'qish signali
  useEffect(() => {
    void load();
  }, [load, lessonStatus]);
  // Amal vaqti kelganda yoki boshqa joyda bekor qilinganda banner yo'qolsin.
  useEffect(() => {
    if (!restart) return;
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [restart, load]);

  const now = useIntent(async (key) => {
    const r = await api.send('POST', `/api/v1/lessons/${restart?.lessonId}/restart`, {}, roomRestartSchema, {
      idempotencyKey: key,
    });
    setRestart(r.restart);
  });
  const cancel = useIntent(async () => {
    await api.send('DELETE', `/api/v1/lessons/${restart?.lessonId}/restart`, undefined, null);
    setRestart(null);
  });

  if (!restart || lessonStatus === 'active') return null;
  const error = now.error ?? cancel.error;
  return (
    <div
      role="status"
      className="mx-auto mb-4 flex w-full max-w-[440px] flex-col gap-3 rounded-[var(--radius-window)] bg-card p-5 text-foreground shadow-window"
    >
      <p className="text-[13px]">
        {t('restart.pending', { n: restart.deviceCount, time: new Date(restart.runAt).toLocaleTimeString() })}
      </p>
      <div className="flex gap-2">
        <Button disabled={now.pending} onClick={() => void now.run()}>
          {t('restart.now')}
        </Button>
        <Button variant="secondary" disabled={cancel.pending} onClick={() => void cancel.run()}>
          {t('restart.cancel')}
        </Button>
      </div>
      {error ? (
        <p className="text-[12px] text-destructive" role="alert">
          {errorText(error)}
        </p>
      ) : null}
    </div>
  );
}
