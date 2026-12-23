// Builds the dashboard and copies it (plus the Apps Script URL the local server forwards to) next to the Electron app.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const frontend = path.join(__dirname, "..", "..", "frontend");
const out = path.join(__dirname, "..");

const run = spawnSync("npm run build", { cwd: frontend, shell: true, stdio: "inherit" });
if (run.status !== 0) { console.error("The dashboard build failed."); process.exit(run.status || 1); }

const read = (f) => { try { return fs.readFileSync(path.join(frontend, f), "utf8"); } catch { return ""; } };
const fromEnvFile = (/^\s*(?:APPS_SCRIPT_URL|VITE_API_URL)\s*=\s*(\S+)/m.exec(read(".env.local")) || [])[1];
const fromVite = (/DEFAULT_APPS_SCRIPT_URL\s*=\s*\n?\s*"([^"]+)"/.exec(read("vite.config.ts")) || [])[1];
const appsScriptUrl = (process.env.APPS_SCRIPT_URL || fromEnvFile || fromVite || "").replace(/^["']|["']$/g, "");
if (!/^https:\/\/script\.google\.com\//.test(appsScriptUrl)) { console.error("Could not find the Apps Script URL (set APPS_SCRIPT_URL)."); process.exit(1); }

fs.rmSync(path.join(out, "web"), { recursive: true, force: true });
fs.cpSync(path.join(frontend, "dist"), path.join(out, "web"), { recursive: true });
// BLF_LIVE_URL (optional): the hosted website the app should open when online, e.g. https://your-site.netlify.app/
const liveUrl = /^https:\/\/[^\s]+$/.test(process.env.BLF_LIVE_URL || "") ? process.env.BLF_LIVE_URL : "";
fs.writeFileSync(path.join(out, "app-config.json"), JSON.stringify({ appsScriptUrl, liveUrl }, null, 2));
console.log(liveUrl ? "The app will open " + liveUrl + " when online (bundled copy as fallback)." : "The app will use the dashboard bundled in the installer.");
console.log("Dashboard copied to desktop/web.");
