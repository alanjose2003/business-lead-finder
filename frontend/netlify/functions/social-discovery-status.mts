/**
 * GET/POST /api/social-discovery/*:
 * Only administrators may call it: the Apps Script backend is asked whether this Google ID token may run social discovery
 * (permission MANAGE_GLOBAL_SETTINGS in the Users sheet), so roles are decided in one place.
 * If SOCIAL_WORKER_URL + WORKER_API_SECRET are configured, forwards to the external Playwright worker.
 * Otherwise, runs built-in serverless discovery directly in Netlify so live discovery works even when no external worker is running.
 */
import type { Config } from "@netlify/functions";
import { discoverServerless, type BusinessInput, type DiscoveredProfile } from "../lib/social-serverless.mts";
import { BrowserlessSession, discoverHybrid, redact } from "../lib/social-browserless.mts";
import { fail, ok } from "../lib/whatsapp.mts";

const DEFAULT_APPS_SCRIPT_URL =
    "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";

/** Lets the request through only when the Apps Script backend accepts this sign-in for an administrator-only action. */
async function requireAdmin(req: Request): Promise<Response | null> {
    const header = req.headers.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token || token.length > 4096) return fail(401, "UNAUTHENTICATED", "Please sign in.");
    const base = (Netlify.env.get("APPS_SCRIPT_URL") || Netlify.env.get("VITE_API_URL") || DEFAULT_APPS_SCRIPT_URL).trim();
    let body: { ok?: boolean; error?: { code?: string } };
    try {
        const res = await fetch(base, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "getSocialOverview", idToken: token, params: {} }),
            redirect: "follow",
        });
        body = await res.json();
    } catch {
        return fail(502, "BAD_GATEWAY", "Could not check your access. Try again.");
    }
    if (body.ok) return null;
    const code = body.error?.code ?? "FORBIDDEN";
    if (code === "UNAUTHENTICATED") return fail(401, "UNAUTHENTICATED", "Your session expired. Please sign in again.");
    return fail(403, "FORBIDDEN", "Social discovery is available to administrators only.");
}

const nowIso = () => new Date().toISOString().replace("T", " ").slice(0, 19);

function makeCompletedTask(biz: BusinessInput, warnings: string[], status: "Completed" | "Failed" = "Completed") {
    const ts = nowIso();
    return {
        task_id: `stask_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        business_id: biz.business_id,
        business_name: biz.business_name,
        task_status: status,
        attempt_count: 1,
        created_at: ts,
        started_at: ts,
        completed_at: ts,
        error_message: warnings.join("; "),
    };
}

/** Netlify stops a synchronous function after 60 s, so one shared budget keeps every run safely under it. */
function discoveryBudgetMs(): number {
    const configured = Number.parseInt(Netlify.env.get("SOCIAL_DISCOVERY_BUDGET_MS") || "", 10);
    return Math.min(52_000, Math.max(8_000, Number.isFinite(configured) ? configured : 40_000));
}

const browserlessToken = () => (Netlify.env.get("BROWSERLESS_TOKEN") || "").trim();

/** Browserless + website + search when BROWSERLESS_TOKEN is set; otherwise the original serverless discovery. */
async function discover(biz: BusinessInput, deadlineAt: number, session?: BrowserlessSession) {
    if (!browserlessToken()) return discoverServerless(biz);
    const { profiles, warnings } = await discoverHybrid(biz, { deadlineAt, session });
    return { profiles, warnings };
}

async function handleServerless(req: Request, pathSuffix: string): Promise<Response> {
    const hasBrowserless = Boolean(browserlessToken());

    if (req.method === "GET" && pathSuffix === "tasks") {
        return ok({ tasks: [], stats: { queued: 0, running: 0, total: 0 }, mode: "serverless", browserless: hasBrowserless });
    }

    // Discovery finishes inside the request in this mode, so profiles come back with the task on start/bulk.
    if (req.method === "GET" && pathSuffix.startsWith("results/")) {
        const businessId = decodeURIComponent(pathSuffix.slice("results/".length));
        return ok({ business_id: businessId, profiles: [] as DiscoveredProfile[], mode: "serverless" });
    }

    // Nothing runs in the background here, so only a task that has not run (e.g. queued from the dashboard) can be cancelled.
    if (req.method === "POST" && pathSuffix.startsWith("cancel/")) {
        const taskId = decodeURIComponent(pathSuffix.slice("cancel/".length));
        if (!taskId) return fail(400, "INVALID_INPUT", "task_id is required.");
        return ok({ task: { task_id: taskId, task_status: "Cancelled" as const, completed_at: nowIso(), error_message: "Cancelled by user" }, mode: "serverless" });
    }

    if (req.method === "POST" && (pathSuffix === "start" || pathSuffix.startsWith("retry/"))) {
        const body = await req.json().catch(() => ({})) as { business?: BusinessInput } & Partial<BusinessInput>;
        const biz = body.business || (body as BusinessInput);
        if (!biz?.business_id || !biz?.business_name) {
            return fail(400, "INVALID_INPUT", "business_id and business_name are required.");
        }
        const { profiles, warnings } = await discover(biz, Date.now() + discoveryBudgetMs());
        const task = makeCompletedTask(biz, warnings);
        return ok({ task, profiles, deduplicated: false, mode: "serverless", browserless: hasBrowserless });
    }

    if (req.method === "POST" && pathSuffix === "bulk") {
        const body = await req.json().catch(() => ({})) as { businesses?: BusinessInput[] };
        const list = (Array.isArray(body.businesses) ? body.businesses : []).slice(0, 5)
            .filter((b) => b?.business_id && b?.business_name);
        if (!list.length) {
            return fail(400, "INVALID_INPUT", "Provide at least 1 business.");
        }
        const budget = discoveryBudgetMs();
        const deadlineAt = Date.now() + budget;
        const reserve = Math.min(8_000, budget / 4);   // time a business needs to be worth starting
        // One browser connection for the whole batch, two businesses at a time.
        const session = hasBrowserless ? new BrowserlessSession(browserlessToken()) : undefined;
        const done = new Map<string, { task: ReturnType<typeof makeCompletedTask>; profiles: DiscoveredProfile[] }>();
        let next = 0;
        const worker = async () => {
            while (next < list.length) {
                const biz = list[next++];
                // Not enough time left to finish another business properly: leave it for the next batch.
                if (Date.now() > deadlineAt - reserve) continue;
                try {
                    const { profiles, warnings } = await discover(biz, deadlineAt, session);
                    done.set(biz.business_id, { task: makeCompletedTask(biz, warnings), profiles });
                } catch (err) {
                    const message = redact(err instanceof Error ? err.message : "Discovery failed", browserlessToken());
                    done.set(biz.business_id, { task: makeCompletedTask(biz, [message], "Failed"), profiles: [] });
                }
            }
        };
        try {
            await Promise.all([worker(), worker()]);
        } finally {
            await session?.close();
        }
        const accepted = list.filter((b) => done.has(b.business_id)).map((b) => done.get(b.business_id)!.task);
        const results: Record<string, DiscoveredProfile[]> = {};
        for (const [id, v] of done) results[id] = v.profiles;
        const skipped = list.filter((b) => !done.has(b.business_id)).map((b) => ({ business_id: b.business_id, reason: "Time budget reached; run it again" }));
        return ok({ accepted, skipped, results, mode: "serverless", browserless: hasBrowserless });
    }

    return fail(404, "NOT_FOUND", "Unsupported social discovery action.");
}

export default async (req: Request) => {
    if (req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }

    const denied = await requireAdmin(req);
    if (denied) return denied;

    const incoming = new URL(req.url);
    const pathSuffix = incoming.pathname.replace(/^\/api\/social-discovery\/?/, "");

    const workerUrl = (Netlify.env.get("SOCIAL_WORKER_URL") || "").trim().replace(/\/+$/, "");
    const workerSecret = (Netlify.env.get("WORKER_API_SECRET") || "").trim();

    if (!workerUrl || !workerSecret) {
        return handleServerless(req, pathSuffix);
    }

    const target = `${workerUrl}${incoming.pathname}${incoming.search}`;
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const body = hasBody ? await req.text() : undefined;

    let upstream: Response;
    try {
        upstream = await fetch(target, {
            method: req.method,
            headers: {
                Authorization: `Bearer ${workerSecret}`,
                ...(hasBody ? { "Content-Type": "application/json" } : {}),
            },
            body,
        });
    } catch {
        return fail(502, "BAD_GATEWAY", "Could not reach the social discovery worker.");
    }

    const text = await upstream.text();
    return new Response(text, {
        status: upstream.status,
        headers: {
            "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
            "Cache-Control": "no-store",
        },
    });
};

export const config: Config = { path: "/api/social-discovery/*", method: ["GET", "POST", "OPTIONS"] };
