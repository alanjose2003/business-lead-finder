/**
 * Stage 2 of social discovery: Playwright through Browserless.
 *
 *  - renders the business website (home + one contact/about page) so links added by JavaScript are found;
 *  - searches DuckDuckGo's HTML results for platforms nobody has searched or verified yet;
 *  - merges with Stage 1 (social-serverless.mts) using the SAME extraction, scoring and de-duplication.
 *
 * Only public pages are opened. No logins, no captcha solving, no stealth: when a site or the search
 * provider blocks or rate-limits us we stop. BROWSERLESS_TOKEN is read server-side only and is removed
 * from every message that could leave this module.
 */
import type { Browser, BrowserContext, Page } from "playwright-core";   // types only: the library itself is loaded lazily (see connect)
import {
  SUPPORTED_PLATFORMS, collectServerlessCandidates, domainOf, extractSocialProfile, fetchText,
  finalizeProfiles, isSafeUrl, stripTags, unwrapDdg, validatePublicUrl,
  type BusinessInput, type Candidate, type DiscoveredProfile, type SocialPlatform,
} from "./social-serverless.mts";

export type { BusinessInput, DiscoveredProfile } from "./social-serverless.mts";

const ENDPOINT = "wss://production-sfo.browserless.io";
const CONNECT_TIMEOUT_MS = 15_000;
const MAX_CONCURRENT_PAGES = 2;   // browser pages open at the same time (one Browserless session)
const MAX_PAGES_PER_RUN = 16;     // pages opened in one function invocation
const MAX_LINKS_PER_PAGE = 400;
const MAX_SEARCH_RESULTS = 6;
const LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn",
  youtube: "YouTube", tiktok: "TikTok", twitter: "Twitter", pinterest: "Pinterest",
};

/** Removes the Browserless token (raw, URL-encoded or as ?token=…) from text. */
export function redact(text: string, token = ""): string {
  let out = String(text || "");
  if (token) {
    for (const t of new Set([token, encodeURIComponent(token)])) out = out.split(t).join("[redacted]");
  }
  return out.replace(/\u001b\[[0-9;]*m/g, "")   // terminal colour codes in Playwright errors
    .replace(/([?&]token=)[^&\s"')]+/gi, "$1[redacted]").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Limits how many things run at once; a finished task hands its slot straight to the next waiter. */
class Gate {
  private active = 0;
  private waiters: Array<() => void> = [];
  private readonly max: number;
  constructor(max: number) { this.max = max; }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiters.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      if (next) next(); else this.active--;
    }
  }
}

/**
 * One Browserless connection for a whole invocation (one business or a bulk batch).
 * Connects lazily; if the connection fails, every later call returns null so discovery
 * carries on with Stage 1 results only.
 */
export class BrowserlessSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private connecting: Promise<boolean> | null = null;
  private failed = "";
  private pagesOpened = 0;
  private readonly gate = new Gate(MAX_CONCURRENT_PAGES);
  private readonly token: string;

  constructor(token: string) { this.token = token; }

  get available(): boolean { return Boolean(this.token) && !this.failed; }
  get failure(): string { return this.failed; }

  private async connect(): Promise<boolean> {
    if (this.browser && this.context) return true;
    if (this.failed || !this.token) return false;
    this.connecting ??= (async () => {
      try {
        // Loaded on first use so that a bundling/packaging problem with playwright-core can only disable
        // this optional stage: the rest of social discovery keeps working.
        let chromium: typeof import("playwright-core").chromium;
        try {
          ({ chromium } = await import("playwright-core"));
        } catch (err) {
          throw new Error("playwright-core could not be loaded: " + (err instanceof Error ? err.message : String(err)));
        }
        this.browser = await chromium.connectOverCDP(`${ENDPOINT}?token=${encodeURIComponent(this.token)}`, { timeout: CONNECT_TIMEOUT_MS });
        this.context = await this.browser.newContext({ acceptDownloads: false, serviceWorkers: "block" })
          .catch(() => this.browser!.contexts()[0]);
        if (!this.context) throw new Error("Browserless gave no browser context.");
        await this.context.route("**/*", async (route) => {
          const req = route.request();
          const url = req.url();
          if (/^(data|blob|about):/i.test(url)) return route.continue();
          // Only public http(s). Pages and frames also get a DNS check; sub-resources the literal-host check.
          const nav = req.resourceType() === "document";
          const ok = validatePublicUrl(url).ok && (!nav || (await isSafeUrl(url)));
          if (!ok || ["image", "media", "font"].includes(req.resourceType())) return route.abort();
          return route.continue();
        });
        return true;
      } catch (err) {
        this.failed = "Browserless unavailable: " + redact(err instanceof Error ? err.message : String(err), this.token);
        await this.close();
        return false;
      }
    })();
    return this.connecting;
  }

  /** Runs fn on a fresh page. Returns null (with a warning) when the browser is unavailable, the budget is spent or fn throws. */
  async withPage<T>(deadlineAt: number, warn: (message: string) => void, fn: (page: Page, remainingMs: () => number) => Promise<T>): Promise<T | null> {
    if (Date.now() >= deadlineAt - 1500) return null;
    return this.gate.run(async () => {
      if (!(await this.connect())) { if (this.failed) warn(this.failed); return null; }
      if (this.pagesOpened >= MAX_PAGES_PER_RUN) { warn("Browser page limit reached for this run"); return null; }
      this.pagesOpened++;
      let page: Page | null = null;
      try {
        page = await this.context!.newPage();
        page.setDefaultTimeout(10_000);
        return await fn(page, () => deadlineAt - Date.now());
      } catch (err) {
        warn("Browser step failed: " + redact(err instanceof Error ? err.message : String(err), this.token));
        return null;
      } finally {
        await page?.close().catch(() => undefined);
      }
    });
  }

  async close(): Promise<void> {
    const { context, browser } = this;
    this.context = null; this.browser = null;
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

/* ------------------------------ robots.txt ------------------------------ */

/** Minimal robots.txt check for our visit (the "*" group): the longest matching Allow/Disallow rule wins. */
export function robotsAllow(robotsTxt: string, path: string): boolean {
  const rules: Array<{ allow: boolean; prefix: string }> = [];
  let inGroup = false, lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(raw.replace(/#.*$/, "").trim());
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === "user-agent") {
      inGroup = lastWasAgent ? inGroup || value === "*" : value === "*"; // consecutive agent lines share one group
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (inGroup && (key === "allow" || key === "disallow") && value) {
      rules.push({ allow: key === "allow", prefix: value.replace(/\*.*$/, "").replace(/\$$/, "") });
    }
  }
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    if (r.prefix && path.startsWith(r.prefix) && (!best || r.prefix.length >= best.len)) best = { allow: r.allow, len: r.prefix.length };
  }
  return best ? best.allow : true;
}

async function allowedByRobots(url: string, deadlineAt: number): Promise<boolean> {
  try {
    const u = new URL(url);
    const res = await fetchText(`${u.origin}/robots.txt`, 3000, deadlineAt);
    return res.ok ? robotsAllow(res.html, u.pathname || "/") : true; // no robots.txt = allowed
  } catch {
    return true;
  }
}

/* ------------------------ Stage 2a: render the website ------------------------ */

type Rendered = { hrefs: string[]; title: string; finalUrl: string };

async function renderPage(page: Page, url: string, remainingMs: () => number): Promise<Rendered | { blocked: string }> {
  const timeout = Math.max(2000, Math.min(12_000, remainingMs() - 1000));
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
  // Re-check every hop of the redirect chain and the final page.
  const chain: string[] = [page.url()];
  for (let req = response?.request() ?? null; req; req = req.redirectedFrom()) chain.push(req.url());
  for (const hop of chain) if (!(await isSafeUrl(hop))) return { blocked: "Redirect to a non-public address was refused" };
  const status = response?.status() ?? 0;
  if (status === 403 || status === 429) return { blocked: `Website blocked automated access (HTTP ${status}); stopped` };
  await page.waitForLoadState("networkidle", { timeout: Math.min(3000, Math.max(500, remainingMs() - 1000)) }).catch(() => undefined);
  const hrefs = await page.$$eval("a[href]", (els) => els.map((e) => (e as HTMLAnchorElement).href));
  const ld = await page.$$eval('script[type="application/ld+json"]', (els) => els.map((e) => e.textContent || ""));
  const sameAs = ld.join(" ").match(/https?:\/\/[^\s"'\\<>]+/g) ?? [];
  const title = await page.title().catch(() => "");
  return { hrefs: [...hrefs, ...sameAs].slice(0, MAX_LINKS_PER_PAGE), title: stripTags(title), finalUrl: page.url() };
}

async function renderWebsite(session: BrowserlessSession, biz: BusinessInput, deadlineAt: number, warn: (m: string) => void): Promise<Candidate[]> {
  if (!biz.website_url) return [];
  const check = validatePublicUrl(biz.website_url);
  if (!check.ok || !(await isSafeUrl(check.url))) return [];
  if (!(await allowedByRobots(check.url, deadlineAt))) { warn("Website robots.txt disallows automated visits; skipped browser rendering"); return []; }

  const out: Candidate[] = [];
  const collect = (r: Rendered) => {
    for (const href of r.hrefs) {
      const prof = extractSocialProfile(href);
      if (prof) out.push({ ...prof, discovery_method: "website", source_url: r.finalUrl, title: r.title });
    }
  };
  const first = await session.withPage(deadlineAt, warn, (page, left) => renderPage(page, check.url, left));
  if (!first) return out;
  if ("blocked" in first) { warn(first.blocked); return out; }
  collect(first);

  const contact = first.hrefs.find((h) => /^https?:/i.test(h) && domainOf(h) === domainOf(first.finalUrl) && /\/(contact|about)/i.test(h));
  if (contact && (await isSafeUrl(contact)) && (await allowedByRobots(contact, deadlineAt))) {
    const second = await session.withPage(deadlineAt, warn, (page, left) => renderPage(page, contact, left));
    if (second && !("blocked" in second)) collect(second);
    else if (second) warn(second.blocked);
  }
  return out;
}

/* ------------------- Stage 2b: DuckDuckGo for missing platforms ------------------- */

async function searchPlatforms(
  session: BrowserlessSession, biz: BusinessInput, platforms: SocialPlatform[], deadlineAt: number, warn: (m: string) => void,
): Promise<{ candidates: Candidate[]; rateLimited: boolean }> {
  const candidates: Candidate[] = [];
  let rateLimited = false;
  const loc = biz.location || biz.city || "";
  for (const platform of platforms) {
    if (rateLimited || Date.now() >= deadlineAt - 2500) break;
    const q = `"${biz.business_name}" ${loc} ${LABEL[platform]}`.trim();
    const rows = await session.withPage(deadlineAt, warn, async (page, left) => {
      const response = await page.goto("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q), {
        waitUntil: "domcontentloaded", timeout: Math.max(2000, Math.min(10_000, left() - 1000)),
      });
      const status = response?.status() ?? 0;
      const html = status === 200 ? await page.content() : "";
      if (status === 202 || status === 403 || status === 429 || /anomaly-modal|captcha|are you a robot/i.test(html)) return "limited" as const;
      return page.$$eval(".result", (nodes, max) => nodes.slice(0, max).map((n) => ({
        href: n.querySelector("a.result__a")?.getAttribute("href") || "",
        title: n.querySelector("a.result__a")?.textContent || "",
        snippet: n.querySelector(".result__snippet")?.textContent || "",
      })), MAX_SEARCH_RESULTS);
    });
    if (rows === "limited") { warn("Search provider rate-limited the browser; stopped politely"); rateLimited = true; break; }
    for (const row of rows ?? []) {
      const target = unwrapDdg(row.href);
      const prof = extractSocialProfile(target);
      if (!prof || prof.platform !== platform) continue;
      candidates.push({ ...prof, discovery_method: "search", source_url: target, title: stripTags(row.title), snippet: stripTags(row.snippet) });
    }
  }
  return { candidates, rateLimited };
}

/* ------------------------------ the combined flow ------------------------------ */

export type HybridOptions = {
  /** Epoch ms after which no new network step is started (keep it under the Netlify 60 s limit). */
  deadlineAt: number;
  /** Share one Browserless connection across businesses; the caller closes it. */
  session?: BrowserlessSession;
};

export type HybridResult = {
  profiles: DiscoveredProfile[];
  warnings: string[];
  /** used = browser stage ran; unavailable = could not connect; skipped = no token or no time. */
  browserless: "used" | "unavailable" | "skipped";
  /** A search provider asked us to slow down (HTTP 202/403/429 or a challenge page). */
  rateLimited: boolean;
};

/**
 * Stage 1 (existing website + DuckDuckGo discovery) and the Browserless website render run together;
 * then missing platforms are searched in the browser; everything is merged by the existing scoring.
 * A failure in either stage still returns what the other found.
 */
export async function discoverHybrid(biz: BusinessInput, opts: HybridOptions): Promise<HybridResult> {
  const token = (Netlify.env.get("BROWSERLESS_TOKEN") || "").trim();
  const own = !opts.session;
  const session = opts.session ?? new BrowserlessSession(token);
  const warnings: string[] = [];
  const warn = (m: string) => { if (m && !warnings.includes(m)) warnings.push(m); };
  const { deadlineAt } = opts;

  try {
    const [stage1, site] = await Promise.all([
      collectServerlessCandidates(biz, deadlineAt).catch((err) => {
        warn("Website/search discovery failed: " + redact(err instanceof Error ? err.message : String(err), token));
        return { candidates: [] as Candidate[], warnings: [] as string[], searchedPlatforms: [] as SocialPlatform[], rateLimited: false };
      }),
      session.available ? renderWebsite(session, biz, deadlineAt, warn).catch(() => [] as Candidate[]) : Promise.resolve([] as Candidate[]),
    ]);
    stage1.warnings.forEach(warn);
    if (session.failure) warn(session.failure);

    let candidates = [...stage1.candidates, ...site];
    let rateLimited = stage1.rateLimited;
    let browserUsed = site.length > 0 || (session.available && Boolean(biz.website_url));

    // Search only platforms nobody searched and that have no reliable (Verified) profile yet.
    const verified = new Set(finalizeProfiles(biz, candidates).filter((p) => p.verification_status === "Verified").map((p) => p.platform));
    const missing = SUPPORTED_PLATFORMS.filter((p) => !stage1.searchedPlatforms.includes(p) && !verified.has(p));
    if (stage1.rateLimited && missing.length) {
      warn("Browser search skipped because the search provider is rate-limiting this run");
    } else if (missing.length && session.available && Date.now() < deadlineAt - 4000) {
      const found = await searchPlatforms(session, biz, missing, deadlineAt, warn);
      candidates = candidates.concat(found.candidates);
      rateLimited = rateLimited || found.rateLimited;
      browserUsed = true;
    }

    const state: HybridResult["browserless"] = session.failure ? "unavailable" : browserUsed ? "used" : "skipped";
    return { profiles: finalizeProfiles(biz, candidates), warnings, browserless: state, rateLimited };
  } finally {
    if (own) await session.close();
  }
}
