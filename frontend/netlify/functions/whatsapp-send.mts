/**
 * POST /api/whatsapp/send   (signed-in dashboard users only)
 * Body: { to, text }                                   free-form reply, only inside the 24-hour window
 *    or { to, template: { name, language, params[] }, consent: true }   approved template
 *
 * WhatsApp rules enforced here:
 *  - Free-form text only within 24 hours of the customer's last message.
 *  - Outside that window (or for a new chat) only an approved template, and only
 *    when the user confirms the customer agreed to receive WhatsApp messages.
 */
import type { Config } from "@netlify/functions";
import {
  addMessages, approvedTemplates, fail, getConversations, MetaError, ok, phoneDigits, rateLimit, renderTemplate,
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
    if (body.consent !== true && !existing?.consentAt) {
      return fail(400, "CONSENT_REQUIRED", "Confirm that this person agreed to receive WhatsApp messages from you.");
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
    if (payload.type === "template" && body.consent === true) c.consentAt = now;
  }, { waId: sent.waId || to });
  return ok({ message: msg, conversation: convKey });
};

export const config: Config = { path: "/api/whatsapp/send", method: "POST" };
