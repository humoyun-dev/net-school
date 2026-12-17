// Asosiy oyna preload'i (sandbox): sahifaga faqat ulashish holati va "to'xtat" buyrug'i beriladi, `ipcRenderer` emas.
import { contextBridge, ipcRenderer } from 'electron';

export type DesktopBridge = {
  sharing(on: boolean): void;
  onStop(cb: () => void): () => void;
};

const bridge: DesktopBridge = {
  sharing: (on) => ipcRenderer.send('desktop:sharing', on === true),
  onStop: (cb) => {
    const h = () => cb(); // event obyekti sahifaga o'tmaydi
    ipcRenderer.on('desktop:stop', h);
    return () => {
      ipcRenderer.removeListener('desktop:stop', h);
    };
  },
};

contextBridge.exposeInMainWorld('netschoolDesktop', bridge);
