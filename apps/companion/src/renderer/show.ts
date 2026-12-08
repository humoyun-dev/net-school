// O'qituvchi ekrani: faqat qabul qiladi (token publish'ga ruxsat bermaydi), hech narsa saqlanmaydi.
import { Room, RoomEvent, Track } from 'livekit-client';

const video = document.getElementById('screen') as HTMLVideoElement;
const state = document.getElementById('state') as HTMLElement;

window.netschoolShow.onAccess(async ({ url, token, connecting, failed }) => {
  state.textContent = connecting;
  const room = new Room();
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== Track.Kind.Video) return;
    track.attach(video);
    state.textContent = '';
  });
  room.on(RoomEvent.Disconnected, () => {
    state.textContent = failed;
  });
  try {
    await room.connect(url, token);
  } catch {
    state.textContent = failed;
  }
});
