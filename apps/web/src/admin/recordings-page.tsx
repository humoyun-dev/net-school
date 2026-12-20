import { lessonRecordingsSchema, type RecordingSegment, roomSchema } from '@netschool/contracts';
import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import { useApi } from '../api/api-context.tsx';
import { RequireRole } from '../auth/require-role.tsx';
import { useMe } from '../auth/session.tsx';
import { useErrorText, useT } from '../i18n/i18n.tsx';
import { Notice, Toolbar } from '../layout/toolbar.tsx';
import { Button } from '../ui/button.tsx';
import { Select } from '../ui/input.tsx';
import { canManageSite, useAdminSites, useLoad } from './common.tsx';

const roomsSchema = z.object({ rooms: z.array(roomSchema) });
const recordingsSchema = z.array(lessonRecordingsSchema);

// Bo'laklar orasidagi uzilish VAQT bo'yicha aniqlanadi (seq — epoch soniya, hisoblagich emas).
// shortcut: bo'lak davomiyligi taxminiy, shuning uchun 3 s bardosh; kerak bo'lsa agentdan aniq vaqt oling.
const GAP_TOLERANCE_MS = 3000;
const byStart = (a: RecordingSegment, b: RecordingSegment) => Date.parse(a.startedAt) - Date.parse(b.startedAt);
const gapMs = (a: RecordingSegment, b: RecordingSegment) =>
  Date.parse(b.startedAt) - (Date.parse(a.startedAt) + a.durationMs);

export function RecordingsPage() {
  return (
    <RequireRole anyOf={['school_admin']}>
      <RecordingsPanel />
    </RequireRole>
  );
}

type Playlist = { label: string; segments: RecordingSegment[]; index: number };

function RecordingsPanel() {
  const api = useApi();
  const t = useT();
  const errorText = useErrorText();
  const me = useMe();
  const { sites, error: sitesError } = useAdminSites(['school_admin']);
  const [params, setParams] = useSearchParams();
  const site = sites?.find((s) => s.id === params.get('site')) ?? sites?.[0];
  const manage = site ? canManageSite(me, site.id) : false;
  const rooms = useLoad(site && manage ? `rooms:${site.id}` : null, async (signal) => {
    const { rooms } = await api.get(`/api/v1/sites/${site?.id}/rooms`, roomsSchema, signal);
    return rooms;
  });
  const room = rooms.data?.find((r) => r.id === params.get('room')) ?? rooms.data?.[0];
  const lessons = useLoad(room ? `recordings:${room.id}` : null, (signal) =>
    api.get(`/api/v1/rooms/${room?.id}/recordings`, recordingsSchema, signal),
  );
  const [playing, setPlaying] = useState<Playlist | null>(null);
  const problem =
    sitesError || rooms.error || lessons.error ? errorText(sitesError ?? rooms.error ?? lessons.error) : null;
  const sorted = lessons.data && [...lessons.data].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const time = (iso: string) => new Date(iso).toLocaleTimeString();

  return (
    <>
      <Toolbar title={t('nav.recordings')} subtitle={t('recordings.subtitle')}>
        <Select
          aria-label={t('users.site')}
          value={site?.id ?? ''}
          onChange={(e) => {
            setParams({ site: e.target.value });
            setPlaying(null);
          }}
        >
          {sites?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('recordings.room')}
          value={room?.id ?? ''}
          onChange={(e) => {
            setParams({ site: site?.id ?? '', room: e.target.value });
            setPlaying(null);
          }}
        >
          {rooms.data?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Toolbar>
      <div className="flex flex-col gap-3 p-5">
        {problem && <Notice tone="error">{problem}</Notice>}
        {!manage && site && <Notice>{t('common.forbidden')}</Notice>}
        {rooms.data?.length === 0 && <Notice>{t('recordings.noRooms')}</Notice>}
        {playing && (
          <Player
            playlist={playing}
            onEnded={() =>
              setPlaying((p) => (p && p.index + 1 < p.segments.length ? { ...p, index: p.index + 1 } : null))
            }
          />
        )}
        {sorted?.length === 0 && <Notice>{t('recordings.empty')}</Notice>}
        {sorted?.map((lesson) => (
          <section key={lesson.lessonId} className="group-box">
            <h2 className="px-3 pt-2 text-[13px] font-semibold">
              {lesson.title ?? t('recordings.untitled')}
              <span className="ml-2 font-normal text-[12px] text-muted-foreground">
                {new Date(lesson.startedAt).toLocaleString()}
              </span>
            </h2>
            <ul>
              {lesson.devices.map((d) => {
                const segments = [...d.segments].sort(byStart);
                const name = d.hostname ?? t('recordings.unknownDevice');
                return (
                  <li key={d.deviceId} className="group-row flex-wrap items-start">
                    <span className="w-44 truncate text-[13px] font-medium">{name}</span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                      {segments.map((s, i) => {
                        const gap = i > 0 ? gapMs(segments[i - 1] as RecordingSegment, s) : 0;
                        return (
                          <Fragment key={s.id}>
                            {gap > GAP_TOLERANCE_MS && (
                              <span className="text-[11px] text-warning">
                                {t('recordings.gap', { sec: Math.round(gap / 1000) })}
                              </span>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`${name} ${time(s.startedAt)}`}
                              onClick={() => setPlaying({ label: name, segments, index: i })}
                            >
                              {time(s.startedAt)}
                            </Button>
                          </Fragment>
                        );
                      })}
                    </span>
                    <Button size="sm" onClick={() => setPlaying({ label: name, segments, index: 0 })}>
                      {t('recordings.play')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

// Segment `attachment` bilan keladi, shuning uchun blob qilib olib object URL beramiz.
function Player(props: { playlist: Playlist; onEnded: () => void }) {
  const t = useT();
  const { playlist } = props;
  const segment = playlist.segments[playlist.index];
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const segmentId = segment?.id;
  useEffect(() => {
    if (!segmentId) return;
    const abort = new AbortController();
    let url: string | null = null;
    setSrc(null);
    setFailed(false);
    fetch(`/api/v1/recordings/${segmentId}/content`, { credentials: 'same-origin', signal: abort.signal })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(String(res.status)))))
      .then((blob) => {
        // Tozalashdan keyin kelgan blob uchun URL yaratilmasin (revoke qilinmay qolardi).
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {
        // Segment almashganda/yopilganda abort normal holat; xato ko'rsatilmaydi.
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [segmentId]);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[12px] text-muted-foreground">
        {t('recordings.playing')}: {playlist.label} ({playlist.index + 1}/{playlist.segments.length})
      </span>
      {failed && (
        <div className="flex items-center gap-2">
          <Notice tone="error" className="p-0 text-left">
            {t('recordings.playError')}
          </Notice>
          {playlist.index + 1 < playlist.segments.length && (
            <Button size="sm" onClick={props.onEnded}>
              {t('recordings.next')}
            </Button>
          )}
        </div>
      )}
      {src && (
        <video
          className="max-h-[60vh] w-full rounded-md bg-stage"
          src={src}
          controls
          autoPlay
          // Ovoz yo'q: muted bo'lmasa brauzer avtomatik ijroni bloklashi mumkin.
          muted
          onEnded={props.onEnded}
        />
      )}
    </div>
  );
}
