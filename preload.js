const { contextBridge, ipcRenderer } = require("electron");

// Setup page: config only. Main app: Ethernet TCP + serial COM bridges only.
// No other Node or Electron access is exposed.
contextBridge.exposeInMainWorld("weighwiz", {
  getConfig: () => ipcRenderer.invoke("config:get"),
  saveConfig: (config) => ipcRenderer.invoke("config:save", config),
  retry: () => ipcRenderer.invoke("app:retry"),
});

contextBridge.exposeInMainWorld("weighwizTcp", {
  connect: (host, port) => ipcRenderer.invoke("scale-tcp:connect", { host, port }),
  disconnect: () => ipcRenderer.invoke("scale-tcp:disconnect"),
  onData: (cb) => { const h = (_e, text) => cb(text); ipcRenderer.on("scale-tcp:data", h); return () => ipcRenderer.removeListener("scale-tcp:data", h); },
  onError: (cb) => { const h = (_e, msg) => cb(msg); ipcRenderer.on("scale-tcp:error", h); return () => ipcRenderer.removeListener("scale-tcp:error", h); },
  onClose: (cb) => { const h = () => cb(); ipcRenderer.on("scale-tcp:close", h); return () => ipcRenderer.removeListener("scale-tcp:close", h); },
});

contextBridge.exposeInMainWorld("weighwizSerial", {
  listPorts: () => ipcRenderer.invoke("serial:list"),
  choose: (comPort) => ipcRenderer.invoke("serial:choose", comPort),
});
