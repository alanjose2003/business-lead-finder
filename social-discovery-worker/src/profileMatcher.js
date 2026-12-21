const STOPWORDS = new Set([
  "the", "and", "for", "with", "pvt", "ltd", "llp", "inc", "llc", "co", "company",
  "services", "service", "solutions", "store", "shop", "official", "india", "center", "centre",
]);

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value) {
  return normalizeText(value)
    .split(" ")
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function compact(value) {
  return normalizeText(value).replace(/\s+/g, "");
}

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return "";
  }
}

function phoneDigitsList(phone) {
  return String(phone || "")
    .split(/[,;/|]+/)
    .map((p) => p.replace(/\D/g, ""))
    .filter((d) => d.length >= 7)
    .map((d) => d.slice(-10));
}

function tokenOverlapRatio(sourceTokens, targetText) {
  if (!sourceTokens.length) return 0;
  const norm = normalizeText(targetText);
  const comp = compact(targetText);
  let matched = 0;
  for (const tok of sourceTokens) {
    if (norm.includes(tok) || comp.includes(tok)) matched += 1;
  }
  return matched / sourceTokens.length;
}

/**
 * Scores a candidate social media profile against a business record.
 *
 * Returns:
 *   {
 *     confidence_score: number (0..100),
 *     confidence_level: "High" | "Medium" | "Low",
 *     verification_status: "Verified" | "Needs Review",
 *     reasons: string[]
 *   }
 */
export function scoreProfileCandidate(business, candidate) {
  const nameTokens = tokenize(business.business_name);
  const compactBizName = compact(business.business_name);
  const locationTokens = tokenize([business.location, business.city, business.address].filter(Boolean).join(" "));
  const categoryTokens = tokenize(business.category);
  const bizDomain = domainOf(business.website_url);
  const bizPhones = phoneDigitsList(business.phone);

  const evidenceText = [
    candidate.title || "",
    candidate.snippet || "",
    candidate.description || "",
    candidate.username || "",
    candidate.profile_url || "",
  ].join(" ");
  const handleCompact = compact(candidate.username);
  const evidenceCompact = compact(evidenceText);
  const evidenceDigits = evidenceText.replace(/\D/g, "");

  let score = 0;
  let corroboratingSignals = 0;
  const reasons = [];

  // 1. Direct extraction from the business's verified website
  if (candidate.discovery_method === "website" && bizDomain) {
    const sourceDomain = domainOf(candidate.source_url || business.website_url);
    if (sourceDomain && sourceDomain === bizDomain) {
      score += 55;
      corroboratingSignals += 2;
      reasons.push("linked directly from verified business website");
    } else {
      score += 35;
      corroboratingSignals += 1;
      reasons.push("found on inspected website");
    }
  }

  // 2. Business name similarity (max 40 pts)
  const nameOverlap = tokenOverlapRatio(nameTokens, [candidate.title, candidate.snippet, candidate.username].join(" "));
  const exactCompactMatch = compactBizName.length >= 4 && (
    handleCompact === compactBizName ||
    handleCompact.includes(compactBizName) ||
    evidenceCompact.includes(compactBizName)
  );
  if (exactCompactMatch) {
    score += 40;
    reasons.push("strong business name match");
  } else if (nameOverlap >= 0.75) {
    score += 32;
    reasons.push("high business name token overlap");
  } else if (nameOverlap >= 0.4) {
    score += 18;
    reasons.push("partial business name match");
  }

  // 3. Location similarity (max 20 pts)
  const locOverlap = tokenOverlapRatio(locationTokens, [candidate.title, candidate.snippet, candidate.description].join(" "));
  if (locOverlap >= 0.5) {
    score += 20;
    corroboratingSignals += 1;
    reasons.push("location match");
  } else if (locOverlap > 0) {
    score += 10;
    corroboratingSignals += 1;
    reasons.push("partial location match");
  }

  // 4. Category similarity (max 15 pts)
  const catOverlap = tokenOverlapRatio(categoryTokens, [candidate.title, candidate.snippet, candidate.description].join(" "));
  if (catOverlap >= 0.5) {
    score += 15;
    corroboratingSignals += 1;
    reasons.push("category match");
  } else if (catOverlap > 0) {
    score += 8;
    reasons.push("partial category match");
  }

  // 5. Website domain mentioned in profile/snippet (max 20 pts)
  if (bizDomain && evidenceText.toLowerCase().includes(bizDomain)) {
    score += 20;
    corroboratingSignals += 1;
    reasons.push("website domain match in profile");
  }

  // 6. Phone match in profile/snippet (max 20 pts)
  if (bizPhones.some((d) => evidenceDigits.includes(d))) {
    score += 20;
    corroboratingSignals += 1;
    reasons.push("phone number match");
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Never mark Verified solely because URL/handle contains business name without corroboration
  const hasCorroboration = corroboratingSignals >= 1;
  if (!hasCorroboration && score >= 85) {
    score = 78;
    reasons.push("capped below Verified: lacks corroborating location/domain/contact evidence");
  }

  let confidence_level = "Low";
  if (score >= 85) confidence_level = "High";
  else if (score >= 60) confidence_level = "Medium";

  const verification_status = score >= 85 && hasCorroboration ? "Verified" : "Needs Review";

  return {
    confidence_score: score,
    confidence_level,
    verification_status,
    reasons,
  };
}
