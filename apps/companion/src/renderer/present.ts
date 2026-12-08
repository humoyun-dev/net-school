// Shu kompyuter ekranini sinfga uzatish (o'qituvchi tanlaganda). O'quvchidan hech nima so'ralmaydi; oyna faqat
// uzatilayotganini bildiradi va u yopilsa uzatish ham to'xtaydi. Hech narsa saqlanmaydi.
import { Room, RoomEvent, Track } from 'livekit-client';

// Sinov build'i: ekran o'rniga harakatlanuvchi rasm (haqiqiy ekranni olish OS ruxsatini talab qiladi).
function synthetic(): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  let frame = 0;
  setInterval(() => {
    context.fillStyle = frame++ % 2 ? '#c00' : '#00c';
    context.fillRect(0, 0, 640, 360);
  }, 100);
  return canvas.captureStream(10);
}

// Electron'ning ekran manbasi: bosishsiz va tanlash oynasisiz (manbani asosiy jarayon beradi).
const screenStream = (sourceId: string) =>
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxFrameRate: 15 } },
  } as unknown as MediaStreamConstraints);

window.netschoolShow.onAccess(async ({ url, token, connecting, sourceId }) => {
  (document.getElementById('state') as HTMLElement).textContent = connecting;
  const fail = () => window.netschoolShow.failed();
  const room = new Room();
  room.on(RoomEvent.Disconnected, fail);
  try {
    const track = (sourceId ? await screenStream(sourceId) : synthetic()).getVideoTracks()[0];
    if (!track) return fail();
    track.onended = fail;
    // iceServers bo'sh: ommaviy STUN serverlariga so'rov ketmaydi.
    await room.connect(url, token, { rtcConfig: { iceServers: [] } });
    await room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShare, simulcast: false });
  } catch {
    fail();
  }
});
