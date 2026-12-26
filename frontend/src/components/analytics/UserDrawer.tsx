import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import { api } from "../../lib/api";
import { useDebounced } from "../../lib/hooks";
import { formatDate, formatDay, formatNumber, humanize } from "../../lib/format";
import { filterParams, initialsOf, pct, rangeLabel, type AFilters, type UserAnalytics } from "../../lib/analytics";
import { FOLLOW_STATUS_LABEL, type DiscoveryItem, type Paged, type UserActivity } from "../../lib/team";
import { Badge, Drawer, EmptyState, ErrorState, ExtLink, Input, Pagination, Select, Skeleton, TableSkeleton } from "../ui";
import { AreaChart } from "./charts";

export type DrawerTarget = { email: string; name: string; tab?: Tab; kind?: "qualified" | "review" };
type Tab = "overview" | "leads" | "runs" | "followups";

export const Avatar = ({ name, size = 28 }: { name: string; size?: number }) => (
  <span aria-hidden className="flex shrink-0 items-center justify-center rounded-full bg-forest-800 font-semibold text-gold-200" style={{ width: size, height: size, fontSize: size * 0.38 }}>{initialsOf(name)}</span>
);

/** One person's (or everyone's) leads for the current filters, with search, sorting, status and date filters and paging. */
export function DiscoveredLeads({ base, statuses }: { base: Record<string, unknown>; statuses: string[] }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [sortBy, setSortBy] = useState("discovered_at"); const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const s = useDebounced(search, 350);
  const dated = Boolean(from || to);
  const params = { ...base, ...(dated ? { range: "custom", from, to } : {}), search: s, status, sortBy, sortDir, page, pageSize: 15 };
  const q = useQuery({ queryKey: ["ua-leads", params], queryFn: () => api<Paged<DiscoveryItem>>("getUserDiscoveryDetails", params), placeholderData: keepPreviousData });
  const sort = (k: string) => { setPage(1); if (sortBy === k) setSortDir(sortDir === "asc" ? "desc" : "asc"); else { setSortBy(k); setSortDir(k === "discovered_at" ? "desc" : "asc"); } };
  const th = (k: string, label: string) => (
    <th scope="col" className="whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500">
      <button type="button" onClick={() => sort(k)} className="inline-flex items-center gap-1 hover:text-ink-800">{label}{sortBy === k && (sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}</button>
    </th>
  );
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Input aria-label="Search leads" placeholder="Search name, phone, category…" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} className="w-56" />
        <Select aria-label="Lead status" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className="w-40">
          <option value="">All statuses</option>{statuses.map((x) => <option key={x} value={x}>{humanize(x)}</option>)}
        </Select>
        <label className="text-[11px] text-ink-500">From<Input type="date" value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} className="w-36" /></label>
        <label className="text-[11px] text-ink-500">To<Input type="date" value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} className="w-36" /></label>
      </div>
      {q.isError && !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <TableSkeleton rows={6} /> : !q.data.items.length ? (
        <EmptyState title="No leads match" message="Try other filters." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-control border border-ink-100">
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-ink-50"><tr>{th("name", "Business")}{th("category", "Category")}{th("location", "Location")}<th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500">Contact</th><th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500">Website</th>{th("priority", "Priority")}{th("status", "Status")}{th("discovered_at", "Discovered")}<th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500">Source</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {q.data.items.map((r) => (
                  <tr key={`${r.kind}-${r.id}`} className="hover:bg-ink-50/60">
                    <td className="max-w-48 px-3 py-2"><Link to={r.kind === "qualified" ? `/leads?lead=${encodeURIComponent(r.id)}` : "/review"} className="block truncate font-medium text-ink-900 hover:text-brand-700 hover:underline">{r.name || r.id}</Link></td>
                    <td className="max-w-36 truncate px-3 py-2 text-ink-600">{r.category || "—"}</td>
                    <td className="max-w-36 truncate px-3 py-2 text-ink-600">{r.location || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-ink-600">{r.phone || "—"}</td>
                    <td className="px-3 py-2">{r.has_site ? <ExtLink href={r.website_url}><Badge tone="green">Has website</Badge></ExtLink> : <Badge tone="amber">No website</Badge>}</td>
                    <td className="px-3 py-2 text-ink-600">{humanize(r.priority)}</td>
                    <td className="px-3 py-2"><Badge tone={r.kind === "qualified" ? "green" : "slate"}>{r.kind === "qualified" ? humanize(r.status) : `Review: ${humanize(r.status)}`}</Badge></td>
                    <td className="whitespace-nowrap px-3 py-2 text-ink-600">{formatDate(r.discovered_at)}</td>
                    <td className="px-3 py-2 text-ink-600">{humanize(r.source)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2"><Pagination page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} /></div>
        </>
      )}
    </div>
  );
}

const Stat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className="rounded-control border border-ink-100 bg-ink-50/50 px-3 py-2">
    <div className="text-[11px] text-ink-500">{label}</div>
    <div className="tabular text-lg font-semibold tracking-tight text-ink-900">{value}</div>
    {sub && <div className="text-[11px] text-ink-500">{sub}</div>}
  </div>
);

export function UserDrawer({ target, filters, statuses, onClose }: { target: DrawerTarget | null; filters: AFilters; statuses: string[]; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [seen, setSeen] = useState<DrawerTarget | null>(null);
  if (target !== seen) { setSeen(target); if (target) setTab(target.tab ?? "overview"); }
  const email = target?.email ?? "";
  const un = !email;
  const an = useQuery({
    queryKey: ["ua-user", email, filters], enabled: Boolean(target),
    queryFn: () => api<UserAnalytics>("getUserDiscoveryAnalytics", { ...filterParams(filters), email }),
  });
  const act = useQuery({
    queryKey: ["ua-activity", email], enabled: Boolean(target) && !un && (tab === "runs" || tab === "followups"),
    queryFn: () => api<UserActivity>("getUserActivityDetails", { email }),
  });
  const u = an.data?.user;
  const name = target?.name || u?.name || "";
  const tabs: [Tab, string][] = [["overview", "Overview"], ["leads", "Discovered leads"], ...(un ? [] : [["runs", "Execution history"], ["followups", "Follow-up activity"]] as [Tab, string][])];
  const leadBase = { ...filterParams(filters), email, ...(target?.kind ? { kind: target.kind } : {}) };
  return (
    <Drawer open={Boolean(target)} onClose={onClose} width="sm:max-w-3xl"
      title={<div className="flex items-center gap-3"><Avatar name={name || "?"} size={34} /><div className="min-w-0"><div className="truncate">{un ? "Unattributed leads" : name}</div><div className="truncate text-xs font-normal text-ink-500">{un ? "Found before attribution was recorded" : email} · {rangeLabel(filters)}</div></div></div>}>
      <div className="px-5 pb-6 pt-3">
        <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-ink-100">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={clsx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium", tab === id ? "border-gold-500 text-ink-900" : "border-transparent text-ink-500 hover:text-ink-800")}>{label}</button>
          ))}
        </div>
        {tab === "overview" && (an.isError && !an.data ? <ErrorState error={an.error} onRetry={() => an.refetch()} /> : !an.data || !u ? <Skeleton className="h-64 w-full" /> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat label="Unique leads" value={formatNumber(u.total)} />
              <Stat label="Qualified" value={formatNumber(u.qualified)} />
              <Stat label="Review required" value={formatNumber(u.review_required)} />
              <Stat label="Qualification rate" value={u.total ? pct(Math.round((u.qualified * 1000) / u.total) / 10) : "—"} />
              <Stat label="With website" value={u.with_website === undefined ? "—" : formatNumber(u.with_website)} />
              <Stat label="Without website" value={u.without_website === undefined ? "—" : formatNumber(u.without_website)} />
              <Stat label="Discovery runs" value={u.executions === undefined ? "—" : formatNumber(u.executions)} />
              <Stat label="Avg per active day" value={u.avg_per_active_day === undefined ? "—" : String(u.avg_per_active_day)} />
              <Stat label="Best day" value={u.best_day?.count ? formatNumber(u.best_day.count) : "—"} sub={u.best_day?.date ? formatDay(u.best_day.date) : undefined} />
              <Stat label="Latest discovery" value={u.latest_discovery ? formatDay(u.latest_discovery.slice(0, 10)) : "—"} />
            </div>
            <div>
              <h3 className="mb-1 text-[13px] font-semibold text-ink-800">Individual discovery trend</h3>
              {an.data.trend.some((n) => n > 0)
                ? <AreaChart keys={an.data.buckets.keys} unit={an.data.buckets.unit} counts={an.data.trend} ariaLabel={`Leads found by ${name} over time`} />
                : <p className="py-6 text-center text-sm text-ink-500">No discovery activity for the selected period.</p>}
            </div>
          </div>
        ))}
        {tab === "leads" && <DiscoveredLeads base={leadBase} statuses={statuses} />}
        {tab === "runs" && (act.isError ? <ErrorState error={act.error} onRetry={() => act.refetch()} /> : !act.data ? <TableSkeleton rows={5} /> : !act.data.executions.length ? <EmptyState title="No discovery runs yet" /> : (
          <div className="overflow-x-auto rounded-control border border-ink-100">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wide text-ink-500"><tr><th className="px-3 py-2">Started</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">Location</th><th className="px-3 py-2">New leads</th><th className="px-3 py-2">Review</th><th className="px-3 py-2">Duplicates</th><th className="px-3 py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {act.data.executions.map((r, i) => (
                  <tr key={String(r.execution_id ?? i)}>
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(String(r.execution_start ?? ""))}</td><td className="px-3 py-2">{String(r.category ?? "—")}</td><td className="px-3 py-2">{String(r.location ?? "—")}</td>
                    <td className="tabular px-3 py-2">{formatNumber(Number(r.new_leads_inserted))}</td><td className="tabular px-3 py-2">{formatNumber(Number(r.review_required))}</td><td className="tabular px-3 py-2">{formatNumber(Number(r.duplicates_skipped))}</td>
                    <td className="px-3 py-2"><Badge tone={String(r.execution_status) === "SUCCESS" ? "green" : "slate"}>{humanize(String(r.execution_status ?? ""))}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {tab === "followups" && (act.isError ? <ErrorState error={act.error} onRetry={() => act.refetch()} /> : !act.data ? <TableSkeleton rows={5} /> : !act.data.followups.all.length ? <EmptyState title="No follow-up activity" /> : (
          <ul className="divide-y divide-ink-100">
            {act.data.followups.all.map((f) => (
              <li key={f.follow_up_id} className="py-2">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/leads?lead=${encodeURIComponent(f.lead_id)}`} className="min-w-0 truncate text-sm font-medium text-ink-900 hover:text-brand-700 hover:underline">{f.business_name || f.lead_id}</Link>
                  <span className="flex shrink-0 items-center gap-2 text-xs"><Badge tone={f.status === "COMPLETED" ? "green" : f.status === "MISSED" ? "red" : f.status === "CANCELLED" ? "slate" : "amber"}>{FOLLOW_STATUS_LABEL[f.status]}</Badge><span className="font-medium text-ink-600">{formatDay(f.follow_up_date)}</span></span>
                </div>
                {(f.latest_remark || f.remark) && <p className="mt-0.5 line-clamp-2 text-xs text-ink-600">{f.latest_remark || f.remark}</p>}
              </li>
            ))}
          </ul>
        ))}
      </div>
    </Drawer>
  );
}
