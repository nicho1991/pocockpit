// Minimal preload: contextIsolation on, only the IPC bridge is exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pocockpit', {
  sendReady: (cols, rows) => ipcRenderer.send('terminal:ready', { cols, rows }),
  sendInput: (data) => ipcRenderer.send('terminal:input', data),
  sendResize: (cols, rows) => ipcRenderer.send('terminal:resize', { cols, rows }),
  onOutput: (callback) => {
    ipcRenderer.on('terminal:output', (_event, data) => callback(data));
  },
  onAutotest: (callback) => {
    ipcRenderer.on('terminal:autotest:start', () => callback());
  },
  sendAutotestDone: () => ipcRenderer.send('terminal:autotest:done'),
});
