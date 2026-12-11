// O'qituvchi ekrani: faqat qabul qiladi (token publish'ga ruxsat bermaydi), hech narsa saqlanmaydi.
import { Room, RoomEvent, Track } from 'livekit-client';

// Shu vaqtda video kelmasa oyna yopiladi (o'quvchi qora ekran ortida qolmasin).
const NO_VIDEO_MS = 20_000;

const video = document.getElementById('screen') as HTMLVideoElement;
const state = document.getElementById('state') as HTMLElement;

window.netschoolShow.onAccess(async ({ url, token, connecting }) => {
  state.textContent = connecting;
  const fail = () => window.netschoolShow.failed();
  const waiting = setTimeout(fail, NO_VIDEO_MS);
  const room = new Room();
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== Track.Kind.Video) return;
    clearTimeout(waiting);
    track.attach(video);
    state.textContent = '';
  });
  room.on(RoomEvent.Disconnected, fail);
  try {
    // iceServers bo'sh: media server taklif qiladigan ommaviy STUN'larga (Google, Twilio) so'rov ketmaydi.
    await room.connect(url, token, { rtcConfig: { iceServers: [] } });
  } catch {
    fail();
  }
});
