"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agentForgeDesktop", Object.freeze({
  platform: process.platform,
  confirmExit: () => ipcRenderer.invoke("agentforge-confirm-exit"),
  runCodeCommand: (options) => ipcRenderer.invoke("agentforge-code-run",
    options && typeof options === "object" ? options : {}),
  cancelCodeCommand: (runId) => ipcRenderer.invoke("agentforge-code-cancel",
    typeof runId === "string" ? runId.slice(0, 80) : ""),
  bridgeStart: (options) => ipcRenderer.invoke("agentforge-bridge-start", options),
  bridgeStop: () => ipcRenderer.invoke("agentforge-bridge-stop"),
  bridgeStatus: () => ipcRenderer.invoke("agentforge-bridge-status"),
  bridgeApprovePairing: (requestId, approved) => ipcRenderer.invoke("agentforge-bridge-approve-pairing", requestId, approved),
  bridgeRevoke: (requestId) => ipcRenderer.invoke("agentforge-bridge-revoke", requestId),
  bridgeUpdateSnapshot: (snapshot) => ipcRenderer.invoke("agentforge-bridge-snapshot", snapshot),
  browser: Object.freeze({
    navigate: (tabId, url) => ipcRenderer.invoke("agentforge-browser-navigate", tabId, url),
    setBounds: (tabId, bounds) => ipcRenderer.invoke("agentforge-browser-bounds", tabId, bounds),
    back: (tabId) => ipcRenderer.invoke("agentforge-browser-action", tabId, "back"),
    forward: (tabId) => ipcRenderer.invoke("agentforge-browser-action", tabId, "forward"),
    reload: (tabId) => ipcRenderer.invoke("agentforge-browser-action", tabId, "reload"),
    stop: (tabId) => ipcRenderer.invoke("agentforge-browser-action", tabId, "stop"),
    setZoom: (tabId, factor) => ipcRenderer.invoke("agentforge-browser-zoom", tabId, factor),
    closeTab: (tabId) => ipcRenderer.invoke("agentforge-browser-close-tab", tabId),
    // Main process re-validates (scheme/private-host); preload only
    // guarantees a bounded string crosses the bridge.
    openExternal: (url) => ipcRenderer.invoke("agentforge-browser-open-external",
      typeof url === "string" ? url.slice(0, 4096) : ""),
    clearData: () => ipcRenderer.invoke("agentforge-browser-clear-data"),
    capture: (tabId) => ipcRenderer.invoke("agentforge-browser-capture", tabId),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("agentforge-browser-event", listener);
      return () => ipcRenderer.removeListener("agentforge-browser-event", listener);
    }
  }),
  control: Object.freeze({
    configure: (options) => ipcRenderer.invoke("agentforge-control-configure", options),
    execute: (request) => ipcRenderer.invoke("agentforge-control-execute", request),
    emergencyStop: () => ipcRenderer.invoke("agentforge-control-emergency-stop"),
    status: () => ipcRenderer.invoke("agentforge-control-status"),
    audit: () => ipcRenderer.invoke("agentforge-control-audit"),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("agentforge-control-event", listener);
      return () => ipcRenderer.removeListener("agentforge-control-event", listener);
    }
  }),
  ports: Object.freeze({
    list: () => ipcRenderer.invoke("agentforge-ports-list"),
    health: (options) => ipcRenderer.invoke("agentforge-ports-health", options),
    startDevServer: (options) => ipcRenderer.invoke("agentforge-ports-start-dev", options),
    stopDevServer: (id) => ipcRenderer.invoke("agentforge-ports-stop-dev", id),
    startForward: (options) => ipcRenderer.invoke("agentforge-ports-start-forward", options),
    startSshTunnel: (options) => ipcRenderer.invoke("agentforge-ports-start-ssh", options),
    stopForward: (id) => ipcRenderer.invoke("agentforge-ports-stop-forward", id),
    killSwitch: () => ipcRenderer.invoke("agentforge-ports-kill-switch"),
    status: () => ipcRenderer.invoke("agentforge-ports-status"),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("agentforge-ports-event", listener);
      return () => ipcRenderer.removeListener("agentforge-ports-event", listener);
    }
  }),
  onBridgeEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("agentforge-bridge-event", listener);
    return () => ipcRenderer.removeListener("agentforge-bridge-event", listener);
  }
}));
