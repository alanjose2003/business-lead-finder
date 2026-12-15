/** GET /api/whatsapp/status: whether WhatsApp is set up (names of missing settings only, never values). */
import type { Config } from "@netlify/functions";
import { missingConfig, ok, requireUser } from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const missing = missingConfig();
  return ok({ configured: missing.length === 0, missing, webhookPath: "/api/whatsapp/webhook" });
};

export const config: Config = { path: "/api/whatsapp/status", method: "GET" };
