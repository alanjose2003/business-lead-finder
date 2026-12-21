import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

/** Constant-time token comparison. */
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Bearer or x-worker-secret authentication middleware. */
export function requireWorkerAuth(workerApiSecret) {
  return (req, res, next) => {
    if (!workerApiSecret) {
      return res.status(503).json({
        ok: false,
        error: { code: "NOT_CONFIGURED", message: "WORKER_API_SECRET is not configured on the worker." },
      });
    }
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const headerSecret = String(req.headers["x-worker-secret"] || "").trim();
    const token = bearer || headerSecret;

    if (!token || !safeEqual(token, workerApiSecret)) {
      return res.status(401).json({
        ok: false,
        error: { code: "UNAUTHENTICATED", message: "Invalid or missing worker credentials." },
      });
    }
    next();
  };
}

/** Simple per-IP sliding minute rate limiter. */
export function createRateLimiter(maxPerMinute) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const minute = Math.floor(Date.now() / 60_000);
    const entry = buckets.get(key);
    if (!entry || entry.minute !== minute) {
      buckets.set(key, { minute, count: 1 });
      return next();
    }
    entry.count += 1;
    if (entry.count > maxPerMinute) {
      return res.status(429).json({
        ok: false,
        error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down." },
      });
    }
    if (buckets.size > 1000) {
      for (const [k, v] of buckets.entries()) {
        if (v.minute < minute) buckets.delete(k);
      }
    }
    next();
  };
}

/** Checks if an IPv4 or IPv6 address is private, loopback, link-local, or reserved. */
export function isPrivateIp(ip) {
  if (!ip) return true;
  const cleaned = ip.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (cleaned === "::1" || cleaned === "::" || cleaned === "0.0.0.0") return true;
  if (cleaned.startsWith("::ffff:")) {
    return isPrivateIp(cleaned.slice(7));
  }
  const version = net.isIP(cleaned);
  if (version === 4) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    if (cleaned.startsWith("fc") || cleaned.startsWith("fd")) return true; // ULA
    if (cleaned.startsWith("fe8") || cleaned.startsWith("fe9") || cleaned.startsWith("fea") || cleaned.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (cleaned.startsWith("ff")) return true; // multicast
    return false;
  }
  return true;
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "metadata.google.internal"]);

/**
 * Validates that a URL is a public http/https destination (SSRF protection).
 * Blocks localhost, private IPs, .local/.internal domains, and DNS resolutions to private IPs.
 */
export async function validatePublicUrl(rawUrl, { resolveDns = true } = {}) {
  const input = String(rawUrl || "").trim();
  if (!input) return { ok: false, reason: "Empty URL" };

  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return { ok: false, reason: "Invalid URL syntax" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Unsupported protocol" };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reason: "Blocked internal hostname" };
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) return { ok: false, reason: "Blocked private IP address" };
    return { ok: true, url: parsed.toString(), hostname: host };
  }

  if (resolveDns) {
    try {
      const records = await dns.lookup(host, { all: true });
      if (!records.length) return { ok: false, reason: "DNS resolution returned no records" };
      for (const rec of records) {
        if (isPrivateIp(rec.address)) {
          return { ok: false, reason: "Hostname resolves to private IP address" };
        }
      }
    } catch {
      return { ok: false, reason: "DNS resolution failed" };
    }
  }

  return { ok: true, url: parsed.toString(), hostname: host };
}
