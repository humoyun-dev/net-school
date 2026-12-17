// Ekran tanlash oynasining preload'i (sandbox): renderer'ga faqat ikki funksiya beriladi, `ipcRenderer` emas.
import { contextBridge, ipcRenderer } from 'electron';

export type PickerScreen = { id: string; name: string; thumbnail: string };
export type PickerBridge = {
  onScreens(cb: (screens: PickerScreen[]) => void): void;
  choose(id: string | null): void;
};

const bridge: PickerBridge = {
  onScreens: (cb) => {
    ipcRenderer.on('picker:screens', (_event, screens: PickerScreen[]) => cb(screens));
  },
  choose: (id) => ipcRenderer.send('picker:choose', id),
};

contextBridge.exposeInMainWorld('netschoolPicker', bridge);
