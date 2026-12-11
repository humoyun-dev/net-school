import { contextBridge, ipcRenderer } from 'electron';
import type { NetschoolShowBridge } from './show-bridge.ts';

const bridge: NetschoolShowBridge = {
  onAccess: (cb) => {
    ipcRenderer.on('show:access', (_event, message) => cb(message));
  },
  failed: () => ipcRenderer.send('show:failed'),
};

contextBridge.exposeInMainWorld('netschoolShow', bridge);
