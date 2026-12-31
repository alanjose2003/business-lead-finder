/**
 * POST /api/whatsapp/migrate (signed-in dashboard users only): one-time copy of the chats that were stored
 * in Netlify Blobs before WhatsApp moved to Apps Script. Safe to run again: Apps Script skips what it already
 * has. The sign-in is checked by Apps Script itself (the user's token is passed on). Delete this file once
 * the import has been done.
 */
import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { callAppsScript } from "../lib/apps-script.mts";

const CHUNK_CHARS = 300_000;

export default async (req: Request) => {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (!token || token.length > 4096) return json(401, { ok: false, error: { code: "UNAUTHENTICATED", message: "Please sign in." } });

  const store = getStore({ name: "whatsapp", consistency: "strong" });
  const conversations = (await store.get("conversations", { type: "json" })) || {};
  const consent = (await store.get("consent", { type: "json" })) || {};
  const { blobs } = await store.list({ prefix: "thread/" });

  const total = { conversations: 0, messages: 0, consent: 0 };
  const send = async (payload: Record<string, unknown>) => {
    const reply = await callAppsScript<typeof total>("waImport", { ...payload, company_id: req.headers.get("x-company-id") || undefined }, token);
    if (!reply.ok || !reply.data) throw new Error(reply.error?.message || "Import failed.");
    total.conversations += reply.data.conversations; total.messages += reply.data.messages; total.consent += reply.data.consent;
  };

  try {
    await send({ conversations, consent });
    let batch: Record<string, unknown[]> = {};
    let size = 0;
    for (const b of blobs) {
      const thread = await store.get(b.key, { type: "json" }) as { messages?: unknown[] } | null;
      const messages = thread?.messages || [];
      if (!messages.length) continue;
      const chars = JSON.stringify(messages).length;
      if (size && size + chars > CHUNK_CHARS) { await send({ threads: batch }); batch = {}; size = 0; }
      batch[b.key.slice("thread/".length)] = messages;
      size += chars;
    }
    await send({ threads: batch, done: true });
  } catch (err) {
    return json(502, { ok: false, error: { code: "IMPORT_FAILED", message: err instanceof Error ? err.message : "Import failed." } });
  }
  return json(200, { ok: true, data: total });
};

export const config: Config = { path: "/api/whatsapp/migrate", method: "POST" };
