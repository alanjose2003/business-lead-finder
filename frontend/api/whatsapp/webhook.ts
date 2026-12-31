/**
 * Vercel version of netlify/functions/whatsapp-webhook.mts (keep the two alike).
 * Relay for Meta's WhatsApp webhook. It keeps no keys and stores nothing: everything is done by Apps Script
 * (apps-script/WhatsApp.js). It exists because Apps Script cannot read Meta's X-Hub-Signature-256 header and
 * answers POST requests with a redirect that Meta does not follow.
 *
 * GET  /api/whatsapp/webhook  Meta's subscription check: passed on, Apps Script checks the verify token.
 * POST /api/whatsapp/webhook  The raw body and the signature header are passed on; Apps Script accepts the
 *                             message only if the signature matches (HMAC-SHA256 with the app secret).
 * A storage problem answers 500 so Meta retries; stored message ids make retries harmless.
 */
/** Vercel's environment variables (this project compiles without Node's type package). */
declare const process: { env: Record<string, string | undefined> };
const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

type GasReply<T = unknown> = { ok: boolean; data?: T; error?: { code: string; message: string } };

async function callAppsScript<T = unknown>(action: string, params: Record<string, unknown>, idToken?: string): Promise<GasReply<T>> {
  const url = (process.env.APPS_SCRIPT_URL || process.env.VITE_API_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, params, ...(idToken ? { idToken } : {}) }),
    redirect: "follow",
  });
  try { return await res.json() as GasReply<T>; } catch { return { ok: false, error: { code: "BAD_RESPONSE", message: "Apps Script sent an unexpected response." } }; }
}

const MAX_BODY = 1024 * 1024;

async function handle(req: Request): Promise<Response> {
  if (!["GET", "POST"].includes(req.method)) return new Response("Method not allowed", { status: 405 });
  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const reply = await callAppsScript<string>("waWebhookVerify", {
      mode: q.get("hub.mode") || "", token: q.get("hub.verify_token") || "", challenge: q.get("hub.challenge") || "",
    }).catch(() => null);
    if (reply?.ok) return new Response(String(reply.data ?? ""), { status: 200, headers: { "Content-Type": "text/plain" } });
    return new Response("Forbidden", { status: 403 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  const signature = req.headers.get("x-hub-signature-256") || "";
  if (!signature) return new Response("Invalid signature", { status: 401 });

  let reply;
  try {
    reply = await callAppsScript("waWebhook", { body: raw, signature });
  } catch {
    return new Response("Retry later", { status: 500 });
  }
  if (reply.ok) return new Response("OK", { status: 200 });
  if (reply.error?.code === "BAD_SIGNATURE") return new Response("Invalid signature", { status: 401 });
  if (reply.error?.code === "INVALID_INPUT") return new Response("Bad request", { status: 400 });
  console.error("webhook not stored:", reply.error?.code || "unknown");
  return new Response("Retry later", { status: 500 });
}

export default { fetch: handle };
