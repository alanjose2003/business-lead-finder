import "dotenv/config";

export function loadConfig(env = process.env) {
  const port = Math.max(1, Number.parseInt(env.PORT || "3001", 10) || 3001);
  const maxConcurrentJobs = Math.max(1, Math.min(5, Number.parseInt(env.MAX_CONCURRENT_JOBS || "2", 10) || 2));
  const discoveryTimeoutMs = Math.max(10_000, Number.parseInt(env.DISCOVERY_TIMEOUT_MS || "60000", 10) || 60_000);
  const rediscoveryIntervalHours = Math.max(1, Number.parseInt(env.REDISCOVERY_INTERVAL_HOURS || "168", 10) || 168);
  const rateLimitPerMin = Math.max(5, Number.parseInt(env.RATE_LIMIT_PER_MIN || "60", 10) || 60);

  return {
    port,
    workerApiSecret: String(env.WORKER_API_SECRET || "").trim(),
    googleSheetsId: String(env.GOOGLE_SHEETS_ID || "").trim(),
    googleServiceAccountJson: String(env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim(),
    allowedOrigins: String(env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    maxConcurrentJobs,
    discoveryTimeoutMs,
    rediscoveryIntervalHours,
    rateLimitPerMin,
  };
}
