// Yashirin oyna: ekranni yozib, `segmentSeconds`lik mustaqil WebM bo'laklarini main'ga beradi. Hech narsa saqlanmaydi,
// tarmoqqa chiqmaydi (baytlarni main hub'ga yuboradi). Ovoz va kamera yo'q.
const MIME = 'video/webm;codecs=vp8';

// To'xtatish so'ralganda joriy bo'lak yakunlanib yuboriladi (oxirgi ≤segmentSeconds yo'qolmasin), so'ng stopped().
let stopping = false;
let finish: (() => void) | null = null;
window.netschoolRecorder.onStop(() => {
  stopping = true;
  // Faol MediaRecorder yo'q (oqim o'zi tugagan): main'ni 8 s kuttirmay darhol javob beramiz.
  if (finish) finish();
  else window.netschoolRecorder.stopped();
});

window.netschoolRecorder.onStart(async (o) => {
  const bridge = window.netschoolRecorder;
  if (!MediaRecorder.isTypeSupported(MIME)) return bridge.failed('mime_unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: o.sourceId,
          maxFrameRate: o.fps,
          maxWidth: o.maxWidth,
          maxHeight: o.maxHeight,
        },
      },
    } as unknown as MediaStreamConstraints);
  } catch (err) {
    return bridge.failed(`gum_${(err as Error | null)?.name ?? 'error'}`);
  }
  const track = stream.getVideoTracks()[0];
  if (!track) return bridge.failed('no_track');
  track.onended = () => bridge.failed('track_ended');
  // Ekran matni: kodlovchi harakat silliqligidan ko'ra aniqlikni (o'tkir harflar) tanlasin.
  track.contentHint = 'detail';
  bridge.started();

  // Har bo'lak o'z MediaRecorder'i bilan: sarlavha va kalit kadr bo'lakning boshida, shuning uchun har biri alohida o'ynaydi.
  const record = () => {
    if (stopping) return;
    const recorder = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: o.bitrateKbps * 1000 });
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    const t0 = performance.now();
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => bridge.failed('recorder_error');
    const end = () => {
      if (recorder.state === 'recording') recorder.stop();
      else if (stopping) bridge.stopped(); // allaqachon inactive: onstop kelmasligi mumkin, main kutib qolmasin
    };
    recorder.onstop = () => {
      clearTimeout(timer);
      finish = null;
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      // Keyingi bo'lak darhol boshlanadi: bo'laklar orasidagi uzilish eng kam bo'lsin.
      if (!stopping && track.readyState === 'live') record();
      void new Blob(chunks)
        .arrayBuffer()
        .then((bytes) => {
          if (bytes.byteLength > 0) bridge.segment({ startedAt, durationMs, bytes });
        })
        .finally(() => {
          if (stopping) {
            for (const t of stream.getTracks()) t.stop();
            bridge.stopped();
          }
        });
    };
    recorder.start();
    finish = end;
    const timer = setTimeout(end, o.segmentSeconds * 1000);
  };
  record();
});
