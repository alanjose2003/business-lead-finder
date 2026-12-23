// Starts the Vite dev server (unless it is already running on 5173) and then Electron pointed at it.
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");

const frontend = path.join(__dirname, "..", "..", "frontend");
const URL_ = "http://localhost:5173/";

const up = () => new Promise((resolve) => {
  const req = http.get(URL_, (res) => { res.resume(); resolve(true); });
  req.on("error", () => resolve(false));
  req.setTimeout(1500, () => { req.destroy(); resolve(false); });
});

(async () => {
  let vite = null;
  if (!(await up())) {
    console.log("Starting the Vite dev server...");
    vite = spawn("npm run dev", { cwd: frontend, shell: true, stdio: "inherit" });
    for (let i = 0; i < 90 && !(await up()); i++) await new Promise((r) => setTimeout(r, 1000));
    if (!(await up())) { console.error("The dev server did not start."); if (vite) vite.kill(); process.exit(1); }
  } else console.log("Using the Vite dev server that is already running.");
  const electron = require("electron");
  const child = spawn(electron, ["."], { cwd: path.join(__dirname, ".."), stdio: "inherit", env: { ...process.env, BLF_DEV: "1" } });
  child.on("exit", (code) => { if (vite) spawn("taskkill", ["/pid", String(vite.pid), "/T", "/F"], { stdio: "ignore" }); process.exit(code || 0); });
})();
