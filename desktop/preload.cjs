// Runs in the dashboard page (context-isolated, sandboxed). Exposes only the few actions below.
const { contextBridge, ipcRenderer } = require("electron");

const num = (n) => Number(n) || 0;
const box = (b) => ({ x: num(b && b.x), y: num(b && b.y), width: num(b && b.width), height: num(b && b.height) });
const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  signIn: (clientId) => call("auth:signin", String(clientId || "")),
  browser: {
    open: (bounds) => call("browser:open", box(bounds)),
    hide: () => call("browser:hide"),
    getState: () => call("browser:state"),
    newTab: (url) => call("browser:new", url === undefined ? "" : String(url)),
    closeTab: (id) => call("browser:close", num(id)),
    activate: (id) => call("browser:activate", num(id)),
    go: (id, input) => call("browser:go", num(id), String(input || "")),
    back: (id) => call("browser:back", num(id)),
    forward: (id) => call("browser:forward", num(id)),
    reload: (id) => call("browser:reload", num(id)),
    stop: (id) => call("browser:stop", num(id)),
    home: (id) => call("browser:home", num(id)),
    onState: (cb) => {
      const handler = (_event, state) => cb(state);
      ipcRenderer.on("browser:state", handler);
      return () => ipcRenderer.removeListener("browser:state", handler);
    },
  },
});
