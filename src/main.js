const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require("electron");
const path = require("node:path");
const { parseDocument } = require("./document");
const { configure, getVoices, synthesize, previewVoice, shutdown, isInitialSetupRequired } = require("./tts");
const { exportBook } = require("./export");

let mainWindow;
let activeJob = null;
configure({ app, onProgress: message => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("engine-progress", message); } });
function createWindow() {
  mainWindow = new BrowserWindow({ width: 1120, height: 820, minWidth: 900, minHeight: 680, backgroundColor: "#111827", webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}
app.whenReady().then(() => { Menu.setApplicationMenu(null); createWindow(); app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); }); });
app.on("before-quit", shutdown);
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
ipcMain.handle("select-document", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Import a document",
    properties: ["openFile"],
    filters: [{ name: "Supported documents", extensions: ["epub", "txt", "rtf", "doc", "docx", "pdf"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return parseDocument(result.filePaths[0]);
});
ipcMain.handle("initial-setup-required", async () => isInitialSetupRequired());
ipcMain.handle("get-app-version", () => app.getVersion());
ipcMain.handle("open-external", async (_event, url) => {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !["colnatsoft.com", "www.colnatsoft.com", "github.com"].includes(parsed.hostname)) {
    throw new Error("This external link is not allowed.");
  }
  await shell.openExternal(parsed.toString());
  return true;
});
ipcMain.handle("tts-test", async () => getVoices());
ipcMain.handle("preview-voice", async (_event, payload) => previewVoice(payload.settings, payload.text));
ipcMain.handle("choose-output", async () => { const result = await dialog.showOpenDialog(mainWindow, { title: "Choose audio output folder", properties: ["openDirectory", "createDirectory"] }); return result.canceled ? null : result.filePaths[0]; });
ipcMain.handle("generate-book", async (event, payload) => {
  if (activeJob) throw new Error("A generation job is already running.");
  const job = { cancelled: false }; activeJob = job;
  const send = message => { if (!event.sender.isDestroyed()) event.sender.send("generation-progress", message); };
  try { return await exportBook(payload, { cancelled: () => job.cancelled, progress: send, synthesize }); }
  catch (error) { if (job.cancelled || error?.message === "Generation cancelled.") return { cancelled: true }; throw error; }
  finally { activeJob = null; }
});
ipcMain.handle("cancel-generation", async () => { if (activeJob) activeJob.cancelled = true; return true; });
ipcMain.handle("open-folder", async (_event, folder) => { await shell.openPath(folder); return true; });
