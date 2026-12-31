import { keepPreviousData, type QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { ParentOverviewData, Performance, UserPerformance } from "./parent";

/** Everything the parent dashboard shows for a period. The company list and totals are kept apart (OVERVIEW_KEY): they stay while a company is open. */
export type PanelData = { leads?: Performance; users?: UserPerformance; followUps?: Record<"upcoming" | "due_today" | "missed" | "rescheduled", number> };
/** due: follow-ups are counted by their due date, so this month includes the ones still to come. */
export type PanelRange = { start: string; end: string; due: string };

export const OVERVIEW_KEY = ["parent", "overview"];
export const PERIODS = { this: "This Month", last: "Last Month", custom: "Custom" };
export type Period = keyof typeof PERIODS;
/** The server answers for at most this many days. */
export const MAX_DAYS = 400;

/** yyyy-mm-dd in India, n days before today. */
export const dayBack = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - n * 86_400_000));

export function monthRange(which: "this" | "last"): PanelRange {
  const today = dayBack(0);
  const [year, month] = today.split("-").map(Number);
  const lastDay = (m: number) => new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
  if (which === "this") return { start: today.slice(0, 8) + "01", end: today, due: lastDay(month) };
  const end = lastDay(month - 1);
  return { start: end.slice(0, 8) + "01", end, due: end };
}

export const validRange = ({ start, end }: PanelRange) =>
  Boolean(start && end) && start <= end && (Date.parse(end) - Date.parse(start)) / 86_400_000 < MAX_DAYS;

/** One request for the whole page. An Apps Script published before `period` ignores the dates: then the older requests are used. */
export const panelQuery = (client: QueryClient, r: PanelRange) => ({
  queryKey: ["parent", "panel", r.start, r.end, r.due],
  placeholderData: keepPreviousData,   // another period replaces the figures all at once, when they are all here
  queryFn: async (): Promise<PanelData> => {
    const dates = { start_date: r.start, end_date: r.end };
    const { period, ...overview } = await api<ParentOverviewData & { period?: { leads: Performance; users: UserPerformance; follow_ups: PanelData["followUps"] } }>("getParentOverview", { ...dates, due_date: r.due });
    let panel: PanelData = {};
    if (period) panel = { leads: period.leads, users: period.users, followUps: period.follow_ups };
    else {
      const id = overview.companies.find(c => c.is_parent)?.company_id;
      if (id) {
        const [leads, users, follow] = await Promise.all([
          api<Performance>("getParentPerformance", { ...dates, metric: "leads", target_company_id: id }),
          api<UserPerformance>("getParentPerformance", { ...dates, metric: "leads", by: "user" }),
          api<{ summary: PanelData["followUps"] }>("getAdminFollowUpOverview", { company_id: id, range: "custom", from: r.start, to: r.due }),
        ]);
        panel = { leads, users, followUps: follow.summary };
      }
    }
    client.setQueryData<ParentOverviewData>(OVERVIEW_KEY, overview);
    return panel;
  },
});

/** Asked for as soon as the parent signs in or comes back, while the page is still loading. */
export const warmParent = (client: QueryClient) => void client.prefetchQuery(panelQuery(client, monthRange("this")));
