/**
 * Vercel version of netlify/functions/gas-proxy.mts (keep the two alike).
 * GET/POST /api/gas: same-origin proxy to the Google Apps Script Web App (/exec), avoiding browser CORS issues.
 */
/** Vercel's environment variables (this project compiles without Node's type package). */
declare const process: { env: Record<string, string | undefined> };

const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

function targetUrl(reqUrl: string): string {
  const base = (process.env.APPS_SCRIPT_URL || process.env.VITE_API_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const incoming = new URL(reqUrl);
  const target = new URL(base);
  if (incoming.search) target.search = incoming.search;
  return target.toString();
}

const NOT_CONNECTED = ["UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ETIMEDOUT", "ENETUNREACH"];
const neverSent = (err: unknown) => NOT_CONNECTED.includes((err as { cause?: { code?: string } }).cause?.code ?? "");
async function retry<T>(job: () => Promise<T>, again: (err: unknown) => boolean): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await job(); } catch (err) {
      if (n >= 3 || !again(err)) throw err;
      await new Promise((done) => setTimeout(done, 300 * n));
    }
  }
}

async function handle(req: Request): Promise<Response> {
  if (!["GET", "POST", "OPTIONS"].includes(req.method)) return new Response("Method not allowed", { status: 405 });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }

  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  const accept = req.headers.get("accept");
  if (accept) headers.set("Accept", accept);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let upstream: Response;
  let responseText: string;
  try {
    // Apps Script runs the request, then redirects to its answer. Fetching the answer again is harmless, so a dropped
    // connection there is retried. The request itself is only repeated when it never reached Google.
    const target = targetUrl(req.url);
    upstream = await retry(() => fetch(target, { method: req.method, headers, body, redirect: "manual" }), neverSent);
    for (let hops = 0; hops < 5 && upstream.status >= 300 && upstream.status < 400 && upstream.headers.get("location"); hops++) {
      const next = new URL(upstream.headers.get("location")!, upstream.url || target).toString();
      upstream = await retry(() => fetch(next, { redirect: "manual" }), () => true);
    }
    responseText = await upstream.text();
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: { code: "BAD_GATEWAY", message: "Could not reach the Apps Script backend." } }),
      { status: 502, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  return new Response(responseText, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

export default { fetch: handle };
