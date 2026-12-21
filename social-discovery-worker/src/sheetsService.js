import crypto from "node:crypto";
import fs from "node:fs";
import { google } from "googleapis";

const PROFILE_HEADERS = [
  "profile_id", "business_id", "business_name", "platform", "profile_url",
  "username", "confidence_score", "verification_status", "discovery_method",
  "discovered_at", "last_checked_at",
];

const TASK_HEADERS = [
  "task_id", "business_id", "task_status", "attempt_count",
  "created_at", "started_at", "completed_at", "error_message",
];

const SHEETS = {
  LEADS: "Qualified Leads",
  REVIEW: "Review Required",
  PROFILES: "Social_Media_Profiles",
  TASKS: "Social_Discovery_Tasks",
};

function parseCredentials(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  if (fs.existsSync(trimmed)) return JSON.parse(fs.readFileSync(trimmed, "utf8"));
  throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON must be JSON or a valid file path.");
}

function nowIso() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function colLetter(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function createSheetsService(config) {
  const spreadsheetId = config.googleSheetsId;
  const rawCreds = config.googleServiceAccountJson;
  let sheetsClient = null;
  let ensured = false;

  function isConfigured() {
    return Boolean(spreadsheetId && rawCreds);
  }

  async function getClient() {
    if (!isConfigured()) return null;
    if (sheetsClient) return sheetsClient;
    const credentials = parseCredentials(rawCreds);
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    sheetsClient = google.sheets({ version: "v4", auth });
    return sheetsClient;
  }

  async function ensureSheets() {
    const client = await getClient();
    if (!client || ensured) return;
    const meta = await client.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" });
    const titles = new Set((meta.data.sheets || []).map((s) => s.properties?.title));

    const requests = [];
    if (!titles.has(SHEETS.PROFILES)) requests.push({ addSheet: { properties: { title: SHEETS.PROFILES } } });
    if (!titles.has(SHEETS.TASKS)) requests.push({ addSheet: { properties: { title: SHEETS.TASKS } } });
    if (requests.length) {
      await client.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
    }

    for (const [title, expected] of [[SHEETS.PROFILES, PROFILE_HEADERS], [SHEETS.TASKS, TASK_HEADERS]]) {
      const res = await client.spreadsheets.values.get({ spreadsheetId, range: `'${title}'!1:1` });
      const current = res.data.values?.[0] || [];
      if (!current.length) {
        await client.spreadsheets.values.update({
          spreadsheetId,
          range: `'${title}'!A1:${colLetter(expected.length - 1)}1`,
          valueInputOption: "RAW",
          requestBody: { values: [expected] },
        });
      }
    }
    ensured = true;
  }

  async function readObjects(sheetTitle) {
    const client = await getClient();
    if (!client) return [];
    const res = await client.spreadsheets.values.get({ spreadsheetId, range: `'${sheetTitle}'!A:ZZ` });
    const rows = res.data.values || [];
    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => String(h).trim());
    return rows.slice(1).map((row, idx) => {
      const obj = { _row: idx + 2, _headers: headers };
      headers.forEach((h, i) => {
        if (h) obj[h] = row[i] ?? "";
      });
      return obj;
    });
  }

  async function getBusinessById(businessId) {
    const client = await getClient();
    if (!client) return null;
    for (const title of [SHEETS.LEADS, SHEETS.REVIEW]) {
      const rows = await readObjects(title);
      const match = rows.find((r) => String(r.business_id) === String(businessId));
      if (match) {
        const location = [match.city, match.district, match.state].filter(Boolean).join(", ") || match.search_location || "";
        return {
          business_id: String(match.business_id),
          business_name: String(match.business_name || ""),
          category: String(match.category || match.subcategory || match.main_category || ""),
          location: String(location),
          city: String(match.city || ""),
          address: String(match.address || ""),
          website_url: String(match.website_url || ""),
          phone: String(match.phone || ""),
        };
      }
    }
    return null;
  }

  async function getProfilesByBusinessId(businessId) {
    const client = await getClient();
    if (!client) return [];
    await ensureSheets();
    const rows = await readObjects(SHEETS.PROFILES);
    return rows
      .filter((r) => String(r.business_id) === String(businessId))
      .map(({ _row, _headers, ...rest }) => rest);
  }

  async function upsertProfiles(businessId, businessName, profiles) {
    const client = await getClient();
    if (!client) return { saved: 0, profiles };
    await ensureSheets();

    const existing = (await readObjects(SHEETS.PROFILES))
      .filter((r) => String(r.business_id) === String(businessId));
    const ts = nowIso();
    const appends = [];
    const results = [];

    for (const item of profiles) {
      const normUrl = String(item.profile_url || "").toLowerCase().replace(/\/+$/, "");
      const match = existing.find((r) => {
        if (String(r.platform).toLowerCase() !== item.platform) return false;
        const rUrl = String(r.profile_url || "").toLowerCase().replace(/\/+$/, "");
        if (normUrl && rUrl === normUrl) return true;
        if (!normUrl && !rUrl) return true;
        if (normUrl && !rUrl && r.verification_status === "Not Found") return true;
        return false;
      });

      if (match) {
        const updated = {
          profile_id: match.profile_id || `soc_${crypto.randomBytes(6).toString("hex")}`,
          business_id: businessId,
          business_name: businessName || match.business_name || "",
          platform: item.platform,
          profile_url: item.profile_url || "",
          username: item.username || "",
          confidence_score: Number(item.confidence_score) || 0,
          verification_status: item.verification_status || "Needs Review",
          discovery_method: item.discovery_method || "search",
          discovered_at: match.discovered_at || ts,
          last_checked_at: ts,
        };
        const headers = match._headers;
        const rowValues = headers.map((h) => (h in updated ? updated[h] : match[h] ?? ""));
        await client.spreadsheets.values.update({
          spreadsheetId,
          range: `'${SHEETS.PROFILES}'!A${match._row}:${colLetter(headers.length - 1)}${match._row}`,
          valueInputOption: "USER_ENTERED",
          requestBody: { values: [rowValues] },
        });
        results.push(updated);
      } else {
        const created = {
          profile_id: `soc_${crypto.randomBytes(6).toString("hex")}`,
          business_id: businessId,
          business_name: businessName || "",
          platform: item.platform,
          profile_url: item.profile_url || "",
          username: item.username || "",
          confidence_score: Number(item.confidence_score) || 0,
          verification_status: item.verification_status || "Needs Review",
          discovery_method: item.discovery_method || "search",
          discovered_at: ts,
          last_checked_at: ts,
        };
        appends.push(PROFILE_HEADERS.map((h) => created[h]));
        results.push(created);
      }
    }

    if (appends.length) {
      await client.spreadsheets.values.append({
        spreadsheetId,
        range: `'${SHEETS.PROFILES}'!A:K`,
        valueInputOption: "USER_ENTERED",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: appends },
      });
    }
    return { saved: results.length, profiles: results };
  }

  async function upsertTask(task) {
    const client = await getClient();
    if (!client) return task;
    await ensureSheets();

    const rows = await readObjects(SHEETS.TASKS);
    const match = rows.find((r) => String(r.task_id) === String(task.task_id));
    const record = {
      task_id: task.task_id,
      business_id: task.business_id,
      task_status: task.task_status,
      attempt_count: Number(task.attempt_count) || 0,
      created_at: task.created_at || nowIso(),
      started_at: task.started_at || "",
      completed_at: task.completed_at || "",
      error_message: task.error_message || "",
    };

    if (match) {
      const headers = match._headers;
      const rowValues = headers.map((h) => (h in record ? record[h] : match[h] ?? ""));
      await client.spreadsheets.values.update({
        spreadsheetId,
        range: `'${SHEETS.TASKS}'!A${match._row}:${colLetter(headers.length - 1)}${match._row}`,
        valueInputOption: "USER_ENTERED",
        requestBody: { values: [rowValues] },
      });
    } else {
      await client.spreadsheets.values.append({
        spreadsheetId,
        range: `'${SHEETS.TASKS}'!A:H`,
        valueInputOption: "USER_ENTERED",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: [TASK_HEADERS.map((h) => record[h])] },
      });
    }
    return record;
  }

  return {
    isConfigured,
    getBusinessById,
    getProfilesByBusinessId,
    upsertProfiles,
    upsertTask,
  };
}
