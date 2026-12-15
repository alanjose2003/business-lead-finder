/** GET /api/whatsapp/conversations: all conversations, newest first (signed-in users only). */
import type { Config } from "@netlify/functions";
import { getConversations, ok, requireUser, WINDOW_MS } from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const now = Date.now();
  const list = Object.values(await getConversations())
    .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
    .map(c => ({ ...c, windowOpen: now - c.lastInboundAt < WINDOW_MS, windowEndsAt: c.lastInboundAt ? c.lastInboundAt + WINDOW_MS : 0 }));
  return ok(list);
};

export const config: Config = { path: "/api/whatsapp/conversations", method: "GET" };
