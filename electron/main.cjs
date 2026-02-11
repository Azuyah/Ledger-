const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");

const DATA_FILE = "ledger-data.json";

function getDataPath() {
  return path.join(app.getPath("userData"), DATA_FILE);
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1020,
    minHeight: 700,
    backgroundColor: "#f4f8ff",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  }
}

async function readLedgerData() {
  try {
    const raw = await fs.readFile(getDataPath(), "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function writeLedgerData(data) {
  await fs.mkdir(path.dirname(getDataPath()), { recursive: true });
  await fs.writeFile(getDataPath(), JSON.stringify(data, null, 2), "utf8");
}

app.whenReady().then(() => {
  ipcMain.handle("ledger:load", async () => {
    return readLedgerData();
  });

  ipcMain.handle("ledger:save", async (_event, data) => {
    await writeLedgerData(data);
    return true;
  });

  ipcMain.handle("ledger:export", async (_event, data) => {
    const result = await dialog.showSaveDialog({
      title: "Export Ledger Data",
      defaultPath: "ledger-export.json",
      filters: [{ name: "JSON", extensions: ["json"] }]
    });

    if (result.canceled || !result.filePath) {
      return { ok: false };
    }

    await fs.writeFile(result.filePath, JSON.stringify(data, null, 2), "utf8");
    return { ok: true, filePath: result.filePath };
  });

  ipcMain.handle("ledger:import", async () => {
    const result = await dialog.showOpenDialog({
      title: "Import Ledger Data",
      properties: ["openFile"],
      filters: [{ name: "JSON", extensions: ["json"] }]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false };
    }

    const filePath = result.filePaths[0];
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    await writeLedgerData(parsed);

    return { ok: true, data: parsed };
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
