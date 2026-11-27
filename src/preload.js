const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("appApi", {
  selectDocument: () => ipcRenderer.invoke("select-document"),
  isInitialSetupRequired: () => ipcRenderer.invoke("initial-setup-required"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  openExternal: url => ipcRenderer.invoke("open-external", url),
  testTts: () => ipcRenderer.invoke("tts-test"),
  previewVoice: payload => ipcRenderer.invoke("preview-voice", payload),
  chooseOutput: () => ipcRenderer.invoke("choose-output"),
  generateBook: payload => ipcRenderer.invoke("generate-book", payload),
  cancelGeneration: () => ipcRenderer.invoke("cancel-generation"),
  openFolder: folder => ipcRenderer.invoke("open-folder", folder),
  onProgress: callback => { const handler = (_event, data) => callback(data); ipcRenderer.on("generation-progress", handler); return () => ipcRenderer.removeListener("generation-progress", handler); },
  onEngineProgress: callback => { const handler = (_event, data) => callback(data); ipcRenderer.on("engine-progress", handler); return () => ipcRenderer.removeListener("engine-progress", handler); }
});
