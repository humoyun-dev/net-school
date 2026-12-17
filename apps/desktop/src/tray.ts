import { Menu, nativeImage, Tray } from 'electron';

// 16x16 bir xil rangli belgi (Companion tray'idagi bilan bir xil; tashqi fayl kerak emas).
const ICON =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGPQz3/9nxLMMGrAqAGjBgwXAwAbHYgf6zXuvgAAAABJRU5ErkJggg==';

// Tray: belgini bosish yoki "Ko'rsatish/Yashirish" asosiy oynani almashtiradi; "Chiqish" ilovani yopadi.
export function createTray(opts: { hub: string | null; onToggle: () => void; onQuit: () => void }): Tray {
  const tray = new Tray(nativeImage.createFromDataURL(`data:image/png;base64,${ICON}`));
  const hub = opts.hub ?? 'Hub sozlanmagan';
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Ko'rsatish/Yashirish", click: opts.onToggle },
      { label: hub, enabled: false },
      { type: 'separator' },
      { label: 'Chiqish', click: opts.onQuit },
    ]),
  );
  tray.on('click', opts.onToggle);
  tray.setToolTip(`NetSchool: ${hub}`);
  return tray;
}
