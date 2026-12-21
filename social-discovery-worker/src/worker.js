import { withPage } from "./browser.js";
import { scoreProfileCandidate } from "./profileMatcher.js";
import { searchPlatformProfiles } from "./searchEngine.js";
import { SUPPORTED_PLATFORMS } from "./socialExtractor.js";
import { inspectWebsite } from "./websiteInspector.js";

/**
 * Discovers, scores, and deduplicates social media profiles for a single business.
 * Isolates per-platform / website errors so partial results are always preserved.
 */
export async function discoverBusinessSocials(business, options = {}) {
  const timeoutMs = options.timeoutMs || 60_000;
  const pageRunner = options.withPage || withPage;
  const websiteFn = options.inspectWebsite || inspectWebsite;
  const searchFn = options.searchPlatformProfiles || searchPlatformProfiles;
  const platforms = (options.platforms?.length ? options.platforms : SUPPORTED_PLATFORMS)
    .filter((p) => SUPPORTED_PLATFORMS.includes(p));

  const rawCandidates = [];
  const warnings = [];
  let websiteMetadata = {};

  // 1. Inspect website if available
  if (business.website_url) {
    const siteRes = await websiteFn(business.website_url, pageRunner, Math.min(timeoutMs, 25_000));
    websiteMetadata = siteRes.metadata || {};
    rawCandidates.push(...(siteRes.candidates || []));
    if (!siteRes.inspected && siteRes.reason) {
      warnings.push(`Website inspection: ${siteRes.reason}`);
    }
  }

  // 2. Search public search engine for platforms not already found on website (or all if requested)
  const foundOnSite = new Set(rawCandidates.map((c) => c.platform));
  const missingPlatforms = platforms.filter((p) => !foundOnSite.has(p));

  if (missingPlatforms.length) {
    const searchRes = await searchFn(business, missingPlatforms, pageRunner, Math.min(timeoutMs, 45_000));
    rawCandidates.push(...(searchRes.candidates || []));
    for (const err of searchRes.errors || []) {
      warnings.push(`${err.platform}: ${err.message}`);
    }
  }

  // 3. Score and deduplicate candidates
  const scoredMap = new Map();
  for (const cand of rawCandidates) {
    const key = `${cand.platform}:${cand.profile_url.toLowerCase()}`;
    const scored = scoreProfileCandidate(business, {
      ...cand,
      description: cand.description || websiteMetadata.description || "",
    });
    const entry = {
      platform: cand.platform,
      profile_url: cand.profile_url,
      username: cand.username,
      confidence_score: scored.confidence_score,
      confidence_level: scored.confidence_level,
      verification_status: scored.verification_status,
      discovery_method: cand.discovery_method,
      reasons: scored.reasons,
    };

    const prev = scoredMap.get(key);
    if (!prev || entry.confidence_score > prev.confidence_score) {
      scoredMap.set(key, entry);
    }
  }

  // Keep top candidates per platform (allow multiple Needs Review candidates, or single Verified)
  const byPlatform = new Map();
  for (const item of scoredMap.values()) {
    if (!byPlatform.has(item.platform)) byPlatform.set(item.platform, []);
    byPlatform.get(item.platform).push(item);
  }

  const finalProfiles = [];
  for (const list of byPlatform.values()) {
    list.sort((a, b) => b.confidence_score - a.confidence_score);
    const top = list[0];
    if (top.verification_status === "Verified") {
      finalProfiles.push(top);
    } else {
      // Keep up to 2 meaningful candidates for manual review; drop ultra-weak (<25) noise
      finalProfiles.push(...list.filter((x) => x.confidence_score >= 25).slice(0, 2));
    }
  }

  return {
    business_id: business.business_id,
    business_name: business.business_name,
    profiles: finalProfiles,
    warnings,
  };
}
