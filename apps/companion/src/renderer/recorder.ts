// Yashirin oyna: ekranni yozib, `segmentSeconds`lik mustaqil WebM bo'laklarini main'ga beradi. Hech narsa saqlanmaydi,
// tarmoqqa chiqmaydi (baytlarni main hub'ga yuboradi). Ovoz va kamera yo'q.
const MIME = 'video/webm;codecs=vp8';

window.netschoolRecorder.onStart(async (o) => {
  const bridge = window.netschoolRecorder;
  if (!MediaRecorder.isTypeSupported(MIME)) return bridge.failed();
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
  } catch {
    return bridge.failed();
  }
  const track = stream.getVideoTracks()[0];
  if (!track) return bridge.failed();
  track.onended = () => bridge.failed();
  bridge.started();

  // Har bo'lak o'z MediaRecorder'i bilan: sarlavha va kalit kadr bo'lakning boshida, shuning uchun har biri alohida o'ynaydi.
  const record = () => {
    const recorder = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: o.bitrateKbps * 1000 });
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    const t0 = performance.now();
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => bridge.failed();
    recorder.onstop = () => {
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      // Keyingi bo'lak darhol boshlanadi: bo'laklar orasidagi uzilish eng kam bo'lsin.
      if (track.readyState === 'live') record();
      void new Blob(chunks).arrayBuffer().then((bytes) => {
        if (bytes.byteLength > 0) bridge.segment({ startedAt, durationMs, bytes });
      });
    };
    recorder.start();
    setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, o.segmentSeconds * 1000);
  };
  record();
});
