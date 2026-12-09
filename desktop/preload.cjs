const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('moseNative', {
  platform: process.platform,
  imageHost: process.argv.find(value => value.startsWith('--mose-image='))?.slice(13),
  postMessage: (payload) => ipcRenderer.send('mose:message', payload),
})
