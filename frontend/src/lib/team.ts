/** Team Activity (administrators): shapes returned by the TeamActivity.js actions. */
export type FollowStatus = "UPCOMING" | "DUE_TODAY" | "MISSED" | "COMPLETED" | "RESCHEDULED" | "CANCELLED";

export const FOLLOW_STATUS_LABEL: Record<FollowStatus, string> = {
  UPCOMING: "Upcoming", DUE_TODAY: "Due today", MISSED: "Missed", COMPLETED: "Completed", RESCHEDULED: "Rescheduled", CANCELLED: "Cancelled",
};

export type TeamUser = {
  email: string; name: string; role: string; account_status: string;
  total: number; qualified: number; review_required: number; with_website: number; without_website: number;
  latest_discovery: string; executions: number; duplicate_attempts: number;
};

export type TeamActivityData = {
  range: { from: string; to: string };
  summary: { total_users: number; active_users: number; active_days: number; total_leads: number; leads_today: number; qualified: number; review_required: number };
  users: TeamUser[];
  chart: { days: string[]; series: { email: string; name: string; counts: number[] }[] };
  filter_options: { categories: string[]; locations: string[]; sources: string[]; statuses: string[] };
};

export type DiscoveryItem = {
  kind: "qualified" | "review"; id: string; name: string; category: string; location: string; phone: string; has_site: boolean;
  status: string; discovered_at: string; source: string; execution_id: string; by_email: string; by_name: string;
  website_url?: string; priority?: string; main_category?: string;
};
export type Paged<T> = { total: number; page: number; pageSize: number; items: T[] };

export type FollowUpRec = {
  follow_up_id: string; lead_id: string; business_name: string; category: string; phone: string; location: string;
  discovered_by_name: string; discovered_by_email: string; created_by_name: string; created_by_email: string;
  assigned_to_name: string; assigned_to_email: string; follow_up_date: string; remark: string; status: FollowStatus; state: string;
  created_at: string; completed_at: string; completed_by_name: string; rescheduled_at: string; previous_follow_up_date: string;
  reschedule_count: number; days_overdue: number; lead_status: string; latest_remark: string;
};

export type FollowCounts = { total: number; upcoming: number; due_today: number; completed: number; missed: number; rescheduled: number; cancelled: number };
export type FollowPerson = {
  email: string; name: string; created: number; assigned_open: number; upcoming: number; due_today: number; completed: number;
  missed: number; rescheduled: number; cancelled: number; completion_percent: number | null;
};
export type FollowOverview = { summary: FollowCounts; missed_now: number; people: FollowPerson[] };

export type UserActivity = {
  email: string; name: string;
  discovery: { total: number; qualified: number; review_required: number; with_website: number; without_website: number; latest: string };
  timeline: { date: string; count: number }[];
  executions: Record<string, string | number>[];
  configs: { config_id: string; category: string; location: string; enabled: boolean; last_executed: string | null }[];
  followups: { missed: FollowUpRec[]; completed: FollowUpRec[]; all: FollowUpRec[] };
};

export type AdminFollowAlerts = {
  missed_count: number; due_today_count: number;
  missed: { follow_up_id: string; lead_id: string; business_name: string; assigned_to_name: string; follow_up_date: string; days_overdue: number }[];
  due_today: { follow_up_id: string; lead_id: string; business_name: string; assigned_to_name: string; follow_up_date: string }[];
};
