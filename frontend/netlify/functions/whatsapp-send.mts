/**
 * POST /api/whatsapp/send   (signed-in dashboard users only)
 * Body: { to, text }                                   free-form reply, only inside the 24-hour window
 *    or { to, template: { name, language, params[] } }  approved template
 *    optional: lead: { id, name }                        links the chat to a lead in Google Sheets
 *
 * WhatsApp rules enforced here:
 *  - Free-form text only within 24 hours of the customer's last message.
 *  - Outside that window (or for a new chat) only an approved template, and only
 *    to a number with a recorded opt-in (POST /api/whatsapp/consent).
 *  - Nothing is sent to a number that opted out (customer sent STOP, or a user
 *    recorded it). Only if the customer writes again may you reply to that
 *    message (within 24 hours); templates stay blocked until they opt in again.
 */
import type { Config } from "@netlify/functions";
import {
  addMessages, approvedTemplates, fail, getConsents, getConversations, MetaError, ok, phoneDigits, rateLimit, renderTemplate,
  requireUser, sendMessage, upsertConversation, WINDOW_MS, missingConfig, type Message,
} from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const missing = missingConfig();
  if (missing.length) return fail(503, "NOT_CONFIGURED", "WhatsApp is not set up yet. Missing: " + missing.join(", "));
  if (!rateLimit("send:" + user.email, 20)) return fail(429, "RATE_LIMITED", "At most 20 messages a minute.");

  let body: any;
  try { body = await req.json(); } catch { return fail(400, "INVALID_INPUT", "Send JSON."); }

  const key = String(body?.to ?? "");
  const conversations = await getConversations();
  const existing = conversations[key];
  const to = existing?.waId || phoneDigits(key);
  if (!to) {
    return fail(400, "INVALID_INPUT", existing
      ? "This customer uses a WhatsApp username without a phone number; replying to them is not supported yet."
      : "Enter the number with country code, e.g. 919847012345.");
  }
  const convKey = existing ? key : to;
  const inWindow = Boolean(existing && Date.now() - existing.lastInboundAt < WINDOW_MS);
  const consent = (await getConsents())[to];
  // After an opt-out, only a reply to a newer message from the customer is allowed (they contacted you again)
  const wroteAgain = Boolean(existing && consent && existing.lastInboundAt > consent.at && inWindow);
  if (consent?.status === "opted_out" && !(wroteAgain && typeof body.text === "string")) {
    return fail(403, "OPTED_OUT", "This person opted out of WhatsApp messages" +
      (consent.by === "customer" ? " (they sent STOP)" : "") + ". Nothing can be sent until they write to you again or opt in.");
  }

  let payload: Parameters<typeof sendMessage>[1];
  let storedText: string;
  if (typeof body.text === "string") {
    const text = body.text.trim();
    if (!text) return fail(400, "INVALID_INPUT", "Type a message.");
    if (text.length > 4096) return fail(400, "INVALID_INPUT", "A message can be at most 4,096 characters.");
    if (!inWindow) {
      return fail(409, "WINDOW_CLOSED", "More than 24 hours have passed since this customer's last message. Send an approved template instead.");
    }
    payload = { type: "text", text };
    storedText = text;
  } else if (body.template && typeof body.template.name === "string") {
    if (consent?.status !== "opted_in" && !existing?.consentAt) {
      return fail(400, "CONSENT_REQUIRED", "Record this person's opt-in first: WhatsApp only allows templates to people who agreed to receive them.");
    }
    const params: string[] = Array.isArray(body.template.params) ? body.template.params.map((p: unknown) => String(p).slice(0, 1000)) : [];
    const template = (await approvedTemplates()).find(t => t.name === body.template.name && t.language === String(body.template.language || ""));
    if (!template) return fail(400, "INVALID_INPUT", "That template is not approved (or not in that language).");
    if (params.length !== template.params || params.some(p => !p.trim())) {
      return fail(400, "INVALID_INPUT", `Fill in all ${template.params} template value(s).`);
    }
    payload = { type: "template", name: template.name, language: template.language, params };
    storedText = renderTemplate(template.body, params);
  } else {
    return fail(400, "INVALID_INPUT", "Send either text or a template.");
  }

  let sent: { id: string; waId: string };
  try {
    sent = await sendMessage(to, payload);
  } catch (err) {
    if (err instanceof MetaError) {
      const code = err.code === 131047 ? "WINDOW_CLOSED" : err.code === 130429 || err.code === 131056 ? "RATE_LIMITED" : "WHATSAPP_ERROR";
      return fail(502, code, `WhatsApp: ${err.message} (${err.code})`);
    }
    return fail(502, "WHATSAPP_ERROR", "Could not reach WhatsApp. Try again.");
  }
  if (!sent.id) return fail(502, "WHATSAPP_ERROR", "WhatsApp did not return a message id.");

  const now = Date.now();
  const msg: Message = { id: sent.id, direction: "out", type: payload.type, text: storedText, timestamp: now, status: "pending", sentBy: user.email };
  await addMessages(convKey, [msg]);
  await upsertConversation(convKey, c => {
    if (!c.waId) c.waId = sent.waId || to;
    c.lastText = storedText; c.lastDirection = "out"; c.lastMessageAt = now;
    const lead = body.lead && typeof body.lead === "object" ? body.lead : null;
    if (lead && typeof lead.name === "string" && lead.name.trim()) c.leadName = lead.name.trim().slice(0, 200);
    if (lead && typeof lead.id === "string" && lead.id.trim()) c.leadId = lead.id.trim().slice(0, 200);
  }, { waId: sent.waId || to });
  return ok({ message: msg, conversation: convKey });
};

export const config: Config = { path: "/api/whatsapp/send", method: "POST" };
