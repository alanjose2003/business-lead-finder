export const SUPPORTED_PLATFORMS = [
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
  "tiktok",
  "twitter",
  "pinterest",
];

const NON_PROFILE_SEGMENTS = new Set([
  "share", "sharer", "sharer.php", "intent", "hashtag", "explore", "watch", "search",
  "login", "signup", "register", "privacy", "terms", "help", "about", "ads", "business",
  "policies", "legal", "settings", "notifications", "messages", "home", "feed",
  "reels", "stories", "p", "reel", "tv", "events", "groups", "marketplace", "pages",
  "status", "i", "compose", "discover", "tag", "tags", "pin", "ideas", "directory",
]);

function cleanHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^(www\.|m\.|mobile\.|l\.|lm\.)+/, "");
}

/**
 * Classifies, normalizes, and validates a candidate social media URL.
 * Returns null if the URL is not a valid public profile URL for a supported platform.
 */
export function extractSocialProfile(rawUrl) {
  if (!rawUrl) return null;
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = cleanHost(parsed.hostname);
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;

  const first = parts[0].toLowerCase();

  if (host === "instagram.com" || host === "instagr.am") {
    if (NON_PROFILE_SEGMENTS.has(first) || first.startsWith("_")) return null;
    const handle = parts[0].replace(/^@/, "");
    if (!/^[A-Za-z0-9._]{2,60}$/.test(handle)) return null;
    return {
      platform: "instagram",
      username: handle,
      profile_url: `https://www.instagram.com/${handle}/`,
    };
  }

  if (host === "facebook.com" || host === "fb.com" || host === "fb.me") {
    if (first === "profile.php") {
      const id = parsed.searchParams.get("id");
      if (!id || !/^\d+$/.test(id)) return null;
      return {
        platform: "facebook",
        username: id,
        profile_url: `https://www.facebook.com/profile.php?id=${id}`,
      };
    }
    if (first === "pg" && parts[1]) {
      const slug = parts[1];
      if (NON_PROFILE_SEGMENTS.has(slug.toLowerCase())) return null;
      return {
        platform: "facebook",
        username: slug,
        profile_url: `https://www.facebook.com/${slug}/`,
      };
    }
    if (NON_PROFILE_SEGMENTS.has(first)) return null;
    const slug = parts[0];
    if (!/^[A-Za-z0-9._-]{2,80}$/.test(slug)) return null;
    return {
      platform: "facebook",
      username: slug,
      profile_url: `https://www.facebook.com/${slug}/`,
    };
  }

  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    if ((first === "company" || first === "in" || first === "school") && parts[1]) {
      const slug = parts[1];
      if (!/^[A-Za-z0-9._%-]{2,100}$/.test(slug)) return null;
      return {
        platform: "linkedin",
        username: slug,
        profile_url: `https://www.linkedin.com/${first}/${slug}/`,
      };
    }
    return null;
  }

  if (host === "youtube.com" || host === "youtu.be") {
    if (host === "youtu.be") return null; // video shortlink, not a channel
    if (parts[0].startsWith("@")) {
      const handle = parts[0].slice(1);
      if (!/^[A-Za-z0-9._-]{2,60}$/.test(handle)) return null;
      return {
        platform: "youtube",
        username: `@${handle}`,
        profile_url: `https://www.youtube.com/@${handle}`,
      };
    }
    if ((first === "channel" || first === "c" || first === "user") && parts[1]) {
      return {
        platform: "youtube",
        username: parts[1],
        profile_url: `https://www.youtube.com/${first}/${parts[1]}`,
      };
    }
    return null;
  }

  if (host === "tiktok.com") {
    if (!parts[0].startsWith("@")) return null;
    const handle = parts[0].slice(1);
    if (!/^[A-Za-z0-9._]{2,60}$/.test(handle)) return null;
    return {
      platform: "tiktok",
      username: `@${handle}`,
      profile_url: `https://www.tiktok.com/@${handle}`,
    };
  }

  if (host === "twitter.com" || host === "x.com") {
    if (NON_PROFILE_SEGMENTS.has(first)) return null;
    const handle = parts[0].replace(/^@/, "");
    if (!/^[A-Za-z0-9_]{2,50}$/.test(handle)) return null;
    return {
      platform: "twitter",
      username: handle,
      profile_url: `https://x.com/${handle}`,
    };
  }

  if (host === "pinterest.com" || host.endsWith(".pinterest.com")) {
    if (NON_PROFILE_SEGMENTS.has(first)) return null;
    const handle = parts[0];
    if (!/^[A-Za-z0-9._-]{2,60}$/.test(handle)) return null;
    return {
      platform: "pinterest",
      username: handle,
      profile_url: `https://www.pinterest.com/${handle}/`,
    };
  }

  return null;
}

/** Extracts and deduplicates supported social profiles from an array of raw URLs. */
export function extractUniqueProfiles(urls) {
  const seen = new Map();
  for (const raw of urls || []) {
    const profile = extractSocialProfile(raw);
    if (!profile) continue;
    const key = `${profile.platform}:${profile.profile_url.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, profile);
  }
  return Array.from(seen.values());
}
