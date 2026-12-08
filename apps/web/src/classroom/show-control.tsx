import { mediaInfoSchema, type ShowAccess, showAccessSchema } from '@netschool/contracts';
import { ScreenShare, ScreenShareOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLoad } from '../admin/common.tsx';
import { useApi } from '../api/api-context.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Button } from '../ui/button.tsx';

export type Capture = () => Promise<MediaStream>;
export type Publish = (access: ShowAccess, track: MediaStreamTrack) => Promise<{ close(): Promise<void> }>;

// Ekran 15 kadr/s: matn va sichqoncha uchun yetarli, sinf tarmog'ini kam yuklaydi (spec §11: ~2 Mbit/s).
const captureScreen: Capture = () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });

// livekit-client faqat ko'rsatuv boshlanganda yuklanadi.
const publishScreen: Publish = async (access, track) => {
  const { Room, Track } = await import('livekit-client');
  const room = new Room();
  await room.connect(access.url, access.token);
  await room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShare, simulcast: false });
  return { close: () => room.disconnect() };
};

// O'qituvchi ekranini sinfga uzatish. Hub'da media server sozlanmagan bo'lsa ko'rinmaydi.
export function ShowControl(props: { lessonId: string; capture?: Capture; publish?: Publish }) {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const media = useLoad('media', (signal) => api.get('/api/v1/media', mediaInfoSchema, signal));
  const [state, setState] = useState<'idle' | 'starting' | 'showing'>('idle');
  const [failed, setFailed] = useState<string | null>(null);
  const running = useRef<(() => void) | null>(null);
  const url = `/api/v1/lessons/${props.lessonId}/show`;
  // Sahifadan chiqilsa yoki dars almashsa ko'rsatuv to'xtaydi.
  useEffect(() => () => running.current?.(), []);

  const start = async () => {
    setFailed(null);
    setState('starting');
    let track: MediaStreamTrack | undefined;
    try {
      // Brauzer ekran tanlash oynasini faqat bosishdan keyin darhol ochadi: avval ekran, keyin hub.
      track = (await (props.capture ?? captureScreen)()).getVideoTracks()[0];
    } catch {
      setState('idle');
      return;
    }
    if (!track) return setState('idle');
    const screen = track;
    let started = false;
    try {
      const access = await api.send('POST', url, {}, showAccessSchema);
      started = true;
      const session = await (props.publish ?? publishScreen)(access, screen);
      const stop = () => {
        if (running.current !== stop) return;
        running.current = null;
        screen.stop();
        void session.close().catch(() => {});
        void api.send('DELETE', url, undefined, null, { keepalive: true }).catch(() => {});
        setState('idle');
      };
      running.current = stop;
      screen.onended = stop;
      setState('showing');
    } catch (err) {
      screen.stop();
      if (started) void api.send('DELETE', url, undefined, null).catch(() => {});
      setFailed(errorText(err));
      setState('idle');
    }
  };

  if (!media.data?.enabled) return null;
  return (
    <>
      {state === 'showing' ? (
        <Button variant="destructive" onClick={() => running.current?.()}>
          <ScreenShareOff />
          {t('show.stop')}
        </Button>
      ) : (
        <Button variant="secondary" disabled={state === 'starting'} onClick={() => void start()}>
          <ScreenShare />
          {t('show.start')}
        </Button>
      )}
      {failed && (
        <span className="text-[12px] text-destructive" role="alert">
          {failed}
        </span>
      )}
    </>
  );
}
