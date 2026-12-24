import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "../lib/api";
import { formatDay, formatNumber } from "../lib/format";
import { prefetchLead } from "../lib/queries";
import { useQueryClient } from "@tanstack/react-query";
import { FOLLOW_STATUS_LABEL, type AdminFollowAlerts, type FollowUpRec, type Paged, type TeamActivityData } from "../lib/team";
import { Badge, Button, EmptyState, ErrorState, Select, TableSkeleton } from "./ui";

/** Administrator-only pieces shown inside the Overview cards (who found each lead, who owns each follow-up). */

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

export function Person({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-forest-800 text-[9px] font-semibold text-gold-200">{initials(name)}</span>
      <span className="truncate text-[13px] text-ink-800">{name || "Unattributed"}</span>
    </span>
  );
}

/**
 * Who found the leads in this card: one chip per person with their count. Choosing one narrows the list below it
 * (value is an email, "__none__" for Unattributed, "" for everyone).
 */
export function PersonFilter({ kind, value, onChange }: { kind: "qualified" | "review"; value: string; onChange: (v: string) => void }) {
  const q = useQuery({
    queryKey: ["team-people"], queryFn: () => api<TeamActivityData>("getAdminTeamActivity", { range: "" }), staleTime: 30_000,
  });
  const count = (u: TeamActivityData["users"][number]) => (kind === "qualified" ? u.qualified : u.review_required);
  const users = (q.data?.users ?? []).filter((u) => count(u) > 0);
  if (q.isError || !users.length) return null;
  const total = users.reduce((s, u) => s + count(u), 0);
  const chip = (id: string, label: string, n: number) => (
    <button key={id || "all"} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
      className={clsx("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        value === id ? "border-gold-400 bg-gold-200/30 text-ink-900" : "border-ink-200 bg-white text-ink-600 hover:border-ink-300")}>
      {label} <span className="tabular text-ink-500">{formatNumber(n)}</span>
    </button>
  );
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Found by">
      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Found by</span>
      {chip("", "Everyone", total)}
      {users.map((u) => chip(u.email || "__none__", u.name || "Unattributed", count(u)))}
    </div>
  );
}

/** Admin counts for the follow-up cards: everyone's due-today and missed follow-ups, worked out live by the server. */
export function useTeamFollowAlerts(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-follow-alerts"], queryFn: () => api<AdminFollowAlerts>("getAdminFollowUpAlerts", {}),
    enabled, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true, staleTime: 60_000,
  });
}

/** Everyone's follow-ups of one kind, with the person responsible. Used inside the follow-up card popups. */
export function TeamFollowList({ status, onNavigate }: { status: string; onNavigate: () => void }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["team-follow-list", status, user, page], placeholderData: keepPreviousData,
    queryFn: () => api<Paged<FollowUpRec>>("listAdminFollowUps", { status, user, page, pageSize: 20, sort: status === "MISSED" ? "oldest_missed" : status === "DUE_TODAY" ? "user" : "date" }),
  });
  const people = useQuery({ queryKey: ["team-follow-overview-people"], queryFn: () => api<{ people: { email: string; name: string }[] }>("getAdminFollowUpOverview", {}), staleTime: 60_000 });
  if (q.isError && !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  return (
    <div>
      <div className="mb-3 max-w-xs">
        <Select aria-label="Person" value={user} onChange={(e) => { setPage(1); setUser(e.target.value); }}>
          <option value="">Everyone</option>
          {(people.data?.people ?? []).map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
        </Select>
      </div>
      {!q.data ? <TableSkeleton rows={5} /> : !q.data.items.length ? (
        <EmptyState title={status === "MISSED" ? "No missed follow-ups" : status === "DUE_TODAY" ? "Nothing due today" : "No follow-ups"} />
      ) : (
        <ul className="divide-y divide-ink-100">
          {q.data.items.map((f) => (
            <li key={f.follow_up_id} className="px-2 py-2">
              <div className="flex items-center justify-between gap-2">
                <Link to={`/leads?lead=${encodeURIComponent(f.lead_id)}`}
                  onMouseEnter={() => prefetchLead(queryClient, f.lead_id)} onClick={() => { prefetchLead(queryClient, f.lead_id); onNavigate(); }}
                  className="min-w-0 truncate text-sm font-medium text-ink-900 hover:text-brand-700 hover:underline">{f.business_name || f.lead_id}</Link>
                <span className="flex shrink-0 items-center gap-2 text-xs">
                  {f.status !== "MISSED" && status !== "DUE_TODAY" && <Badge tone={f.status === "COMPLETED" ? "green" : f.status === "CANCELLED" ? "slate" : "amber"}>{FOLLOW_STATUS_LABEL[f.status]}</Badge>}
                  {f.status === "MISSED" && <Badge tone="red">{f.days_overdue} day{f.days_overdue === 1 ? "" : "s"} overdue</Badge>}
                  <span className="font-medium text-ink-600">{formatDay(f.follow_up_date)}</span>
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-500">
                <Person name={f.assigned_to_name} />
                {f.category && <span>{f.category}</span>}{f.phone && <span>{f.phone}</span>}
                {f.reschedule_count > 0 && <span>moved {f.reschedule_count}×</span>}
              </div>
              {(f.latest_remark || f.remark) && <p className="mt-0.5 line-clamp-2 text-xs text-ink-600">{f.latest_remark || f.remark}</p>}
            </li>
          ))}
        </ul>
      )}
      {q.data && q.data.total > q.data.pageSize && (
        <div className="mt-2 flex items-center justify-between border-t border-ink-100 pt-2 text-xs text-ink-500">
          <span>{formatNumber(q.data.total)} follow-ups</span>
          <span className="flex items-center gap-1">
            <Button size="sm" variant="ghost" icon={<ChevronLeft className="h-4 w-4" />} aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)} />
            Page {page} of {pages}
            <Button size="sm" variant="ghost" icon={<ChevronRight className="h-4 w-4" />} aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)} />
          </span>
        </div>
      )}
    </div>
  );
}
