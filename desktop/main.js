"use strict";
const { app, BrowserWindow, shell, session } = require("electron");
const path = require("node:path");

let mainWindow = null;
let quitting = false;
const childProcesses = new Set();

function trackChildProcess(child) {
  if (!child || typeof child.kill !== "function") return child;
  childProcesses.add(child);
  child.once("exit", () => childProcesses.delete(child));
  child.once("error", () => childProcesses.delete(child));
  return child;
}
function stopChildProcesses() {
  for (const child of [...childProcesses]) {
    try {
      if (!child.killed) child.kill("SIGTERM");
    } catch { /* Process may already have exited. */ }
  }
  const timer = setTimeout(() => {
    for (const child of [...childProcesses]) {
      try { if (!child.killed) child.kill("SIGKILL"); } catch { /* Already exited. */ }
    }
    childProcesses.clear();
  }, 1500);
  timer.unref();
}
function isAllowedNavigation(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:";
  } catch { return false; }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: "#0b0b0f",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "..", "icon-512.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.on("closed", () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
}
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(permission === "notifications");
    });
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
app.on("before-quit", () => {
  quitting = true;
  stopChildProcesses();
});
app.on("window-all-closed", () => {
  stopChildProcesses();
  if (process.platform !== "darwin" || quitting) app.quit();
});
process.on("SIGTERM", () => { stopChildProcesses(); app.quit(); });
process.on("SIGINT", () => { stopChildProcesses(); app.quit(); });
module.exports = { isAllowedNavigation, trackChildProcess, stopChildProcesses };
