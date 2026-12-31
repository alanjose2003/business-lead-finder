import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

const neverSent = (err: unknown) => ["UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ETIMEDOUT", "ENETUNREACH"].includes((err as { cause?: { code?: string } }).cause?.code ?? "");
async function retry<T>(job: () => Promise<T>, again: (err: unknown) => boolean): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await job(); } catch (err) {
      if (n >= 3 || !again(err)) throw err;
      await new Promise(done => setTimeout(done, 400 * n));
    }
  }
}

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

function appsScriptDevProxy(appsScriptUrl: string): Plugin {
  return {
    name: "apps-script-dev-proxy",
    configureServer(server) {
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
          // Apps Script runs the request, then redirects to its answer. Fetching the answer again is harmless, so a dropped
          // connection there is retried. The request itself is only repeated when it never reached Google.
          let upstream = await retry(() => fetch(target.toString(), { method, headers, body, redirect: "manual" }), neverSent);
          for (let hops = 0; hops < 5 && upstream.status >= 300 && upstream.status < 400 && upstream.headers.get("location"); hops++) {
            const next = new URL(upstream.headers.get("location")!, upstream.url || target).toString();
            upstream = await retry(() => fetch(next, { redirect: "manual" }), () => true);
          }
          const text = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(text);
        } catch (err) {
          // Only the network reason is printed, never the request (it carries the sign-in token).
          const e = err as Error & { cause?: { code?: string; message?: string } };
          console.error(`[api/gas] ${new Date().toLocaleTimeString()} ${e.cause?.code || e.name}: ${e.cause?.message || e.message}`);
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
  return {
    plugins: [react(), tailwindcss(), appsScriptDevProxy(appsScriptUrl)],
    server: { port: 5173, strictPort: true },
  };
});
