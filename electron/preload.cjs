const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ledgerApi", {
  load: () => ipcRenderer.invoke("ledger:load"),
  save: (data) => ipcRenderer.invoke("ledger:save", data),
  exportData: (data) => ipcRenderer.invoke("ledger:export", data),
  importData: () => ipcRenderer.invoke("ledger:import")
});
