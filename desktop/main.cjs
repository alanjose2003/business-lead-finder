/**
 * Business Lead Finder desktop shell.
 * - The dashboard (React app) is loaded in the main window: from the Vite dev server in development, from a tiny local
 *   server in the installed app (it serves the built files and forwards /api/gas to Apps Script, like Vite/Netlify do).
 *   Sign-in stays the dashboard's own Google sign-in; Electron adds no login of its own.
 * - The Browser page is a tabbed browser: each tab is a WebContentsView (sandboxed, no Node.js). WhatsApp Web tabs
 *   use their own persistent session ("persist:whatsapp"), so the QR login survives restarts.
 */
const crypto = require("crypto");
const { app, BrowserWindow, WebContentsView, ipcMain, shell, session, Menu, dialog } = require("electron");
const path = require("path");
const http = require("http");
const fs = require("fs");

const DEV = !app.isPackaged && process.env.BLF_DEV === "1";
const APP_HOST = "localhost";
const PREFERRED_PORT = Number(process.env.BLF_PORT) || 5173;
const WA_URL = "https://web.whatsapp.com/";
const WA_HOSTS = ["web.whatsapp.com"];
const WA_PARTITION = "persist:whatsapp";
const MAX_BODY = 5 * 1024 * 1024;

// WhatsApp Web only runs in a browser that does not call itself "Electron"; the dashboard window keeps its honest identity.
const waUserAgent = () => app.userAgentFallback.replace(/\s*Electron\/\S+/, "").replace(/\s*business-lead-finder-desktop\/\S+/i, "").replace(/\s*Business Lead Finder\/\S+/i, "");

let mainWindow = null;
let appOrigin = `http://${APP_HOST}:${PREFERRED_PORT}`;
let startUrl = "";

if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on("second-instance", () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

/* ---------------- local server for the installed app ---------------- */

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".map": "application/json" };

function readConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, "app-config.json"), "utf8")); } catch { return {}; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function startLocalServer(webRoot, appsScriptUrl) {
  const root = path.resolve(webRoot);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname === "/api/gas") {
        if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
        const target = new URL(appsScriptUrl);
        if (url.search) target.search = url.search;
        const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
        const headers = {};
        if (req.headers["content-type"]) headers["Content-Type"] = req.headers["content-type"];
        const up = await fetch(target, { method: req.method, headers, body, redirect: "follow" });
        const text = await up.text();
        res.writeHead(up.status, { "Content-Type": up.headers.get("content-type") || "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(text);
      }
      if (url.pathname.startsWith("/api/")) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ ok: false, error: { code: "NOT_AVAILABLE", message: "This feature is only available on the hosted website." } }));
      }
      let file = path.resolve(root, "." + decodeURIComponent(url.pathname));
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html"); // single-page app routes
      res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache" });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: { code: "BAD_GATEWAY", message: "Could not reach the backend." } }));
    }
  });
  const listen = (port) => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { server.removeListener("error", reject); resolve(server.address().port); });
  });
  // The dashboard's Google sign-in only accepts the registered origin (http://localhost:5173): use it when free.
  return listen(PREFERRED_PORT).catch(() => listen(0));
}

/* ---------------- Browser tabs (WebContentsView) ---------------- */
// Every tab is its own WebContentsView: sandboxed, no Node.js, context-isolated. WhatsApp Web tabs share one dedicated
// persistent session ("persist:whatsapp") so the QR login survives restarts; all other tabs share "persist:browser".

const HOME_URL = "https://www.google.com/";
const BROWSER_PARTITION = "persist:browser";
const MAX_TABS = 20;

const tabs = new Map();          // id -> { view, state }
let tabOrder = [];
let activeId = null;
let nextTabId = 1;
let browserVisible = false;      // the Browser page of the dashboard is on screen
let browserBounds = null;
const configured = new Set();

const isHttp = (u) => { try { const p = new URL(u).protocol; return p === "https:" || p === "http:"; } catch { return false; } };
const isWaUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" && WA_HOSTS.includes(x.hostname); } catch { return false; } };
const isMailOrTel = (u) => { try { return ["mailto:", "tel:"].includes(new URL(u).protocol); } catch { return false; } };

/** What the address bar accepts: a web address, or anything else becomes a Google search. */
function resolveInput(raw) {
  const text = String(raw || "").trim().slice(0, 2048);
  if (!text) return HOME_URL;
  if (/^https?:\/\//i.test(text)) return isHttp(text) ? text : searchUrl(text);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^localhost:\d+/i.test(text)) return searchUrl(text); // javascript:, file:, data: ... are never opened
  if (!/\s/.test(text) && (/^localhost(:\d+)?(\/|$)/i.test(text) || /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(text))) {
    const url = (/^localhost/i.test(text) ? "http://" : "https://") + text;
    return isHttp(url) ? url : searchUrl(text);
  }
  return searchUrl(text);
}
const searchUrl = (q) => "https://www.google.com/search?q=" + encodeURIComponent(q);

function sessionFor(partition) {
  const ses = session.fromPartition(partition);
  if (!configured.has(partition)) {
    configured.add(partition);
    const wa = partition === WA_PARTITION;
    const allowed = new Set(wa ? ["notifications", "media", "clipboard-sanitized-write", "clipboard-read", "fullscreen"] : ["clipboard-sanitized-write", "fullscreen"]);
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allowed.has(permission) && (!wa || isWaUrl(details.requestingUrl || ""))));
    ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && (!wa || isWaUrl(origin || "")));
  }
  return ses;
}

function snapshot(tab) {
  const wc = tab.view.webContents;
  const s = tab.state;
  const url = wc.getURL() || s.url;
  s.url = url;
  s.canGoBack = wc.navigationHistory.canGoBack();
  s.canGoForward = wc.navigationHistory.canGoForward();
  s.secure = url.startsWith("https://") ? "secure" : url.startsWith("http://") ? "insecure" : "none";
  return { ...s };
}

function pushState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("browser:state", { activeId, tabs: tabOrder.map((id) => snapshot(tabs.get(id))) });
}

function layoutTabs() {
  for (const [id, tab] of tabs) {
    if (browserBounds) tab.view.setBounds({ x: Math.round(browserBounds.x), y: Math.round(browserBounds.y), width: Math.max(0, Math.round(browserBounds.width)), height: Math.max(0, Math.round(browserBounds.height)) });
    tab.view.setVisible(browserVisible && id === activeId);
  }
}

function createTab(rawUrl, opts = {}) {
  if (tabs.size >= MAX_TABS) return null;
  const url = rawUrl ? resolveInput(rawUrl) : HOME_URL;
  const partition = opts.partition || (isWaUrl(url) ? WA_PARTITION : BROWSER_PARTITION);
  const id = nextTabId++;
  const view = new WebContentsView({ webPreferences: { session: sessionFor(partition), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true } });
  view.setBackgroundColor("#ffffff");
  view.setVisible(false);
  const wc = view.webContents;
  wc.setUserAgent(waUserAgent());
  const tab = { view, partition, state: { id, title: "New tab", url, loading: true, canGoBack: false, canGoForward: false, favicon: "", secure: "none", error: "", unread: 0 } };
  tabs.set(id, tab);
  tabOrder.push(id);
  mainWindow.contentView.addChildView(view);

  // Only web pages open in a tab. Mail/phone links go to the system; WhatsApp Web always opens in its own session.
  const guard = (event, target) => {
    if (isMailOrTel(target)) { event.preventDefault(); shell.openExternal(target); return; }
    if (!isHttp(target)) { event.preventDefault(); return; }
    if (partition !== WA_PARTITION && isWaUrl(target)) { event.preventDefault(); openInNewTab(target); }
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  wc.setWindowOpenHandler(({ url: target }) => {
    if (isMailOrTel(target)) shell.openExternal(target);
    else if (isHttp(target)) openInNewTab(target, partition === WA_PARTITION && isWaUrl(target) ? WA_PARTITION : undefined);
    return { action: "deny" };
  });

  const sync = () => { if (tabs.has(id)) pushState(); };
  wc.on("did-start-loading", () => { tab.state.loading = true; tab.state.error = ""; sync(); });
  wc.on("did-stop-loading", () => { tab.state.loading = false; sync(); });
  wc.on("did-finish-load", () => { tab.state.loading = false; sync(); }); // pages like Google keep connections open: the page itself is ready
  wc.on("did-navigate", sync);
  wc.on("did-navigate-in-page", sync);
  wc.on("page-title-updated", (_e, title) => {
    tab.state.title = title || tab.state.title;
    const m = /^\((\d+)\)/.exec(title || "");
    tab.state.unread = m ? Number(m[1]) : 0;
    sync();
  });
  wc.on("page-favicon-updated", (_e, icons) => { tab.state.favicon = (icons || []).find((i) => /^https:/.test(i)) || ""; sync(); });
  wc.on("did-fail-load", (_e, code, desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: replaced by another navigation
    tab.state.loading = false;
    tab.state.error = (desc || "The page could not be loaded").replace(/^ERR_/, "").replace(/_/g, " ").toLowerCase();
    tab.state.url = failedUrl || tab.state.url;
    sync();
  });
  wc.loadURL(url).catch(() => { /* reported through did-fail-load */ });
  return id;
}

function openInNewTab(url, partition) {
  // WhatsApp Web is one session: a second tab would log the first one out, so reuse the open one.
  if (isWaUrl(url)) {
    const open = tabOrder.find((tid) => tabs.get(tid).partition === WA_PARTITION);
    if (open) { activateTab(open); return; }
  }
  const id = createTab(url, { partition });
  if (id) activateTab(id);
}

function activateTab(id) {
  if (!tabs.has(id)) return;
  activeId = id;
  layoutTabs();
  pushState();
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  const at = tabOrder.indexOf(id);
  tabs.delete(id);
  tabOrder = tabOrder.filter((t) => t !== id);
  mainWindow.contentView.removeChildView(tab.view);
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  if (!tabOrder.length) { const nid = createTab(HOME_URL); activeId = nid; }
  else if (activeId === id) activeId = tabOrder[Math.min(at, tabOrder.length - 1)];
  layoutTabs();
  pushState();
}

/** Only the dashboard page of the main window may call these. */
function fromDashboard(event) {
  return Boolean(mainWindow && event.sender === mainWindow.webContents && event.senderFrame && event.senderFrame.url.startsWith(appOrigin));
}

function registerIpc() {
  const guarded = (name, fn) => ipcMain.handle(name, (event, ...args) => { if (!fromDashboard(event)) throw new Error("Not allowed"); return fn(...args); });
  const tabOf = (id) => tabs.get(Number(id));
  guarded("auth:signin", (clientId) => signInWithBrowser(String(clientId)));
  guarded("browser:open", (b) => {           // the Browser page is on screen at these bounds (creates the first tab on first use)
    const ok = b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) && b.width > 0 && b.height > 0;
    if (!ok) return;
    if (!tabs.size) activeId = createTab(HOME_URL);
    browserBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    browserVisible = true;
    layoutTabs(); pushState();
  });
  guarded("browser:hide", () => { browserVisible = false; layoutTabs(); });
  guarded("browser:state", () => ({ activeId, tabs: tabOrder.map((id) => snapshot(tabs.get(id))) }));
  guarded("browser:new", (url) => { openInNewTab(url ? String(url) : HOME_URL); return activeId; });
  guarded("browser:close", (id) => closeTab(Number(id)));
  guarded("browser:activate", (id) => activateTab(Number(id)));
  guarded("browser:go", (id, input) => {
    const tab = tabOf(id); if (!tab) return;
    const url = resolveInput(input);
    if (tab.partition !== WA_PARTITION && isWaUrl(url)) { openInNewTab(url); return; }
    tab.state.error = ""; tab.state.url = url;
    tab.view.webContents.loadURL(url).catch(() => { /* reported through did-fail-load */ });
    pushState();
  });
  guarded("browser:back", (id) => { const t = tabOf(id); if (t && t.view.webContents.navigationHistory.canGoBack()) t.view.webContents.navigationHistory.goBack(); });
  guarded("browser:forward", (id) => { const t = tabOf(id); if (t && t.view.webContents.navigationHistory.canGoForward()) t.view.webContents.navigationHistory.goForward(); });
  guarded("browser:reload", (id) => {
    const t = tabOf(id); if (!t) return;
    t.state.error = "";
    if (t.view.webContents.getURL()) t.view.webContents.reload(); else t.view.webContents.loadURL(t.state.url).catch(() => {});
  });
  guarded("browser:stop", (id) => { const t = tabOf(id); if (t) t.view.webContents.stop(); });
  guarded("browser:home", (id) => { const t = tabOf(id); if (t) t.view.webContents.loadURL(HOME_URL).catch(() => {}); });
}


/* ---------------- Google sign-in through the system browser ---------------- */
// Google refuses to sign people in inside embedded windows, so the sign-in opens in the user's own browser and Google
// sends the result back to this short-lived local address (http://localhost:53682/callback, registered in Google Cloud).

const AUTH_PORT = 53682;
const CALLBACK_PAGE = '<!doctype html><meta charset="utf-8"><title>Business Lead Finder</title><body style="font-family:system-ui;text-align:center;padding:60px"><h2 id="m">Finishing sign-in...</h2><script>' +
  'var h=location.hash.slice(1);fetch("/token",{method:"POST",headers:{"Content-Type":"text/plain"},body:h}).then(function(r){document.getElementById("m").textContent=r.ok?"Signed in. You can close this tab and return to Business Lead Finder.":"Sign-in failed. Close this tab and try again."});history.replaceState(null,"","/callback");</script></body>';

let authPending = null;

function signInWithBrowser(clientId) {
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) return Promise.reject(new Error("Invalid Google client id."));
  if (authPending) authPending.finish(new Error("Sign-in was restarted."));
  const state = crypto.randomBytes(16).toString("hex");
  const nonce = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    const servers = [];
    let timer = null;
    const finish = (err, token) => {
      if (!authPending) return;
      authPending = null;
      clearTimeout(timer);
      servers.forEach((srv) => srv.close());
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
      err ? reject(err) : resolve(token);
    };
    authPending = { finish };
    const handler = (req, res) => {
      const url = new URL(req.url || "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/callback") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(CALLBACK_PAGE);
      }
      if (req.method === "POST" && url.pathname === "/token") {
        readBody(req).then((buf) => {
          const p = new URLSearchParams(buf.toString("utf8"));
          const idToken = p.get("id_token") || "";
          let claims = {};
          try { claims = JSON.parse(Buffer.from(idToken.split(".")[1] || "", "base64url").toString("utf8")); } catch { /* checked below */ }
          const ok = p.get("state") === state && claims.nonce === nonce && claims.aud === clientId && !p.get("error");
          res.writeHead(ok ? 200 : 400, { "Content-Type": "text/plain" });
          res.end(ok ? "ok" : "bad");
          finish(ok ? null : new Error(p.get("error") ? "Google sign-in was cancelled or refused." : "The sign-in response could not be verified."), idToken);
        }).catch(() => { res.writeHead(400); res.end(); });
        return;
      }
      res.writeHead(404); res.end();
    };
    let listening = 0;
    ["127.0.0.1", "::1"].forEach((host) => {
      const srv = http.createServer(handler);
      srv.on("error", () => { /* the other address family may be unavailable */ });
      srv.listen(AUTH_PORT, host, () => { listening++; if (listening === 1) openBrowser(); });
      servers.push(srv);
    });
    function openBrowser() {
      const q = new URLSearchParams({ client_id: clientId, redirect_uri: "http://localhost:" + AUTH_PORT + "/callback", response_type: "id_token",
        scope: "openid email profile", prompt: "select_account", nonce, state });
      shell.openExternal("https://accounts.google.com/o/oauth2/v2/auth?" + q.toString());
    }
    setTimeout(() => { if (!listening) finish(new Error("Port " + AUTH_PORT + " is busy. Close the other program using it and try again.")); }, 2500);
    timer = setTimeout(() => finish(new Error("Sign-in timed out. Try again.")), 3 * 60 * 1000);
  });
}

/* ---------------- main window ---------------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 640, show: false, backgroundColor: "#f6f7f5", title: "Business Lead Finder",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => { mainWindow = null; tabs.clear(); tabOrder = []; activeId = null; browserVisible = false; });

  const wc = mainWindow.webContents;
  wc.on("will-navigate", (event, url) => {
    if (url.startsWith(appOrigin)) return;
    event.preventDefault();
    if (isSafeExternal(url)) shell.openExternal(url);
  });
  // Google's sign-in opens a small popup on accounts.google.com: allow just that. Everything else opens in the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    try { if (new URL(url).hostname === "accounts.google.com") return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, parent: mainWindow } }; } catch { /* fall through */ }
    if (isSafeExternal(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // Leaving the dashboard page (reload, sign-out) must not leave WhatsApp floating on top of it.
  wc.on("did-start-navigation", (_e, _u, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) { browserVisible = false; layoutTabs(); } });
  
  if (DEV) wc.openDevTools({ mode: "detach" });
  return mainWindow.loadURL(startUrl || appOrigin);
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  Menu.setApplicationMenu(DEV ? Menu.getApplicationMenu() : null);
  try {
    if (!DEV) {
      const cfg = readConfig();
      // Optional "always latest" mode: when the installer was built with BLF_LIVE_URL, open the hosted website (so every
      // website deploy updates the app too). Offline or unreachable: fall back to the copy bundled in the installer.
      let live = null;
      if (typeof cfg.liveUrl === "string" && /^https:\/\//.test(cfg.liveUrl)) {
        try { const r = await fetch(cfg.liveUrl, { method: "HEAD", signal: AbortSignal.timeout(6000) }); if (r.ok) live = new URL(cfg.liveUrl); } catch { /* use the bundled copy */ }
      }
      if (live) { appOrigin = live.origin; startUrl = live.href; }
      else {
        if (!cfg.appsScriptUrl) throw new Error("app-config.json is missing. Rebuild the installer with npm run dist.");
        const webRoot = app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(__dirname, "web");
        if (!fs.existsSync(path.join(webRoot, "index.html"))) throw new Error("The built dashboard was not found. Run npm run dist first.");
        const port = await startLocalServer(webRoot, cfg.appsScriptUrl);
        appOrigin = `http://${APP_HOST}:${port}`;
      }
    }
    registerIpc();
    await createWindow();
  } catch (err) {
    dialog.showErrorBox("Business Lead Finder", String(err && err.message ? err.message : err));
    app.quit();
  }
});

app.on("window-all-closed", () => app.quit());
