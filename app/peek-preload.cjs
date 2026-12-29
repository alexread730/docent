// The only bridge between the peek bar and the app: named actions out, the panel's state in.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('peek', {
  do: (action) => ipcRenderer.send('peek', String(action)),
  on: (f) => ipcRenderer.on('peek', (_e, state) => f(state)),
});
