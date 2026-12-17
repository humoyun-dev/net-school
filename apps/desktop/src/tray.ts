import { Menu, nativeImage, Tray } from 'electron';
import { type TrayAction, type TrayState, trayMenuModel } from './tray-menu.ts';

// 16x16 bir xil rangli belgi (Companion tray'idagi bilan bir xil; tashqi fayl kerak emas).
const ICON =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGPQz3/9nxLMMGrAqAGjBgwXAwAbHYgf6zXuvgAAAABJRU5ErkJggg==';
// Ulashish paytidagi belgi: xuddi shu rang, o'ng-pastda oq hoshiyali qizil nuqta.
const SHARING_ICON =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOklEQVR4nGPQz3/9nxLMMGoAHQzABYgyAAaeyiijYGRDcBqASzO6IXgNwKUZ2ZDhbgBFgUhxNBKbkAB1wKfrKFDlgAAAAABJRU5ErkJggg==';

const image = (png: string) => nativeImage.createFromDataURL(`data:image/png;base64,${png}`);

// Tray: belgini bosish yoki "Ko'rsatish/Yashirish" asosiy oynani almashtiradi; ulashish paytida "Ulashishni
// to'xtatish" va qizil nuqtali belgi chiqadi; "Chiqish" ilovani yopadi. `update` menyu/tooltip/belgini qayta quradi.
export function createTray(opts: {
  hub: string | null;
  onToggle: () => void;
  onStop: () => void;
  onQuit: () => void;
}): { tray: Tray; update(state: Omit<TrayState, 'hub'>): void } {
  const tray = new Tray(image(ICON));
  const click: Record<TrayAction, () => void> = { toggle: opts.onToggle, stop: opts.onStop, quit: opts.onQuit };
  const update = (state: Omit<TrayState, 'hub'>) => {
    const model = trayMenuModel({ ...state, hub: opts.hub });
    tray.setContextMenu(
      Menu.buildFromTemplate(
        model.items.flatMap((item) => [
          ...(item.action === 'quit' ? [{ type: 'separator' as const }] : []),
          { label: item.label, enabled: item.enabled, click: item.action ? click[item.action] : undefined },
        ]),
      ),
    );
    tray.setToolTip(model.tooltip);
    tray.setImage(image(state.sharing ? SHARING_ICON : ICON));
  };
  tray.on('click', opts.onToggle);
  update({ sharing: false, visible: true });
  return { tray, update };
}
