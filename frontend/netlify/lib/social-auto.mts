/**
 * Automatic social discovery worker logic (used by functions/social-discovery-background.mts).
 *
 * Pulls queued tasks from Apps Script (claim), discovers profiles with Browserless + the existing
 * website/search engine, and reports each result back (complete). Apps Script stays the only task
 * store (Social_Discovery_Tasks sheet), so duplicate prevention, retries and statuses live there.
 *
 * Authentication to Apps Script is server-to-server: the shared worker secret in the request body,
 * accepted only for the two worker actions. The secret and the Browserless token never leave the server.
 */
import { BrowserlessSession, discoverHybrid, redact } from "./social-browserless.mts";
import { discoverServerless, type BusinessInput, type DiscoveredProfile } from "./social-serverless.mts";

export type ClaimedTask = { task_id: string; attempt_count: number; business: BusinessInput };
export type Discovery = { profiles: DiscoveredProfile[]; warnings: string[]; rateLimited: boolean };
export type Outcome = "completed" | "release" | "rate_limited" | "error";

export type AutoDeps = {
  gasUrl: string;
  workerSecret: string;
  browserlessToken: string;
  fetchImpl?: typeof fetch;
  /** Replaceable for tests. */
  discover?: (biz: BusinessInput, deadlineAt: number, session?: BrowserlessSession) => Promise<Discovery>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
};

export type AutoOptions = {
  /** The whole invocation stops starting new batches after this time. */
  stopAt: number;
  batchSize?: number;
  concurrency?: number;
  perBusinessMs?: number;
  /** A fresh Browserless session every N businesses (a session allows 16 pages in total). */
  businessesPerSession?: number;
};

export type AutoResult = {
  claimed: number; completed: number; failed: number; released: number; rateLimited: boolean;
  /** Tasks may still be waiting when time ran out; the caller can start another run. */
  more: boolean;
};

const BUSY_RETRIES = 4;

export async function runAutoDiscovery(deps: AutoDeps, opts: AutoOptions): Promise<AutoResult> {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((m: string) => console.log("[social-auto] " + m));
  const batchSize = opts.batchSize ?? 4;
  const concurrency = opts.concurrency ?? 2;
  const perBusinessMs = opts.perBusinessMs ?? 45_000;
  const perSession = opts.businessesPerSession ?? 6;
  const secretSafe = (text: string) => redact(redact(text, deps.browserlessToken), deps.workerSecret);

  const discover = deps.discover ?? (async (biz, deadlineAt, session) => {
    if (!deps.browserlessToken) return discoverServerless(biz, deadlineAt);
    const r = await discoverHybrid(biz, { deadlineAt, session });
    return { profiles: r.profiles, warnings: r.warnings, rateLimited: r.rateLimited };
  });

  /** One call to Apps Script. A busy sheet (BUSY) is retried with backoff. */
  async function call<T>(action: string, params: Record<string, unknown>): Promise<T> {
    let lastError = "";
    for (let attempt = 0; attempt <= BUSY_RETRIES; attempt++) {
      try {
        const res = await doFetch(deps.gasUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action, workerSecret: deps.workerSecret, params }),
          redirect: "follow",
        });
        const json = await res.json().catch(() => null) as { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null;
        if (json?.ok) return json.data as T;
        const code = json?.error?.code || "BAD_RESPONSE";
        lastError = `${code}: ${json?.error?.message || "HTTP " + res.status}`;
        if (code !== "BUSY" && code !== "SERVER_ERROR" && code !== "BAD_RESPONSE") break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : "network error";
      }
      await sleep(1500 * 2 ** attempt);
    }
    throw new Error(secretSafe(`${action} failed (${lastError})`));
  }

  /** Tasks already attempted in this run: a retry waits for the next run instead of looping here. */
  const tried = new Set<string>();
  const result: AutoResult = { claimed: 0, completed: 0, failed: 0, released: 0, rateLimited: false, more: false };

  while (now() < opts.stopAt - perBusinessMs - 10_000 && !result.rateLimited) {
    const claim = await call<{ enabled: boolean; tasks: ClaimedTask[]; remaining: number }>("socialWorkerClaim", { limit: batchSize });
    if (!claim.enabled || !claim.tasks.length) { result.more = false; return result; }
    result.claimed += claim.tasks.length;
    result.more = claim.remaining > 0;
    const fresh = claim.tasks.filter((t) => !tried.has(t.task_id));

    let session: BrowserlessSession | undefined;
    const queue = fresh.slice();
    const sessions: BrowserlessSession[] = [];
    let started = 0;

    const report = async (task: ClaimedTask, outcome: Outcome, d?: Discovery, error?: string) => {
      try {
        await call("socialWorkerComplete", {
          task_id: task.task_id,
          outcome,
          business_name: task.business.business_name,
          profiles: d?.profiles ?? [],
          error_message: secretSafe((error ?? (d?.warnings ?? []).join("; ")).slice(0, 500)),
        });
      } catch (err) {
        // Leave the task Processing: Apps Script requeues it after 20 minutes.
        log(`could not report ${task.task_id}: ${err instanceof Error ? err.message : err}`);
      }
    };

    const worker = async () => {
      while (queue.length) {
        const task = queue.shift()!;
        // Another worker met a rate limit, or there is no time left: hand the task back untouched.
        if (result.rateLimited || now() > opts.stopAt - 15_000) {
          result.released++;
          await report(task, "release");
          continue;
        }
        if (deps.browserlessToken && (!session || started % perSession === 0)) {
          session = new BrowserlessSession(deps.browserlessToken);
          sessions.push(session);
        }
        started++;
        try {
          const d = await discover(task.business, Math.min(now() + perBusinessMs, opts.stopAt), session);
          if (d.rateLimited && d.profiles.length === 0) {
            result.rateLimited = true;
            result.failed++;
            await report(task, "rate_limited", d, "Search provider rate-limited discovery. " + d.warnings.join("; "));
          } else {
            result.completed++;
            await report(task, "completed", d);
          }
        } catch (err) {
          result.failed++;
          await report(task, "error", undefined, secretSafe(err instanceof Error ? err.message : "Discovery failed"));
        }
      }
    };

    try {
      // Hand back, untouched, the tasks that already failed in this run.
      for (const t of claim.tasks) if (tried.has(t.task_id)) { result.released++; await report(t, "release"); }
      claim.tasks.forEach((t) => tried.add(t.task_id));
      await Promise.all(Array.from({ length: Math.min(concurrency, fresh.length) }, worker));
    } finally {
      await Promise.all(sessions.map((s) => s.close().catch(() => undefined)));
    }
    if (!fresh.length) { result.more = false; return result; }
  }
  // Out of time with tasks possibly still waiting.
  if (!result.rateLimited) result.more = true;
  return result;
}
