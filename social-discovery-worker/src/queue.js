import crypto from "node:crypto";

function nowIso() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

/**
 * Bounded-concurrency in-memory discovery queue with duplicate prevention,
 * retry with exponential backoff, and cancellation support.
 */
export function createDiscoveryQueue({ maxConcurrent = 2, maxAttempts = 2, processor, onTaskUpdate, onResults }) {
  const tasks = new Map(); // task_id -> task
  const activeByBiz = new Map(); // business_id -> task_id
  const resultsByBiz = new Map(); // business_id -> profiles[]
  const pendingIds = [];
  let runningCount = 0;

  async function persistTask(task) {
    if (onTaskUpdate) {
      await onTaskUpdate({ ...task }).catch(() => {});
    }
  }

  function enqueue(business, { force = false, platforms = null } = {}) {
    const bid = String(business?.business_id || "").trim();
    if (!bid) throw new Error("business_id is required");

    const existingTaskId = activeByBiz.get(bid);
    if (existingTaskId) {
      const existing = tasks.get(existingTaskId);
      if (existing && (existing.task_status === "Queued" || existing.task_status === "Processing")) {
        return { task: existing, deduplicated: true };
      }
    }

    if (!force && resultsByBiz.has(bid)) {
      const prevTask = Array.from(tasks.values())
        .reverse()
        .find((t) => t.business_id === bid && t.task_status === "Completed");
      if (prevTask) return { task: prevTask, deduplicated: true };
    }

    const task = {
      task_id: `stask_${crypto.randomBytes(6).toString("hex")}`,
      business_id: bid,
      business_name: business.business_name || "",
      task_status: "Queued",
      attempt_count: 0,
      created_at: nowIso(),
      started_at: "",
      completed_at: "",
      error_message: "",
      platforms: platforms || null,
      business,
      cancelled: false,
    };

    tasks.set(task.task_id, task);
    activeByBiz.set(bid, task.task_id);
    pendingIds.push(task.task_id);
    void persistTask(task);
    drain();
    return { task: sanitizeTask(task), deduplicated: false };
  }

  function enqueueBulk(businesses, opts = {}) {
    const accepted = [];
    const skipped = [];
    for (const biz of businesses || []) {
      const res = enqueue(biz, opts);
      if (res.deduplicated) skipped.push({ business_id: biz.business_id, task: sanitizeTask(res.task) });
      else accepted.push(res.task);
    }
    return { accepted, skipped };
  }

  function cancel(taskId) {
    const task = tasks.get(taskId);
    if (!task) return null;
    if (task.task_status !== "Queued") return sanitizeTask(task);
    task.cancelled = true;
    task.task_status = "Cancelled";
    task.completed_at = nowIso();
    activeByBiz.delete(task.business_id);
    const idx = pendingIds.indexOf(taskId);
    if (idx !== -1) pendingIds.splice(idx, 1);
    void persistTask(task);
    return sanitizeTask(task);
  }

  function getStatus(taskId) {
    const task = tasks.get(taskId);
    return task ? sanitizeTask(task) : null;
  }

  function getResults(businessId) {
    return resultsByBiz.get(String(businessId)) || null;
  }

  function listTasks() {
    return Array.from(tasks.values()).map(sanitizeTask).reverse();
  }

  function drain() {
    while (runningCount < maxConcurrent && pendingIds.length > 0) {
      const taskId = pendingIds.shift();
      const task = tasks.get(taskId);
      if (!task || task.cancelled) continue;
      runningCount += 1;
      void runTask(task).finally(() => {
        runningCount -= 1;
        drain();
      });
    }
  }

  async function runTask(task) {
    task.task_status = "Processing";
    task.started_at = nowIso();
    await persistTask(task);

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (task.cancelled) return;
      task.attempt_count = attempt;
      try {
        const result = await processor(task.business, { platforms: task.platforms });
        resultsByBiz.set(task.business_id, result.profiles);
        if (onResults) {
          await onResults(task.business_id, task.business_name, result.profiles);
        }
        task.task_status = "Completed";
        task.completed_at = nowIso();
        task.error_message = result.warnings?.length ? result.warnings.join("; ") : "";
        activeByBiz.delete(task.business_id);
        await persistTask(task);
        return;
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }

    task.task_status = "Failed";
    task.completed_at = nowIso();
    task.error_message = lastErr instanceof Error ? lastErr.message : "Discovery failed";
    activeByBiz.delete(task.business_id);
    await persistTask(task);
  }

  function sanitizeTask(task) {
    const { business, platforms, cancelled, ...rest } = task;
    return rest;
  }

  return {
    enqueue,
    enqueueBulk,
    cancel,
    getStatus,
    getResults,
    listTasks,
    stats: () => ({ queued: pendingIds.length, running: runningCount, total: tasks.size }),
  };
}
