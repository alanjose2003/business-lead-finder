const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** "15 Dec 2026, 10:30" in Asia/Kolkata, or "—" for empty / invalid values. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const parts = Object.fromEntries(dateFormatter.formatToParts(d).map(p => [p.type, p.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`;
}

const dayFormatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A date-only value "2026-12-20" as "20 Dec 2026" (same style as formatDate), or "—". */
export function formatDay(ymd: string | null | undefined): string {
  if (!ymd) return "—";
  const d = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(ymd) : dayFormatter.format(d);
}

/** Today in Asia/Kolkata as yyyy-MM-dd (the backend checks follow-up dates in this time zone). */
export function todayYmd(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export function formatNumber(n: number | null | undefined): string {
  return new Intl.NumberFormat("en-IN").format(Number(n) || 0);
}

/** LEAD_STATUS → "Lead status", FOLLOW_UP → "Follow up". */
export function humanize(value: string | null | undefined): string {
  if (!value) return "—";
  const s = value.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const SCHEDULE_LABELS: Record<string, string> = {
  HOURLY: "Every Hour",
  EVERY_2_HOURS: "Every 2 Hours",
  EVERY_6_HOURS: "Every 6 Hours",
  EVERY_12_HOURS: "Every 12 Hours",
  DAILY: "Daily (9 AM)",
  WEEKLY: "Weekly (Monday 9 AM)",
};

/** Splits the sheet's social_links text into URLs. */
export function splitLinks(text: string | null | undefined): string[] {
  if (!text) return [];
  return text.split(/[\s,;|]+/).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
}

/** A plain Google search for a business, to check its website and details by hand. Nothing is read back from Google. */
export function googleSearchUrl(...parts: (string | null | undefined)[]): string {
  return "https://www.google.com/search?q=" + encodeURIComponent(parts.map((p) => (p || "").trim()).filter(Boolean).join(" "));
}

/** Only http(s) links are rendered as clickable, so sheet data cannot inject javascript: URLs. */
export function safeUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const u = url.trim();
  if (/^https?:\/\//i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(u)) return "https://" + u;
  return undefined;
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "+91 98470 12345, +91 4842345678" → one entry per number. */
export function splitPhones(text: string | null | undefined): string[] {
  if (!text) return [];
  return text.split(/[;,\/|]/).map(s => s.trim()).filter(Boolean);
}
