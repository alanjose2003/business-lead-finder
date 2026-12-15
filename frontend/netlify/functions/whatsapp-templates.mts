/** GET /api/whatsapp/templates: approved message templates (signed-in users only). */
import type { Config } from "@netlify/functions";
import { approvedTemplates, fail, MetaError, missingConfig, ok, requireUser } from "../lib/whatsapp.mts";

export default async (req: Request) => {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const missing = missingConfig();
  if (missing.length) return fail(503, "NOT_CONFIGURED", "WhatsApp is not set up yet. Missing: " + missing.join(", "));
  try {
    return ok(await approvedTemplates());
  } catch (err) {
    return fail(502, "WHATSAPP_ERROR", err instanceof MetaError ? `WhatsApp: ${err.message} (${err.code})` : "Could not load templates.");
  }
};

export const config: Config = { path: "/api/whatsapp/templates", method: "GET" };
