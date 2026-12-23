/** Calls the Apps Script backend from a Netlify function (server to server). Same URL rule as gas-proxy. */
const DEFAULT_APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

export type GasReply<T = unknown> = { ok: boolean; data?: T; error?: { code: string; message: string } };

export async function callAppsScript<T = unknown>(action: string, params: Record<string, unknown>, idToken?: string): Promise<GasReply<T>> {
  const url = (Netlify.env.get("APPS_SCRIPT_URL") || Netlify.env.get("VITE_API_URL") || DEFAULT_APPS_SCRIPT_URL).trim();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, params, ...(idToken ? { idToken } : {}) }),
    redirect: "follow",
  });
  try { return await res.json() as GasReply<T>; } catch { return { ok: false, error: { code: "BAD_RESPONSE", message: "Apps Script sent an unexpected response." } }; }
}
