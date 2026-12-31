/** Lead Discovery Analytics (administrators): the shape returned by getLeadDiscoveryAnalytics and its helpers. */

export type AUser = {
  email: string; name: string; role: string; account_status: string; last_login: string;
  total: number; qualified: number; review_required: number; other_reviewed: number;
  with_website: number; without_website: number;
  qualification_rate: number | null; contribution_percent: number;
  executions: number; duplicate_attempts: number;
  active_days: number; avg_per_active_day: number; best_day: { date: string; count: number }; latest_discovery: string;
  followups_created: number; followups_completed: number; followups_missed: number; missed_rate: number | null; missed_rate_sample: number;
};

export type Analytics = {
  range: { from: string; to: string };
  buckets: { unit: "hour" | "day" | "week" | "month"; keys: string[]; labels: string[] };
  summary: {
    total_unique: number; attributed_total: number; qualified: number; review_required: number; other_reviewed: number;
    qualification_rate: number | null; active_discoverers: number; top_performer: { email: string; name: string; total: number } | null;
    avg_per_active: number; leads_today: number; previous_total: number | null; change_percent: number | null;
    previous: { from: string; to: string } | null;
  };
  users: AUser[];
  unattributed: { total: number; qualified: number; review_required: number; other_reviewed: number };
  trend: { email: string; name: string; counts: number[] }[];
  min_sample: number;
  filter_options: { users: { email: string; name: string }[]; categories: string[]; locations: string[]; sources: string[]; statuses: string[] };
  definitions: Record<string, string>;
};

export type UserAnalytics = {
  range: { from: string; to: string }; buckets: Analytics["buckets"]; email: string; unattributed: boolean;
  user: Partial<AUser> & { name: string; total: number; qualified: number; review_required: number; other_reviewed: number };
  trend: number[];
};

export type AFilters = {
  range: string; from: string; to: string; users: string[]; category: string; location: string; source: string;
};
export const EMPTY_FILTERS: AFilters = { range: "last30", from: "", to: "", users: [], category: "", location: "", source: "" };

export const RANGE_OPTIONS: [string, string][] = [
  ["today", "Today"], ["yesterday", "Yesterday"], ["last7", "Last 7 Days"], ["last30", "Last 30 Days"],
  ["thismonth", "This Month"], ["lastmonth", "Last Month"], ["", "All Time"], ["custom", "Custom Range"],
];

/** The request parameters for a set of filters (custom without both dates behaves as all time on the server). */
export function filterParams(f: AFilters): Record<string, unknown> {
  return { range: f.range, from: f.from, to: f.to, users: f.users, category: f.category, location: f.location, source: f.source };
}

export const rangeLabel = (f: AFilters) => f.range === "custom" ? (f.from && f.to ? `${f.from} to ${f.to}` : "Custom range") : (RANGE_OPTIONS.find(([v]) => v === f.range)?.[1] ?? "All time");

/** Chart colours: gold and petrol green first (the brand), then calm supporting tones. */
export const SERIES_COLORS = ["#146a77", "#c6a15b", "#6f8f72", "#b07d62", "#5d7f9e", "#a29b6f", "#8b6f8f", "#c9885a"];
export const COLOR = { qualified: "#c6a15b", review: "#4f8a78", other: "#b9c0c2", created: "#8fa3a8", completed: "#4f8a78", missed: "#c4574f", leads: "#c6a15b" };

/** One stable colour per person, whatever the filters. */
export function colorMap(users: { email: string }[]): Record<string, string> {
  const m: Record<string, string> = {};
  [...users].map((u) => u.email).sort().forEach((e, i) => { m[e] = SERIES_COLORS[i % SERIES_COLORS.length]; });
  return m;
}

export const initialsOf = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v}%`);

/** x-axis label for one bucket. */
export function bucketLabel(unit: string, key: string, long = false): string {
  if (unit === "hour") return `${key}:00`;
  if (unit === "month") { const d = new Date(`${key}-01T00:00:00Z`); return d.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }); }
  const d = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return key;
  const s = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return unit === "week" && long ? `Week of ${s}` : s;
}
