/**
 * Shared code for the WhatsApp Netlify Functions.
 *
 * Secrets come only from Netlify environment variables and never reach the browser:
 *   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_BUSINESS_ACCOUNT_ID,
 *   WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_API_VERSION (optional),
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAILS (same values as the Apps Script backend).
 *
 * Storage (Netlify Blobs, store "whatsapp", strong consistency):
 *   "conversations"        one object: { [conversationKey]: ConversationSummary }
 *   "thread/<key>"         one conversation: { messages: Message[], pendingStatuses }
 *   "consent"              one object: { [waId]: ConsentRecord } (opt-in / opt-out history)
 * Every update is a conditional write (ETag), retried on conflict, so a webhook
 * and a reply arriving at the same moment never overwrite each other.
 * Messages are unique by WhatsApp message id, so webhook retries add nothing twice.
 */
import { getStore } from "@netlify/blobs";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type MessageStatus = "pending" | "sent" | "delivered" | "read" | "played" | "failed";

export type Message = {
  id: string;                 // WhatsApp message id (wamid...)
  direction: "in" | "out";
  type: string;               // text, template, image, ...
  text: string;
  timestamp: number;          // ms
  status?: MessageStatus;     // outgoing only
  error?: string;             // outgoing, when failed
  sentBy?: string;            // dashboard user email, outgoing only
};

export type Conversation = {
  key: string;                // wa_id (phone digits) or "u:<user_id>"
  waId: string;               // phone digits, '' when the user only has a username id
  userId: string;             // WhatsApp business-scoped user id, when given
  name: string;
  lastText: string;
  lastDirection: "in" | "out";
  lastMessageAt: number;
  lastInboundAt: number;      // starts the 24-hour customer service window
  unread: number;
  consentAt?: number;         // (older versions) when a user confirmed opt-in
  leadName?: string;          // business name, when the chat was started from a lead
  leadId?: string;            // business_id in Google Sheets
};

export type ConsentStatus = "opted_in" | "opted_out";

export type ConsentEvent = {
  status: ConsentStatus;
  method: string;             // how it was given, e.g. "Website form", "Customer sent STOP"
  note: string;
  by: string;                 // dashboard user email, or "customer" for STOP / START messages
  at: number;
};

export type ConsentRecord = ConsentEvent & { waId: string; history: ConsentEvent[] };

/** Ways a person can opt in; "Other" needs a note. */
export const CONSENT_METHODS = [
  "Customer messaged us on WhatsApp and asked to be contacted",
  "Website or online form with WhatsApp opt-in",
  "In person or phone call (customer agreed verbally)",
  "Written or signed form",
  "Other",
];

/** Single-word messages that opt a customer out of / back in to messages. */
export const OPT_OUT_WORDS = ["stop", "unsubscribe", "stop all", "opt out", "optout", "cancel"];
export const OPT_IN_WORDS = ["start", "subscribe", "opt in", "optin", "unstop"];

type Thread = { messages: Message[]; pendingStatuses: Record<string, { status: MessageStatus; error?: string; ts: number }>; lastReadSent?: string };

const MAX_MESSAGES_PER_THREAD = 2000;
const STATUS_RANK: Record<MessageStatus, number> = { pending: 0, sent: 1, delivered: 2, read: 3, played: 3, failed: 4 };
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

const env = (name: string) => (Netlify.env.get(name) || "").trim();

export function missingConfig(): string[] {
  return ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID",
    "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "GOOGLE_CLIENT_ID", "ALLOWED_EMAILS"]
    .filter(name => !env(name));
}

function graphUrl(path: string) {
  const version = env("WHATSAPP_API_VERSION") || "v27.0";
  return `https://graph.facebook.com/${encodeURIComponent(version)}/${path}`;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

export const ok = (data: unknown) => json(200, { ok: true, data });
export const fail = (status: number, code: string, message: string) => json(status, { ok: false, error: { code, message } });

/* ------------------------------------------------------------------ */
/* Dashboard sign-in: the same Google ID token as the Apps Script API  */
/* ------------------------------------------------------------------ */

const verifiedTokens = new Map<string, { email: string; exp: number }>();

/** Returns the signed-in, allowlisted email, or a Response to send back. */
export async function requireUser(req: Request): Promise<{ email: string } | Response> {
  const missing = ["GOOGLE_CLIENT_ID", "ALLOWED_EMAILS"].filter(n => !env(n));
  if (missing.length) return fail(503, "NOT_CONFIGURED", "Sign-in is not configured on the server: " + missing.join(", "));

  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token.length > 4096) return fail(401, "UNAUTHENTICATED", "Please sign in.");

  const now = Date.now() / 1000;
  let entry = verifiedTokens.get(token);
  if (!entry || entry.exp < now) {
    // Google checks the signature; we check audience, issuer, expiry and email
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token));
    if (!res.ok) return fail(401, "UNAUTHENTICATED", "Your session expired. Please sign in again.");
    const info = await res.json() as Record<string, string>;
    const exp = Number(info.exp);
    const validIssuer = info.iss === "accounts.google.com" || info.iss === "https://accounts.google.com";
    if (info.aud !== env("GOOGLE_CLIENT_ID") || !validIssuer || !(exp > now) || String(info.email_verified) !== "true") {
      return fail(401, "UNAUTHENTICATED", "Please sign in again.");
    }
    entry = { email: String(info.email).toLowerCase(), exp };
    if (verifiedTokens.size > 500) verifiedTokens.clear();
    verifiedTokens.set(token, entry);
  }
  const allowed = env("ALLOWED_EMAILS").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(entry.email)) return fail(403, "FORBIDDEN", "This Google account is not allowed to use this dashboard.");

  if (!rateLimit(entry.email, 120)) return fail(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again.");
  return { email: entry.email };
}

/* ------------------------------------------------------------------ */
/* Rate limiting (per function instance, per minute)                   */
/* ------------------------------------------------------------------ */

const buckets = new Map<string, { minute: number; count: number }>();

export function rateLimit(key: string, perMinute: number): boolean {
  const minute = Math.floor(Date.now() / 60000);
  const b = buckets.get(key);
  if (!b || b.minute !== minute) { buckets.set(key, { minute, count: 1 }); return true; }
  b.count++;
  return b.count <= perMinute;
}

/* ------------------------------------------------------------------ */
/* Webhook signature (X-Hub-Signature-256 = sha256=HMAC(app secret, raw body)) */
/* ------------------------------------------------------------------ */

export async function validSignature(rawBody: string, header: string | null): Promise<boolean> {
  const secret = env("WHATSAPP_APP_SECRET");
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = Array.from(mac, b => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0; // constant-time compare
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

const store = () => getStore({ name: "whatsapp", consistency: "strong" });

/** Read-modify-write with an ETag check; retried when someone else wrote first. */
async function update<T>(key: string, empty: () => T, change: (value: T) => T | null): Promise<T> {
  const s = store();
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await s.getWithMetadata(key, { type: "json" });
    const value: T = current ? current.data as T : empty();
    const next = change(structuredClone(value));
    if (next === null) return value;
    const result = current && current.etag
      ? await s.setJSON(key, next, { onlyIfMatch: current.etag })
      : await s.setJSON(key, next, { onlyIfNew: true });
    if (result.modified) return next;
    await new Promise(r => setTimeout(r, 50 + Math.random() * 150 * (attempt + 1)));
  }
  throw new Error("Storage is busy, try again.");
}

export const threadKey = (key: string) => "thread/" + key.replace(/[^A-Za-z0-9:._-]/g, "_");

export async function getConversations(): Promise<Record<string, Conversation>> {
  return (await store().get("conversations", { type: "json" })) || {};
}

export async function getThread(key: string): Promise<Thread> {
  return (await store().get(threadKey(key), { type: "json" })) || { messages: [], pendingStatuses: {} };
}

/** Adds messages (ignoring ids already stored) and returns true if anything was new. */
export async function addMessages(key: string, incoming: Message[]): Promise<Message[]> {
  let added: Message[] = [];
  await update<Thread>(threadKey(key), () => ({ messages: [], pendingStatuses: {} }), thread => {
    const known = new Set(thread.messages.map(m => m.id));
    added = incoming.filter(m => m.id && !known.has(m.id));
    if (!added.length) return null;
    for (const m of added) {
      const pending = thread.pendingStatuses[m.id];
      if (pending && m.direction === "out") { m.status = pending.status; if (pending.error) m.error = pending.error; delete thread.pendingStatuses[m.id]; }
      thread.messages.push(m);
    }
    thread.messages.sort((a, b) => a.timestamp - b.timestamp);
    if (thread.messages.length > MAX_MESSAGES_PER_THREAD) thread.messages = thread.messages.slice(-MAX_MESSAGES_PER_THREAD);
    return thread;
  });
  return added;
}

/** Applies a delivery status; never moves a message back (statuses can arrive out of order). */
export async function applyStatus(key: string, messageId: string, status: MessageStatus, ts: number, error?: string) {
  await update<Thread>(threadKey(key), () => ({ messages: [], pendingStatuses: {} }), thread => {
    const m = thread.messages.find(x => x.id === messageId);
    if (m) {
      if (STATUS_RANK[status] <= STATUS_RANK[m.status || "pending"]) return null;
      m.status = status;
      if (error) m.error = error;
      return thread;
    }
    // The status arrived before the message was stored: keep it for later
    const p = thread.pendingStatuses[messageId];
    if (p && STATUS_RANK[status] <= STATUS_RANK[p.status]) return null;
    thread.pendingStatuses[messageId] = { status, error, ts };
    const ids = Object.keys(thread.pendingStatuses);
    if (ids.length > 200) delete thread.pendingStatuses[ids[0]];
    return thread;
  });
}

export async function upsertConversation(key: string, change: (c: Conversation) => void, base: Partial<Conversation>) {
  await update<Record<string, Conversation>>("conversations", () => ({}), all => {
    const c: Conversation = all[key] || {
      key, waId: "", userId: "", name: "", lastText: "", lastDirection: "in", lastMessageAt: 0, lastInboundAt: 0, unread: 0,
      ...base,
    };
    change(c);
    all[key] = c;
    return all;
  });
}

/* ------------------------------------------------------------------ */
/* Consent (opt-in / opt-out)                                          */
/* ------------------------------------------------------------------ */

export async function getConsents(): Promise<Record<string, ConsentRecord>> {
  return (await store().get("consent", { type: "json" })) || {};
}

/** Records an opt-in or opt-out for a phone number (digits with country code). Keeps the full history. */
export async function recordConsent(waId: string, event: ConsentEvent): Promise<ConsentRecord> {
  let saved: ConsentRecord | undefined;
  await update<Record<string, ConsentRecord>>("consent", () => ({}), all => {
    const previous = all[waId];
    const history = [...(previous?.history || []), event].slice(-50);
    saved = { waId, ...event, history };
    all[waId] = saved;
    return all;
  });
  return saved!;
}

/** "STOP" → opted_out, "START" → opted_in, anything else → null. */
export function consentKeyword(text: string): ConsentStatus | null {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (OPT_OUT_WORDS.includes(t)) return "opted_out";
  if (OPT_IN_WORDS.includes(t)) return "opted_in";
  return null;
}

export async function markThreadReadSent(key: string, messageId: string) {
  await update<Thread>(threadKey(key), () => ({ messages: [], pendingStatuses: {} }), t => {
    if (t.lastReadSent === messageId) return null;
    t.lastReadSent = messageId;
    return t;
  });
}

/* ------------------------------------------------------------------ */
/* WhatsApp Cloud API                                                  */
/* ------------------------------------------------------------------ */

export class MetaError extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

async function graph(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
  const res = await fetch(graphUrl(path), {
    method,
    headers: { Authorization: "Bearer " + env("WHATSAPP_ACCESS_TOKEN"), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    // Meta's message only: never includes our token
    throw new MetaError(Number(e.code) || res.status, String(e.error_data?.details || e.message || "WhatsApp API error " + res.status));
  }
  return data;
}

/** Sends a text or template message. Returns the WhatsApp message id and the recipient's wa_id. */
export async function sendMessage(to: string, payload: { type: "text"; text: string } | { type: "template"; name: string; language: string; params: string[] }) {
  const body: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", to };
  if (payload.type === "text") {
    body.type = "text";
    body.text = { preview_url: false, body: payload.text };
  } else {
    body.type = "template";
    body.template = {
      name: payload.name,
      language: { code: payload.language },
      ...(payload.params.length ? { components: [{ type: "body", parameters: payload.params.map(text => ({ type: "text", text })) }] } : {}),
    };
  }
  const data = await graph("POST", encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID")) + "/messages", body);
  return { id: String(data.messages?.[0]?.id || ""), waId: String(data.contacts?.[0]?.wa_id || "") };
}

export async function markAsRead(messageId: string) {
  await graph("POST", encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID")) + "/messages", {
    messaging_product: "whatsapp", status: "read", message_id: messageId,
  });
}

export type Template = { name: string; language: string; category: string; body: string; params: number };

let templateCache: { at: number; list: Template[] } | null = null;

/** Approved templates of the WhatsApp Business Account (cached 5 minutes per instance). */
export async function approvedTemplates(): Promise<Template[]> {
  if (templateCache && Date.now() - templateCache.at < 300_000) return templateCache.list;
  const data = await graph("GET", encodeURIComponent(env("WHATSAPP_BUSINESS_ACCOUNT_ID")) +
    "/message_templates?fields=name,status,language,category,components&limit=100");
  const list: Template[] = (data.data || [])
    .filter((t: any) => t.status === "APPROVED")
    .map((t: any) => {
      const body = String((t.components || []).find((c: any) => c.type === "BODY")?.text || "");
      const params = new Set(body.match(/\{\{\s*\d+\s*\}\}/g) || []).size;
      return { name: String(t.name), language: String(t.language), category: String(t.category || ""), body, params };
    });
  templateCache = { at: Date.now(), list };
  return list;
}

/** "Hello {{1}}" + ["Asha"] → "Hello Asha" (for the stored copy of a sent template). */
export function renderTemplate(body: string, params: string[]) {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[Number(n) - 1] ?? "");
}

/** "+91 98470 12345" → "919847012345", or '' if it is not 8–15 digits. */
export function phoneDigits(value: unknown): string {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}
