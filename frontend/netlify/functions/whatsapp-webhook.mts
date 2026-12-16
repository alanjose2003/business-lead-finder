/**
 * GET  /api/whatsapp/webhook  Meta's subscription check (hub.mode, hub.verify_token, hub.challenge)
 * POST /api/whatsapp/webhook  Incoming messages and delivery / read statuses from Meta
 *
 * Every POST must carry a valid X-Hub-Signature-256 made with WHATSAPP_APP_SECRET.
 * On a storage error we answer 500 so Meta retries; stored message ids make retries harmless.
 */
import type { Config } from "@netlify/functions";
import { addMessages, applyStatus, consentKeyword, recordConsent, upsertConversation, validSignature, phoneDigits, type Message, type MessageStatus } from "../lib/whatsapp.mts";

const STATUSES = ["sent", "delivered", "read", "played", "failed"];
const MAX_BODY = 1024 * 1024;

export default async (req: Request) => {
  if (req.method === "GET") {
    const url = new URL(req.url);
    const verify = (Netlify.env.get("WHATSAPP_VERIFY_TOKEN") || "").trim();
    if (verify && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === verify) {
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256")))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload: any;
  try { payload = JSON.parse(raw); } catch { return new Response("Bad JSON", { status: 400 }); }
  if (payload?.object !== "whatsapp_business_account") return new Response("Ignored", { status: 200 });

  const ownNumberId = (Netlify.env.get("WHATSAPP_PHONE_NUMBER_ID") || "").trim();
  try {
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== "messages") continue;
        const value = change.value || {};
        if (ownNumberId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== ownNumberId) continue;
        await handleMessages(value);
        await handleStatuses(value);
      }
    }
  } catch (err) {
    console.error("webhook processing failed:", err instanceof Error ? err.message : err);
    return new Response("Retry later", { status: 500 });
  }
  return new Response("OK", { status: 200 });
};

/** Conversation key: the phone number (wa_id) when Meta gives one, else the username-based user id. */
function keyOf(waId: string, userId: string) {
  return waId ? waId : userId ? "u:" + userId : "";
}

async function handleMessages(value: any) {
  const contacts: any[] = value.contacts || [];
  for (const m of value.messages || []) {
    const waId = phoneDigits(m.from);
    const userId = String(m.from_user_id || "");
    const key = keyOf(waId, userId);
    if (!key || !m.id) continue;
    const contact = contacts.find(c => (c.wa_id && c.wa_id === m.from) || (userId && c.user_id === userId)) || contacts[0] || {};
    const msg: Message = {
      id: String(m.id),
      direction: "in",
      type: String(m.type || "unknown"),
      text: describe(m),
      timestamp: Number(m.timestamp) * 1000 || Date.now(),
    };
    const added = await addMessages(key, [msg]);
    if (!added.length) continue; // a retry of a message we already have
    // "STOP" / "START" from the customer updates their consent record
    const keyword = waId && msg.type === "text" ? consentKeyword(msg.text) : null;
    if (keyword) {
      await recordConsent(waId, {
        status: keyword, by: "customer", at: msg.timestamp, note: `Customer sent "${msg.text.trim().slice(0, 30)}"`,
        method: keyword === "opted_out" ? "Customer asked to stop (WhatsApp message)" : "Customer asked to start again (WhatsApp message)",
      });
    }
    await upsertConversation(key, c => {
      c.name = String(contact.profile?.name || c.name || "");
      if (waId) c.waId = waId;
      if (userId) c.userId = userId;
      if (msg.timestamp >= c.lastMessageAt) { c.lastText = msg.text; c.lastDirection = "in"; c.lastMessageAt = msg.timestamp; }
      c.lastInboundAt = Math.max(c.lastInboundAt, msg.timestamp);
      c.unread += 1;
    }, { waId, userId });
  }
}

async function handleStatuses(value: any) {
  for (const s of value.statuses || []) {
    if (!s.id || !STATUSES.includes(s.status)) continue;
    const key = keyOf(phoneDigits(s.recipient_id), String(s.recipient_user_id || ""));
    if (!key) continue;
    const error = s.status === "failed" && s.errors?.[0]
      ? `${s.errors[0].title || "Not delivered"} (${s.errors[0].code})` : undefined;
    await applyStatus(key, String(s.id), s.status as MessageStatus, Number(s.timestamp) * 1000 || Date.now(), error);
  }
}

/** Text for the chat bubble. Media is not downloaded: only its kind is shown. */
function describe(m: any): string {
  switch (m.type) {
    case "text": return String(m.text?.body || "");
    case "button": return String(m.button?.text || "[button]");
    case "interactive": return String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "[interactive reply]");
    case "location": return `[location] ${m.location?.name || ""} ${m.location?.latitude ?? ""},${m.location?.longitude ?? ""}`.trim();
    case "reaction": return `[reaction] ${m.reaction?.emoji || ""}`;
    case "image": case "video": case "audio": case "document": case "sticker":
      return `[${m.type}]` + (m[m.type]?.caption ? " " + m[m.type].caption : "") + " (open WhatsApp Manager to view)";
    default: return `[${m.type || "unsupported"} message]`;
  }
}

export const config: Config = { path: "/api/whatsapp/webhook", method: ["GET", "POST"] };
