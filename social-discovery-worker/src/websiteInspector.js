import { validatePublicUrl } from "./security.js";
import { extractSocialProfile } from "./socialExtractor.js";

const CONTACT_ABOUT_PATTERN = /\/(contact|contact-us|about|about-us|connect|social)(\/|$|\?)/i;

/**
 * Inspects a business's public website (homepage + up to 2 public contact/about pages)
 * to extract social media links and corroborating business metadata.
 */
export async function inspectWebsite(websiteUrl, withPageFn, timeoutMs = 20_000) {
  const validation = await validatePublicUrl(websiteUrl);
  if (!validation.ok) {
    return { inspected: false, reason: validation.reason, candidates: [], metadata: {} };
  }

  const startUrl = validation.url;
  const baseHost = validation.hostname.replace(/^www\./, "");

  return withPageFn(timeoutMs, async (page) => {
    const candidatesByKey = new Map();
    let siteTitle = "";
    let siteDescription = "";

    const collectFromCurrentPage = async (pageUrl) => {
      const data = await page.evaluate(() => {
        const title = document.title || "";
        const desc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
        const headerLinks = Array.from(document.querySelectorAll("header a[href]")).map((a) => ({
          href: a.href,
          text: (a.textContent || a.getAttribute("aria-label") || "").trim(),
          zone: "header",
        }));
        const footerLinks = Array.from(document.querySelectorAll("footer a[href]")).map((a) => ({
          href: a.href,
          text: (a.textContent || a.getAttribute("aria-label") || "").trim(),
          zone: "footer",
        }));
        const allLinks = Array.from(document.querySelectorAll("a[href]")).map((a) => ({
          href: a.href,
          text: (a.textContent || a.getAttribute("aria-label") || "").trim(),
          zone: "body",
        }));
        return { title, desc, links: [...headerLinks, ...footerLinks, ...allLinks] };
      });

      if (!siteTitle) siteTitle = data.title;
      if (!siteDescription) siteDescription = data.desc;

      const subpages = [];
      for (const link of data.links) {
        const profile = extractSocialProfile(link.href);
        if (profile) {
          const key = `${profile.platform}:${profile.profile_url.toLowerCase()}`;
          if (!candidatesByKey.has(key)) {
            candidatesByKey.set(key, {
              ...profile,
              discovery_method: "website",
              source_url: pageUrl,
              title: data.title || link.text,
              snippet: `${data.desc} (${link.zone} link)`.trim(),
            });
          }
          continue;
        }

        try {
          const parsed = new URL(link.href);
          const linkHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
          if (linkHost === baseHost && CONTACT_ABOUT_PATTERN.test(parsed.pathname)) {
            subpages.push(parsed.toString());
          }
        } catch {
          // ignore malformed href
        }
      }
      return Array.from(new Set(subpages)).slice(0, 2);
    };

    try {
      await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: Math.min(timeoutMs, 15_000) });
      const finalUrl = page.url();
      const subpages = await collectFromCurrentPage(finalUrl);

      for (const subUrl of subpages) {
        const subCheck = await validatePublicUrl(subUrl);
        if (!subCheck.ok) continue;
        try {
          await page.goto(subCheck.url, { waitUntil: "domcontentloaded", timeout: 10_000 });
          await collectFromCurrentPage(page.url());
        } catch {
          // subpage failure shouldn't discard homepage results
        }
      }

      return {
        inspected: true,
        url: finalUrl,
        candidates: Array.from(candidatesByKey.values()),
        metadata: { title: siteTitle, description: siteDescription },
      };
    } catch (err) {
      return {
        inspected: false,
        reason: err instanceof Error ? err.message : "Website inspection failed",
        candidates: Array.from(candidatesByKey.values()),
        metadata: { title: siteTitle, description: siteDescription },
      };
    }
  });
}
