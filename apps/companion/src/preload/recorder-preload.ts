import { contextBridge, ipcRenderer } from 'electron';
import type { NetschoolRecorderBridge } from './recorder-bridge.ts';

const bridge: NetschoolRecorderBridge = {
  onStart: (cb) => {
    ipcRenderer.on('recorder:start', (_event, opts) => cb(opts));
  },
  onStop: (cb) => {
    ipcRenderer.on('recorder:stop', () => cb());
  },
  stopped: () => ipcRenderer.send('recorder:stopped'),
  started: () => ipcRenderer.send('recorder:started'),
  failed: () => ipcRenderer.send('recorder:failed'),
  segment: (seg) => ipcRenderer.send('recorder:segment', seg),
};

contextBridge.exposeInMainWorld('netschoolRecorder', bridge);
