/**
 * GET /api/whatsapp/messages?conversation=<key>[&markRead=1][&limit=200]
 * Messages of one conversation, oldest first. With markRead=1 the unread
 * count is reset and the customer sees blue ticks on their last message.
 */
import type { Config } from "@netlify/functions";
import { fail, getConversations, getThread, markAsRead, markThreadReadSent, ok, requireUser, upsertConversation, WINDOW_MS, missingConfig } from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const key = url.searchParams.get("conversation") || "";
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 200, 1), 2000);
  const conversation = (await getConversations())[key];
  if (!conversation) return fail(404, "NOT_FOUND", "Conversation not found.");

  const thread = await getThread(key);
  if (url.searchParams.get("markRead") === "1") {
    if (conversation.unread > 0) await upsertConversation(key, c => { c.unread = 0; }, {});
    const lastIn = [...thread.messages].reverse().find(m => m.direction === "in");
    if (lastIn && thread.lastReadSent !== lastIn.id && !missingConfig().length) {
      try {
        await markAsRead(lastIn.id);
        await markThreadReadSent(key, lastIn.id);
      } catch (err) {
        console.warn("mark as read failed:", err instanceof Error ? err.message : err); // not important enough to fail the request
      }
    }
  }
  const now = Date.now();
  return ok({
    conversation: { ...conversation, unread: url.searchParams.get("markRead") === "1" ? 0 : conversation.unread,
      windowOpen: now - conversation.lastInboundAt < WINDOW_MS, windowEndsAt: conversation.lastInboundAt ? conversation.lastInboundAt + WINDOW_MS : 0 },
    messages: thread.messages.slice(-limit),
  });
};

export const config: Config = { path: "/api/whatsapp/messages", method: "GET" };
