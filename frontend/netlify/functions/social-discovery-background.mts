/**
 * Netlify BACKGROUND function (name ends in -background: answers 202 at once, runs up to 15 minutes).
 * Called by Apps Script right after new businesses are queued, and again after each discovery run
 * if tasks are still waiting. Not for browsers: it is authenticated with the shared worker secret
 * (WORKER_API_SECRET here = SOCIAL_WORKER_SECRET in Apps Script), never a Google login.
 *
 * Needs these Netlify environment variables (server-side only):
 *   WORKER_API_SECRET, BROWSERLESS_TOKEN (optional), APPS_SCRIPT_URL (or VITE_API_URL).
 */
import { runAutoDiscovery } from "../lib/social-auto.mts";

const RUN_MS = 13 * 60_000;      // stay inside Netlify's 15-minute background limit

const env = (name: string) => (Netlify.env.get(name) || "").trim();

function secretMatches(header: string | null, expected: string): boolean {
    if (!expected || expected.length < 24) return false;
    const given = (header || "").replace(/^Bearer\s+/i, "");
    // Constant-time comparison: always looks at every character of the expected secret.
    let diff = given.length === expected.length ? 0 : 1;
    for (let i = 0; i < expected.length; i++) diff |= (given.charCodeAt(i % (given.length || 1)) || 0) ^ expected.charCodeAt(i);
    return diff === 0;
}

export default async (req: Request) => {
    const secret = env("WORKER_API_SECRET");
    if (req.method !== "POST" || !secretMatches(req.headers.get("authorization"), secret)) {
        console.warn("[social-auto] rejected: " + (!secret ? "WORKER_API_SECRET is not set in Netlify" : req.method !== "POST" ? "not a POST" : "secret does not match SOCIAL_WORKER_SECRET in Apps Script"));
        return new Response("Unauthorized", { status: 401 });
    }
    const gasUrl = env("APPS_SCRIPT_URL") || env("VITE_API_URL");
    if (!gasUrl) {
        console.error("[social-auto] APPS_SCRIPT_URL is not set");
        return new Response("Not configured", { status: 500 });
    }

    const result = await runAutoDiscovery(
        { gasUrl, workerSecret: secret, browserlessToken: env("BROWSERLESS_TOKEN") },
        { stopAt: Date.now() + RUN_MS },
    ).catch((err) => {
        console.error("[social-auto] run failed: " + (err instanceof Error ? err.message : "unknown"));
        return null;
    });
    if (!result) return new Response("Failed", { status: 500 });
    console.log(`[social-auto] claimed ${result.claimed}, completed ${result.completed}, failed ${result.failed}, released ${result.released}${result.rateLimited ? ", rate-limited" : ""}`);

    // Time ran out with work left (not rate-limited): continue in a fresh invocation.
    if (result.more && !result.rateLimited) {
        await fetch(req.url, { method: "POST", headers: { Authorization: `Bearer ${secret}` } }).catch(() => undefined);
    }
    return new Response("Done", { status: 202 });
};
