import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

type NodeReq = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: "data", cb: (chunk: Uint8Array | string) => void): void;
  on(event: "end", cb: () => void): void;
  on(event: "error", cb: (err: unknown) => void): void;
};

function readBody(req: NodeReq): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    const encoder = new TextEncoder();
    req.on("data", (chunk) => {
      chunks.push(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
    });
    req.on("end", () => {
      const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      resolve(new TextDecoder().decode(merged));
    });
    req.on("error", reject);
  });
}

function appsScriptDevProxy(appsScriptUrl: string, socialWorkerUrl: string, workerSecret: string): Plugin {
  return {
    name: "apps-script-dev-proxy",
    configureServer(server) {
      server.middlewares.use("/api/social-discovery", async (rawReq, res) => {
        const req = rawReq as unknown as NodeReq;
        const method = req.method || "GET";
        if (method === "OPTIONS") {
          res.statusCode = 204;
          res.setHeader("Cache-Control", "no-store");
          res.end();
          return;
        }
        const target = `${socialWorkerUrl.replace(/\/+$/, "")}/api/social-discovery${req.url || ""}`;
        const body = method !== "GET" && method !== "HEAD" ? await readBody(req) : undefined;
        try {
          const upstream = await fetch(target, {
            method,
            headers: {
              ...(workerSecret ? { Authorization: `Bearer ${workerSecret}` } : {}),
              ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body,
          });
          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(text);
        } catch {
          res.statusCode = 502;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ ok: false, error: { code: "BAD_GATEWAY", message: "Local social discovery worker is not reachable." } }));
        }
      });

      server.middlewares.use("/api/gas", async (rawReq, res) => {
        const req = rawReq as unknown as NodeReq;
        const method = req.method || "GET";
        if (method === "OPTIONS") {
          res.statusCode = 204;
          res.setHeader("Cache-Control", "no-store");
          res.end();
          return;
        }

        const incomingUrl = new URL(req.url || "/", "http://localhost");
        const target = new URL(appsScriptUrl);
        if (incomingUrl.search) target.search = incomingUrl.search;

        const headers = new Headers();
        const contentType = req.headers["content-type"];
        if (typeof contentType === "string") headers.set("Content-Type", contentType);
        const accept = req.headers.accept;
        if (typeof accept === "string") headers.set("Accept", accept);

        const body = method !== "GET" && method !== "HEAD" ? await readBody(req) : undefined;

        try {
          const upstream = await fetch(target.toString(), {
            method,
            headers,
            body,
            redirect: "follow",
          });
          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(text);
        } catch {
          res.statusCode = 502;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ ok: false, error: { code: "BAD_GATEWAY", message: "Could not reach the Apps Script backend." } }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const appsScriptUrl = (env.APPS_SCRIPT_URL || env.VITE_API_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const socialWorkerUrl = (env.SOCIAL_WORKER_URL || "http://127.0.0.1:3001").trim();
  const workerSecret = (env.WORKER_API_SECRET || "").trim();
  return {
    plugins: [react(), tailwindcss(), appsScriptDevProxy(appsScriptUrl, socialWorkerUrl, workerSecret)],
    server: { port: 5173, strictPort: true },
  };
});
