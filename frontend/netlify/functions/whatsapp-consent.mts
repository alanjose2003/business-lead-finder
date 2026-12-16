/**
 * WhatsApp opt-in / opt-out records (signed-in dashboard users only).
 *
 * GET  /api/whatsapp/consent?waIds=919847012345,447700900123   records for these numbers (max 200)
 * POST /api/whatsapp/consent
 *      { waId, status: "opted_in" | "opted_out", method, note, confirm: true }
 *
 * An opt-in must say how the person agreed (one of CONSENT_METHODS; "Other"
 * needs a note) and the user must confirm it. Customers can also opt out or
 * back in themselves by sending STOP / START (handled by the webhook).
 */
import type { Config } from "@netlify/functions";
import { CONSENT_METHODS, fail, getConsents, ok, phoneDigits, rateLimit, recordConsent, requireUser } from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  if (req.method === "GET") {
    const ids = (new URL(req.url).searchParams.get("waIds") || "").split(",").map(phoneDigits).filter(Boolean).slice(0, 200);
    const all = await getConsents();
    const found: Record<string, unknown> = {};
    for (const id of ids) if (all[id]) found[id] = all[id];
    return ok({ records: found, methods: CONSENT_METHODS });
  }

  if (!rateLimit("consent:" + user.email, 30)) return fail(429, "RATE_LIMITED", "Too many changes. Wait a minute.");
  let body: any;
  try { body = await req.json(); } catch { return fail(400, "INVALID_INPUT", "Send JSON."); }

  const waId = phoneDigits(body?.waId);
  if (!waId) return fail(400, "INVALID_INPUT", "Enter the number with country code, e.g. 919847012345.");
  const status = body.status;
  if (status !== "opted_in" && status !== "opted_out") return fail(400, "INVALID_INPUT", "status must be opted_in or opted_out.");
  const note = String(body.note ?? "").trim().slice(0, 500);
  let method = String(body.method ?? "").trim();

  if (status === "opted_in") {
    if (!CONSENT_METHODS.includes(method)) return fail(400, "INVALID_INPUT", "Choose how this person agreed.");
    if (method === "Other" && !note) return fail(400, "INVALID_INPUT", "Describe how this person agreed.");
    if (body.confirm !== true) return fail(400, "INVALID_INPUT", "Confirm that this person really agreed to receive WhatsApp messages.");
  } else {
    method = method || "Recorded by a dashboard user";
  }

  const record = await recordConsent(waId, { status, method: method.slice(0, 200), note, by: user.email, at: Date.now() });
  return ok(record);
};

export const config: Config = { path: "/api/whatsapp/consent", method: ["GET", "POST"] };
