const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ticketApi', {
  imprimir: () => ipcRenderer.invoke('ticket-imprimir-actual'),
  guardarPdf: () => ipcRenderer.invoke('ticket-pdf-actual')
});
