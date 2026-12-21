import cors from "cors";
import express from "express";
import { closeBrowser } from "./browser.js";
import { loadConfig } from "./config.js";
import { createDiscoveryQueue } from "./queue.js";
import { createRateLimiter, requireWorkerAuth } from "./security.js";
import { createSheetsService } from "./sheetsService.js";
import { discoverBusinessSocials } from "./worker.js";

export function createApp(overrides = {}) {
  const config = overrides.config || loadConfig();
  const sheets = overrides.sheets || createSheetsService(config);
  const processor = overrides.processor || ((business, opts) =>
    discoverBusinessSocials(business, { ...opts, timeoutMs: config.discoveryTimeoutMs }));

  const queue = createDiscoveryQueue({
    maxConcurrent: config.maxConcurrentJobs,
    processor,
    onTaskUpdate: (task) => sheets.upsertTask(task),
    onResults: (businessId, businessName, profiles) => sheets.upsertProfiles(businessId, businessName, profiles),
  });

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "512kb" }));
  app.use(cors({
    origin(origin, cb) {
      if (!origin || !config.allowedOrigins.length || config.allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(new Error("Origin not allowed"));
    },
  }));
  app.use(createRateLimiter(config.rateLimitPerMin));

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      data: {
        service: "social-discovery-worker",
        sheets_configured: sheets.isConfigured(),
        queue: queue.stats(),
      },
    });
  });

  const auth = requireWorkerAuth(config.workerApiSecret);

  async function resolveBusiness(input) {
    if (input?.business_name && input?.business_id) return input;
    const bid = String(input?.business_id || "").trim();
    if (!bid) return null;
    if (sheets.isConfigured()) {
      const fromSheet = await sheets.getBusinessById(bid);
      if (fromSheet) return { ...fromSheet, ...input };
    }
    return input.business_name ? input : null;
  }

  app.post("/api/social-discovery/start", auth, async (req, res) => {
    const business = await resolveBusiness(req.body?.business || req.body);
    if (!business?.business_id || !business?.business_name) {
      return res.status(400).json({
        ok: false,
        error: { code: "INVALID_INPUT", message: "business_id and business_name are required." },
      });
    }
    const { task, deduplicated } = queue.enqueue(business, {
      force: Boolean(req.body?.force),
      platforms: Array.isArray(req.body?.platforms) ? req.body.platforms : null,
    });
    return res.status(202).json({ ok: true, data: { task, deduplicated } });
  });

  app.post("/api/social-discovery/bulk", auth, async (req, res) => {
    const rawList = Array.isArray(req.body?.businesses) ? req.body.businesses : [];
    if (!rawList.length || rawList.length > 100) {
      return res.status(400).json({
        ok: false,
        error: { code: "INVALID_INPUT", message: "Provide between 1 and 100 businesses." },
      });
    }
    const resolved = [];
    for (const item of rawList) {
      const biz = await resolveBusiness(item);
      if (biz?.business_id && biz?.business_name) resolved.push(biz);
    }
    if (!resolved.length) {
      return res.status(400).json({
        ok: false,
        error: { code: "INVALID_INPUT", message: "No valid business records provided." },
      });
    }
    const result = queue.enqueueBulk(resolved, {
      force: Boolean(req.body?.force),
      platforms: Array.isArray(req.body?.platforms) ? req.body.platforms : null,
    });
    return res.status(202).json({ ok: true, data: result });
  });

  app.get("/api/social-discovery/status/:taskId", auth, (req, res) => {
    const task = queue.getStatus(req.params.taskId);
    if (!task) {
      return res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Task not found." } });
    }
    return res.json({ ok: true, data: { task } });
  });

  app.get("/api/social-discovery/tasks", auth, (_req, res) => {
    return res.json({ ok: true, data: { tasks: queue.listTasks(), stats: queue.stats() } });
  });

  app.get("/api/social-discovery/results/:businessId", auth, async (req, res) => {
    const bid = req.params.businessId;
    const cached = queue.getResults(bid);
    if (cached) return res.json({ ok: true, data: { business_id: bid, profiles: cached } });
    if (sheets.isConfigured()) {
      const fromSheet = await sheets.getProfilesByBusinessId(bid);
      return res.json({ ok: true, data: { business_id: bid, profiles: fromSheet } });
    }
    return res.json({ ok: true, data: { business_id: bid, profiles: [] } });
  });

  app.post("/api/social-discovery/retry/:businessId", auth, async (req, res) => {
    const bid = req.params.businessId;
    const business = await resolveBusiness({ ...(req.body?.business || req.body), business_id: bid });
    if (!business?.business_name) {
      return res.status(404).json({
        ok: false,
        error: { code: "NOT_FOUND", message: "Business record not found for retry." },
      });
    }
    const { task, deduplicated } = queue.enqueue(business, { force: true });
    return res.status(202).json({ ok: true, data: { task, deduplicated } });
  });

  app.post("/api/social-discovery/cancel/:taskId", auth, (req, res) => {
    const task = queue.cancel(req.params.taskId);
    if (!task) {
      return res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: "Task not found." } });
    }
    return res.json({ ok: true, data: { task } });
  });

  return { app, queue, config };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isMain) {
  const { app, config } = createApp();
  const server = app.listen(config.port, () => {
    console.log(`Social discovery worker listening on port ${config.port}`);
  });

  const shutdown = async () => {
    server.close();
    await closeBrowser();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
