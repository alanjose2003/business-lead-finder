/**
 * Lightweight serverless social media discovery for Netlify Functions.
 * Used automatically when SOCIAL_WORKER_URL is not configured so live discovery
 * works on Netlify even when no external Playwright worker is running.
 */

export type SocialPlatform = "instagram" | "facebook" | "linkedin" | "youtube" | "tiktok" | "twitter" | "pinterest";

export type BusinessInput = {
  business_id: string;
  business_name: string;
  category?: string;
  location?: string;
  city?: string;
  address?: string;
  website_url?: string;
  phone?: string;
};

export type DiscoveredProfile = {
  platform: SocialPlatform;
  profile_url: string;
  username: string;
  confidence_score: number;
  verification_status: "Verified" | "Needs Review";
  discovery_method: "website" | "search";
};

/** A profile link found by either stage, before scoring. Title/snippet/source feed the relevance score. */
export type Candidate = {
  platform: SocialPlatform; username: string; profile_url: string;
  discovery_method: "website" | "search"; title?: string; snippet?: string; source_url?: string;
};

export const SUPPORTED_PLATFORMS: SocialPlatform[] = [
  "instagram", "facebook", "linkedin", "youtube", "tiktok", "twitter", "pinterest",
];

const NON_PROFILE_SEGMENTS = new Set([
  "share", "sharer", "sharer.php", "intent", "hashtag", "explore", "watch", "search",
  "login", "signup", "register", "privacy", "terms", "help", "about", "ads", "business",
  "policies", "legal", "settings", "notifications", "messages", "home", "feed",
  "reels", "stories", "p", "reel", "tv", "events", "groups", "marketplace", "pages",
  "status", "i", "compose", "discover", "tag", "tags", "pin", "ideas", "directory", "popular",
]);

const STOPWORDS = new Set([
  "the", "and", "for", "with", "pvt", "ltd", "llp", "inc", "llc", "co", "company",
  "services", "service", "solutions", "store", "shop", "official", "india", "center", "centre",
]);

const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "metadata.google.internal"]);

/** Expands an IPv6 address (any notation, incl. a dotted IPv4 tail) into its eight 16-bit groups, or null. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted[2].split(".").map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...(halves.length === 2 ? Array<string>(fill).fill("0") : []), ...tail]
    .map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : Number.NaN));
  return groups.length === 8 && !groups.some(Number.isNaN) ? groups : null;
}

/** True for loopback, private, link-local, metadata, multicast and reserved addresses (IPv4 or IPv6). */
export function isPrivateIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) {
    const [a, b] = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (!cleaned.includes(":")) return false;
  const g = ipv6Groups(cleaned);
  if (!g) return true; // cannot be parsed: do not trust it
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d, also :: and ::1): judge the embedded IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPrivateIp(v4(g[6], g[7]));
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) also embed an IPv4 address.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPrivateIp(v4(g[6], g[7]));
  if (g[0] === 0x2002) return isPrivateIp(v4(g[1], g[2]));
  return (g[0] & 0xfe00) === 0xfc00      // fc00::/7 unique local
    || (g[0] & 0xffc0) === 0xfe80        // fe80::/10 link-local
    || (g[0] & 0xff00) === 0xff00        // multicast
    || g[0] === 0x2001 && g[1] === 0x0db8; // documentation range
}

export function validatePublicUrl(rawUrl: string): { ok: true; url: string; hostname: string } | { ok: false } {
  const input = String(rawUrl || "").trim();
  if (!input) return { ok: false };
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false };
  const host = parsed.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal")) return { ok: false };
  if ((/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) && isPrivateIp(host)) return { ok: false };
  return { ok: true, url: parsed.toString(), hostname: host };
}

export function extractSocialProfile(rawUrl: string): { platform: SocialPlatform; username: string; profile_url: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.|l\.|lm\.)+/, "");
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;
  const first = parts[0].toLowerCase();

  if (host === "instagram.com" || host === "instagr.am") {
    if (NON_PROFILE_SEGMENTS.has(first) || first.startsWith("_")) return null;
    const handle = parts[0].replace(/^@/, "");
    return /^[A-Za-z0-9._]{2,60}$/.test(handle)
      ? { platform: "instagram", username: handle, profile_url: `https://www.instagram.com/${handle}/` }
      : null;
  }
  if (host === "facebook.com" || host === "fb.com" || host === "fb.me") {
    if (first === "profile.php") {
      const id = parsed.searchParams.get("id");
      return id && /^\d+$/.test(id)
        ? { platform: "facebook", username: id, profile_url: `https://www.facebook.com/profile.php?id=${id}` }
        : null;
    }
    const slug = first === "pg" && parts[1] ? parts[1] : parts[0];
    if (NON_PROFILE_SEGMENTS.has(slug.toLowerCase())) return null;
    return /^[A-Za-z0-9._-]{2,80}$/.test(slug)
      ? { platform: "facebook", username: slug, profile_url: `https://www.facebook.com/${slug}/` }
      : null;
  }
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    if ((first === "company" || first === "in" || first === "school") && parts[1]) {
      return /^[A-Za-z0-9._%-]{2,100}$/.test(parts[1])
        ? { platform: "linkedin", username: parts[1], profile_url: `https://www.linkedin.com/${first}/${parts[1]}/` }
        : null;
    }
    return null;
  }
  if (host === "youtube.com") {
    if (parts[0].startsWith("@")) {
      const handle = parts[0].slice(1);
      return /^[A-Za-z0-9._-]{2,60}$/.test(handle)
        ? { platform: "youtube", username: `@${handle}`, profile_url: `https://www.youtube.com/@${handle}` }
        : null;
    }
    if ((first === "channel" || first === "c" || first === "user") && parts[1]) {
      return { platform: "youtube", username: parts[1], profile_url: `https://www.youtube.com/${first}/${parts[1]}` };
    }
    return null;
  }
  if (host === "tiktok.com" && parts[0].startsWith("@")) {
    const handle = parts[0].slice(1);
    return /^[A-Za-z0-9._]{2,60}$/.test(handle)
      ? { platform: "tiktok", username: `@${handle}`, profile_url: `https://www.tiktok.com/@${handle}` }
      : null;
  }
  if (host === "twitter.com" || host === "x.com") {
    if (NON_PROFILE_SEGMENTS.has(first)) return null;
    const handle = parts[0].replace(/^@/, "");
    return /^[A-Za-z0-9_]{2,50}$/.test(handle)
      ? { platform: "twitter", username: handle, profile_url: `https://x.com/${handle}` }
      : null;
  }
  if (host === "pinterest.com" || host.endsWith(".pinterest.com")) {
    if (NON_PROFILE_SEGMENTS.has(first)) return null;
    return /^[A-Za-z0-9._-]{2,60}$/.test(parts[0])
      ? { platform: "pinterest", username: parts[0], profile_url: `https://www.pinterest.com/${parts[0]}/` }
      : null;
  }
  return null;
}

const norm = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
const compact = (s: string) => norm(s).replace(/\s+/g, "");
const tokens = (s: string) => norm(s).split(" ").filter((w) => w.length >= 2 && !STOPWORDS.has(w));
export const domainOf = (u?: string) => {
  if (!u) return "";
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
};

function overlap(src: string[], text: string): number {
  if (!src.length) return 0;
  const n = norm(text);
  const c = compact(text);
  let hits = 0;
  for (const t of src) if (n.includes(t) || c.includes(t)) hits++;
  return hits / src.length;
}

export function scoreCandidate(biz: BusinessInput, cand: Candidate): DiscoveredProfile {
  const nameTok = tokens(biz.business_name);
  const locTok = tokens([biz.location, biz.city, biz.address].filter(Boolean).join(" "));
  const catTok = tokens(biz.category || "");
  const bizDom = domainOf(biz.website_url);
  const bizPhones = String(biz.phone || "").split(/[,;/|]+/).map((p) => p.replace(/\D/g, "").slice(-10)).filter((d) => d.length >= 7);

  const evidence = [cand.title || "", cand.snippet || "", cand.username, cand.profile_url].join(" ");
  const evDigits = evidence.replace(/\D/g, "");
  let score = 0;
  let signals = 0;

  if (cand.discovery_method === "website" && bizDom && domainOf(cand.source_url || biz.website_url) === bizDom) {
    score += 55;
    signals += 2;
  }
  const nameCmp = compact(biz.business_name);
  const handleCmp = compact(cand.username);
  const nameRatio = overlap(nameTok, evidence);
  if (nameCmp.length >= 4 && (handleCmp.includes(nameCmp) || compact(evidence).includes(nameCmp))) score += 40;
  else if (nameRatio >= 0.75) score += 32;
  else if (nameRatio >= 0.4) score += 18;

  const locRatio = overlap(locTok, evidence);
  if (locRatio >= 0.5) { score += 20; signals += 1; } else if (locRatio > 0) { score += 10; signals += 1; }

  const catRatio = overlap(catTok, evidence);
  if (catRatio >= 0.5) { score += 15; signals += 1; } else if (catRatio > 0) score += 8;

  if (bizDom && evidence.toLowerCase().includes(bizDom)) { score += 20; signals += 1; }
  if (bizPhones.some((d) => evDigits.includes(d))) { score += 20; signals += 1; }

  score = Math.max(0, Math.min(100, Math.round(score)));
  if (signals < 1 && score >= 85) score = 78;

  return {
    platform: cand.platform,
    profile_url: cand.profile_url,
    username: cand.username,
    confidence_score: score,
    verification_status: score >= 85 && signals >= 1 ? "Verified" : "Needs Review",
    discovery_method: cand.discovery_method,
  };
}

const MAX_REDIRECTS = 3;
const dnsCache = new Map<string, { ok: boolean; at: number }>();

/** True when every address the host resolves to is public (literal IPs are checked directly). */
export async function resolvesPublic(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return !isPrivateIp(host);
  const hit = dnsCache.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.ok;
  let ok = false;
  try {
    // Node's built-in resolver; imported lazily because the project has no Node type definitions.
    const dns = (await import("node:dns/promises" as string)) as { lookup: (h: string, o: { all: true }) => Promise<{ address: string }[]> };
    const addrs = await dns.lookup(host, { all: true });
    ok = addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    ok = false;
  }
  if (dnsCache.size > 500) dnsCache.clear();
  dnsCache.set(host, { ok, at: Date.now() });
  return ok;
}

/** A public http(s) URL whose host does not resolve to a private, loopback or metadata address. */
export async function isSafeUrl(rawUrl: string): Promise<boolean> {
  const v = validatePublicUrl(rawUrl);
  return v.ok && (await resolvesPublic(v.hostname));
}

/** Fetches a page. Every redirect hop is validated again (at most 3); unsafe targets are never requested. */
export async function fetchText(url: string, timeoutMs = 6000, deadlineAt = Infinity): Promise<{ ok: boolean; status: number; html: string; finalUrl: string }> {
  const budget = Math.min(timeoutMs, deadlineAt - Date.now());
  if (budget <= 250) return { ok: false, status: 0, html: "", finalUrl: url };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), budget);
  try {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await isSafeUrl(current))) return { ok: false, status: 0, html: "", finalUrl: current };
      const res = await fetch(current, {
        signal: ctrl.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; BusinessLeadFinder/1.0)",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        try { current = new URL(location, current).toString(); } catch { return { ok: false, status: res.status, html: "", finalUrl: current }; }
        continue;
      }
      const html = await res.text();
      return { ok: res.ok, status: res.status, html, finalUrl: current };
    }
    return { ok: false, status: 0, html: "", finalUrl: current }; // too many redirects
  } catch {
    return { ok: false, status: 0, html: "", finalUrl: url };
  } finally {
    clearTimeout(timer);
  }
}

export function extractHrefs(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const re = /href\s*=\s*["']([^"'#]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      out.push(new URL(m[1], baseUrl).toString());
    } catch {
      // ignore invalid href
    }
  }
  return out;
}

export function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function unwrapDdg(href: string): string {
  try {
    const u = new URL(href, "https://html.duckduckgo.com");
    if (u.pathname.startsWith("/l/") && u.searchParams.get("uddg")) {
      return decodeURIComponent(u.searchParams.get("uddg")!);
    }
    return u.toString();
  } catch {
    return href;
  }
}

export type CollectResult = {
  candidates: Candidate[];
  warnings: string[];
  /** Platforms Stage 1 already searched DuckDuckGo for (found or not). */
  searchedPlatforms: SocialPlatform[];
  /** Search provider answered 429/403/captcha: nobody should retry it for this business. */
  rateLimited: boolean;
};

/** Stage 1: website + contact page + DuckDuckGo HTML search. Returns raw candidates (not scored). */
export async function collectServerlessCandidates(biz: BusinessInput, deadlineAt = Infinity): Promise<CollectResult> {
  const candidates: Candidate[] = [];
  const warnings: string[] = [];
  const searchedPlatforms: SocialPlatform[] = [];
  let rateLimited = false;
  // 1. Website inspection
  if (biz.website_url) {
    const check = validatePublicUrl(biz.website_url);
    if (check.ok) {
      const page = await fetchText(check.url, 6000, deadlineAt);
      if (page.ok && page.html) {
        const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page.html);
        const title = titleMatch ? stripTags(titleMatch[1]) : "";
        const hrefs = extractHrefs(page.html, page.finalUrl);
        for (const href of hrefs) {
          const prof = extractSocialProfile(href);
          if (prof) candidates.push({ ...prof, discovery_method: "website", source_url: page.finalUrl, title });
        }
        const contactLink = hrefs.find((h) => domainOf(h) === domainOf(page.finalUrl) && /\/(contact|about)/i.test(h));
        if (contactLink && (await isSafeUrl(contactLink))) {
          const sub = await fetchText(contactLink, 4500, deadlineAt);
          if (sub.ok && sub.html) {
            for (const href of extractHrefs(sub.html, sub.finalUrl)) {
              const prof = extractSocialProfile(href);
              if (prof) candidates.push({ ...prof, discovery_method: "website", source_url: sub.finalUrl, title });
            }
          }
        }
      } else {
        warnings.push("Website unreachable during serverless inspection");
      }
    }
  }

  // 2. Public DuckDuckGo HTML search for missing platforms (top 4 core platforms in serverless mode for speed)
  const foundPlatforms = new Set(candidates.map((c) => c.platform));
  const searchPlatforms = SUPPORTED_PLATFORMS.filter((p) => !foundPlatforms.has(p)).slice(0, 4);
  const loc = biz.location || biz.city || "";
  const labelMap: Record<SocialPlatform, string> = {
    instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn",
    youtube: "YouTube", tiktok: "TikTok", twitter: "Twitter", pinterest: "Pinterest",
  };

  for (const platform of searchPlatforms) {
    if (Date.now() >= deadlineAt - 500) { warnings.push("Time budget reached before every search finished"); break; }
    searchedPlatforms.push(platform);
    const q = `"${biz.business_name}" ${loc} ${labelMap[platform]}`.trim();
    const res = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, 5000, deadlineAt);
    if (res.status === 429 || res.status === 403 || res.status === 202 || /anomaly-modal|captcha|are you a robot/i.test(res.html)) {
      warnings.push("Search provider rate-limited; stopped politely");
      rateLimited = true;
      break;
    }
    if (!res.html) continue;

    const anchorRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    let count = 0;
    while ((m = anchorRe.exec(res.html)) !== null && count < 6) {
      count++;
      const target = unwrapDdg(m[1]);
      const prof = extractSocialProfile(target);
      if (!prof || prof.platform !== platform) continue;
      candidates.push({
        ...prof,
        discovery_method: "search",
        source_url: target,
        title: stripTags(m[2]),
      });
    }
  }

  return { candidates, warnings, searchedPlatforms, rateLimited };
}

/** Stage 3: score every candidate, drop duplicates (strongest score wins) and keep the best per platform. */
export function finalizeProfiles(biz: BusinessInput, candidates: Candidate[]): DiscoveredProfile[] {
  const byKey = new Map<string, DiscoveredProfile>();
  for (const c of candidates) {
    const scored = scoreCandidate(biz, c);
    const key = `${scored.platform}:${scored.profile_url.toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev || scored.confidence_score > prev.confidence_score) byKey.set(key, scored);
  }

  const byPlatform = new Map<SocialPlatform, DiscoveredProfile[]>();
  for (const item of byKey.values()) {
    if (!byPlatform.has(item.platform)) byPlatform.set(item.platform, []);
    byPlatform.get(item.platform)!.push(item);
  }

  const finalProfiles: DiscoveredProfile[] = [];
  for (const list of byPlatform.values()) {
    list.sort((a, b) => b.confidence_score - a.confidence_score);
    if (list[0].verification_status === "Verified") finalProfiles.push(list[0]);
    else finalProfiles.push(...list.filter((x) => x.confidence_score >= 25).slice(0, 2));
  }

  return finalProfiles;
}

export async function discoverServerless(biz: BusinessInput, deadlineAt?: number): Promise<{ profiles: DiscoveredProfile[]; warnings: string[]; rateLimited: boolean }> {
  const stage = await collectServerlessCandidates(biz, deadlineAt);
  return { profiles: finalizeProfiles(biz, stage.candidates), warnings: stage.warnings, rateLimited: stage.rateLimited };
}
