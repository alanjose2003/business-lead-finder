import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { useAuth } from "./auth";
import { OVERVIEW_KEY } from "./panel";

export type CompanyRow = {
  company_id: string; company_name: string; display_name: string; logo_url: string; status: "ACTIVE" | "INACTIVE" | "PROVISIONING"; notes: string;
  admin_email: string; admin_name: string; total_users: number; total_leads: number;
  /** Leads marked Converted (absent from an older Apps Script). */
  converted_leads?: number;
  leads_today: number; leads_month: number; open_follow_ups: number; missed_follow_ups: number; last_activity: string; created_at?: string; phone?: string; address?: string; is_parent?: boolean;
};
export type ActivityItem = { activity_id: string; company_id: string; company_name?: string; user_email: string; user_name: string; activity_type: string; description: string; timestamp: string };
/** One person in one company. */
export type PersonRow = { company_id: string; email: string; full_name: string; role: "ADMIN" | "USER"; status: "ACTIVE" | "INACTIVE"; last_login: string };
export type ParentOverviewData = {
  /** Absent from an older Apps Script. */
  people?: PersonRow[];
  summary: { parent_company_id: string; companies: number; active_companies: number; users: number; admins: number; members: number; total_leads: number; leads_today: number; leads_month: number; open_follow_ups: number; missed_follow_ups: number };
  companies: CompanyRow[];
};
export type Performance = { dates: string[]; metric: string; series: { company_id: string; name: string; values: number[]; total: number; /** Leads found in the period that are now Converted (absent from an older Apps Script). */ converted?: number }[] };
/** By user: company_id holds the person's email. */
export type UserPerformance = { dates: string[]; metric: string; company?: string; series: (Performance["series"][number] & { role: string; leads: number[]; follow_ups: number[]; /** Per day found; absent from an older Apps Script. */ converted_days?: number[] })[] };

/** The company list and totals. On the parent dashboard they arrive with the panel (panelQuery); asked for on their own only while a company is open. */
export const useParentOverview = () => {
  const { isParent, companyId } = useAuth();
  return useQuery({ queryKey: OVERVIEW_KEY, queryFn: () => api<ParentOverviewData>("getParentOverview"), enabled: isParent && Boolean(companyId) });
};

/** Shows a saved change at once, then refreshes the figures behind it without making anyone wait. */
export function useSavedCompany() {
  const client = useQueryClient();
  return (row: Partial<CompanyRow>) => {
    client.setQueryData<ParentOverviewData>(OVERVIEW_KEY, old => old && { ...old, companies: old.companies.map(c => (c.company_id === row.company_id ? { ...c, ...row } : c)) });
    void client.invalidateQueries({ queryKey: ["parent"] });
  };
}

export const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "–");
