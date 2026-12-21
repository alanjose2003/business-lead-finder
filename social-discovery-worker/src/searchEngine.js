import { extractSocialProfile, SUPPORTED_PLATFORMS } from "./socialExtractor.js";

const PLATFORM_LABELS = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  tiktok: "TikTok",
  twitter: "Twitter",
  pinterest: "Pinterest",
};

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Builds prioritized search queries for a business across platforms. */
export function buildPlatformQueries(business, platform) {
  const name = String(business.business_name || "").trim();
  const location = String(business.location || business.city || "").trim();
  const city = String(business.city || "").trim();
  const category = String(business.category || "").trim();
  const domain = domainOf(business.website_url);
  const label = PLATFORM_LABELS[platform] || platform;

  const queries = [];
  if (name && location) queries.push(`"${name}" ${location} ${label}`);
  if (name && city && city !== location) queries.push(`"${name}" ${city} ${label}`);
  if (name && category) queries.push(`"${name}" ${category} ${label}`);
  if (name && domain) queries.push(`"${name}" ${domain} ${label}`);
  if (!queries.length && name) queries.push(`"${name}" ${label}`);

  return Array.from(new Set(queries)).slice(0, 2);
}

/** Decodes DuckDuckGo redirect links (`//duckduckgo.com/l/?uddg=...`) if present. */
function unwrapResultHref(href) {
  if (!href) return "";
  try {
    const u = new URL(href, "https://html.duckduckgo.com");
    if (u.pathname.startsWith("/l/") && u.searchParams.get("uddg")) {
      return decodeURIComponent(u.searchParams.get("uddg"));
    }
    return u.toString();
  } catch {
    return href;
  }
}

/**
 * Searches DuckDuckGo HTML via Playwright for public social profiles.
 * Never attempts to bypass CAPTCHAs or anti-bot blocks; stops cleanly if blocked.
 */
export async function searchPlatformProfiles(business, platforms, withPageFn, timeoutMs = 45_000) {
  const targetPlatforms = (platforms?.length ? platforms : SUPPORTED_PLATFORMS)
    .filter((p) => SUPPORTED_PLATFORMS.includes(p));

  const candidates = [];
  const errors = [];
  let blocked = false;

  for (const platform of targetPlatforms) {
    if (blocked) break;
    const queries = buildPlatformQueries(business, platform);

    for (const query of queries) {
      if (blocked) break;
      try {
        const result = await withPageFn(Math.min(timeoutMs, 18_000), async (page) => {
          const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 14_000 });
          const status = response?.status() || 0;
          const html = await page.content();

          if (status === 429 || status === 403 || /anomaly-modal|captcha|are you a robot/i.test(html)) {
            return { blocked: true, items: [] };
          }

          const items = await page.evaluate(() => {
            const nodes = Array.from(document.querySelectorAll(".result, .web-result"));
            return nodes.slice(0, 8).map((el) => {
              const anchor = el.querySelector("a.result__a, a.result__url, h2 a");
              const snippetEl = el.querySelector(".result__snippet");
              return {
                href: anchor?.getAttribute("href") || "",
                title: (anchor?.textContent || "").trim(),
                snippet: (snippetEl?.textContent || "").trim(),
              };
            });
          });
          return { blocked: false, items };
        });

        if (result.blocked) {
          blocked = true;
          errors.push({ platform, message: "Search provider rate-limited or presented anti-bot challenge; stopped politely." });
          break;
        }

        let foundOnPlatform = false;
        for (const item of result.items) {
          const target = unwrapResultHref(item.href);
          const profile = extractSocialProfile(target);
          if (!profile || profile.platform !== platform) continue;
          foundOnPlatform = true;
          candidates.push({
            ...profile,
            discovery_method: "search",
            source_url: target,
            title: item.title,
            snippet: item.snippet,
          });
        }
        if (foundOnPlatform) break; // no need to run secondary query for this platform
      } catch (err) {
        errors.push({ platform, message: err instanceof Error ? err.message : "Search failed" });
      }
    }
  }

  return { candidates, errors, blocked };
}
