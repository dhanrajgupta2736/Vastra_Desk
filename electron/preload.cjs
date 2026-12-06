const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kstDesktop', {
  isDesktop: true,
  listPrinters: () => ipcRenderer.invoke('kst:list-printers'),
  printHtml: (payload) => ipcRenderer.invoke('kst:print-html', payload),
  printTsplRaw: (payload) => ipcRenderer.invoke('kst:print-tspl-raw', payload),
});
