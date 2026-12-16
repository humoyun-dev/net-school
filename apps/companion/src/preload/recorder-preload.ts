import { contextBridge, ipcRenderer } from 'electron';
import type { NetschoolRecorderBridge } from './recorder-bridge.ts';

const bridge: NetschoolRecorderBridge = {
  onStart: (cb) => {
    ipcRenderer.on('recorder:start', (_event, opts) => cb(opts));
  },
  started: () => ipcRenderer.send('recorder:started'),
  failed: () => ipcRenderer.send('recorder:failed'),
  segment: (seg) => ipcRenderer.send('recorder:segment', seg),
};

contextBridge.exposeInMainWorld('netschoolRecorder', bridge);
