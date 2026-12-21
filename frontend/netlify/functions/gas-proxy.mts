/** GET/POST /api/gas: same-origin proxy to the Google Apps Script Web App (/exec), avoiding browser CORS issues. */
import type { Config } from "@netlify/functions";

const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

function targetUrl(reqUrl: string): string {
  const base = (Netlify.env.get("APPS_SCRIPT_URL") || Netlify.env.get("VITE_API_URL") || DEFAULT_APPS_SCRIPT_URL).trim();
  const incoming = new URL(reqUrl);
  const target = new URL(base);
  if (incoming.search) target.search = incoming.search;
  return target.toString();
}

export default async (req: Request) => {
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
  try {
    upstream = await fetch(targetUrl(req.url), {
      method: req.method,
      headers,
      body,
      redirect: "follow",
    });
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: { code: "BAD_GATEWAY", message: "Could not reach the Apps Script backend." } }),
      { status: 502, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } },
    );
  }

  const responseText = await upstream.text();
  return new Response(responseText, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
};

export const config: Config = { path: "/api/gas", method: ["GET", "POST", "OPTIONS"] };
