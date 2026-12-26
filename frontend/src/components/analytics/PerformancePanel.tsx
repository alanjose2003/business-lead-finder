import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { RotateCcw } from "lucide-react";
import { api } from "../../lib/api";
import { formatNumber } from "../../lib/format";
import { EMPTY_FILTERS, RANGE_OPTIONS, filterParams, pct, type AFilters, type Analytics } from "../../lib/analytics";
import { Button, ErrorState, Input, Select, Skeleton } from "../ui";
import { Avatar, UserDrawer, type DrawerTarget } from "./UserDrawer";

/** The User Performance view: filters and one card per person. Used by the Team Activity page and the Team today popup. */

const NONE = "__none__";
export const keyOf = (u: { email: string }) => u.email || NONE;
export const nameOf = (u: { email: string; name: string }) => (u.email ? u.name : "Unattributed");
const Empty = ({ text }: { text: string }) => <p className="py-10 text-center text-sm text-ink-500">{text}</p>;

export function Filters({ value, onChange, data }: { value: AFilters; onChange: (f: AFilters) => void; data?: Analytics }) {
  const set = (p: Partial<AFilters>) => onChange({ ...value, ...p });
  const o = data?.filter_options;
  const dirty = JSON.stringify(value) !== JSON.stringify(EMPTY_FILTERS);
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2" role="group" aria-label="Filters">
      <Select aria-label="Date range" value={value.range} onChange={(e) => set({ range: e.target.value, ...(e.target.value === "custom" ? {} : { from: "", to: "" }) })} className="!w-40">
        {RANGE_OPTIONS.map(([v, l]) => <option key={v || "all"} value={v}>{l}</option>)}
      </Select>
      {value.range === "custom" && (<>
        <Input type="date" aria-label="From date" value={value.from} onChange={(e) => set({ from: e.target.value })} className="!w-36" />
        <Input type="date" aria-label="To date" value={value.to} onChange={(e) => set({ to: e.target.value })} className="!w-36" />
      </>)}
      <details className="relative">
        <summary className="flex h-9 cursor-pointer list-none items-center rounded-control border border-ink-200 bg-white px-3 text-sm text-ink-700 hover:border-ink-300">
          {value.users.length ? `${value.users.length} user${value.users.length === 1 ? "" : "s"}` : "All users"}
        </summary>
        <div className="absolute z-20 mt-1 max-h-64 w-60 overflow-y-auto rounded-control border border-ink-200 bg-white p-1.5 shadow-pop">
          <button type="button" className="mb-1 w-full rounded px-2 py-1 text-left text-xs text-brand-700 hover:bg-ink-50" onClick={() => set({ users: [] })}>All users</button>
          {(o?.users ?? []).map((u) => (
            <label key={u.email} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-ink-50">
              <input type="checkbox" checked={value.users.includes(u.email)} onChange={(e) => set({ users: e.target.checked ? [...value.users, u.email] : value.users.filter((x) => x !== u.email) })} />
              <span className="truncate">{u.name}</span>
            </label>
          ))}
        </div>
      </details>
      <Select aria-label="Category" value={value.category} onChange={(e) => set({ category: e.target.value })} className="!w-40"><option value="">All categories</option>{(o?.categories ?? []).map((c) => <option key={c}>{c}</option>)}</Select>
      <Select aria-label="Location" value={value.location} onChange={(e) => set({ location: e.target.value })} className="!w-40"><option value="">All locations</option>{(o?.locations ?? []).map((c) => <option key={c}>{c}</option>)}</Select>
      <Select aria-label="Discovery source" value={value.source} onChange={(e) => set({ source: e.target.value })} className="!w-40"><option value="">All sources</option>{(o?.sources ?? []).map((c) => <option key={c}>{c}</option>)}</Select>
      {dirty && <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => onChange(EMPTY_FILTERS)}>Reset filters</Button>}
    </div>
  );
}

export function Performance({ a, open }: { a: Analytics; open: (t: DrawerTarget) => void }) {
  const list = [...a.users].sort((x, y) => y.total - x.total || x.name.localeCompare(y.name));
  if (!list.length) return <Empty text="No users match the selected filters." />;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((u, idx) => (
        <button key={u.email || NONE} type="button" onClick={() => open({ email: u.email, name: nameOf(u) })}
          className={clsx("anim-fade group relative overflow-hidden rounded-card border bg-gradient-to-br from-white/10 to-white/[0.03] p-4 text-left transition-all hover:-translate-y-0.5 hover:border-gold-400 hover:shadow-pop", idx === 0 && u.total > 0 ? "border-gold-400/60" : "border-white/15")}>
          <span aria-hidden className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full bg-gold-400/10 blur-xl transition-opacity group-hover:opacity-100" />
          <span className={clsx("absolute right-3 top-3 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold", idx === 0 && u.total > 0 ? "bg-gold-400 text-forest-950 shadow-[0_0_12px_rgba(216,189,130,0.6)]" : "bg-white/10 text-white/60 ring-1 ring-white/15")}>#{idx + 1}</span>
          <div className="flex items-center gap-2.5"><Avatar name={u.name} size={34} /><div className="min-w-0"><div className="truncate text-sm font-semibold text-ink-900">{u.name}</div><div className="truncate text-xs text-ink-500">{u.email}{u.account_status !== "ACTIVE" ? " · inactive" : ""}</div></div></div>
          <div className="mt-3 flex items-end justify-between gap-3">
            <div><div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold-200/80">Leads found</div><div className="tabular text-4xl font-light leading-none text-gold-200">{formatNumber(u.total)}</div></div>
            <div className="text-right"><div className="text-[10px] uppercase tracking-wider text-ink-500">Qualified</div><div className="tabular text-base font-semibold text-ink-900">{formatNumber(u.qualified)}</div></div>
          </div>
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[11px] text-ink-500"><span>Qualification rate</span><span className="tabular font-medium text-ink-800">{u.total ? pct(u.qualification_rate) : "—"}</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-gradient-to-r from-gold-500 to-gold-200 shadow-[0_0_8px_rgba(216,189,130,0.5)]" style={{ width: `${u.total ? Math.max(0, Math.min(100, Number(u.qualification_rate) || 0)) : 0}%` }} /></div>
          </div>
          <dl className="mt-3 grid grid-cols-3 divide-x divide-white/10 border-t border-white/10 pt-2.5 text-center text-xs">
            <div><dt className="text-ink-500">Runs</dt><dd className="tabular font-semibold text-ink-800">{formatNumber(u.executions)}</dd></div>
            <div><dt className="text-ink-500">Follow-ups</dt><dd className="tabular font-semibold text-ink-800">{formatNumber(u.followups_created)}</dd></div>
            <div><dt className="text-ink-500">Missed</dt><dd className={clsx("tabular font-semibold", u.followups_missed ? "text-danger-600" : "text-ink-800")}>{formatNumber(u.followups_missed)}</dd></div>
          </dl>
        </button>
      ))}
    </div>
  );
}

/** Self-contained: its own filters, data and the user drawer. */
export default function UserPerformancePanel() {
  const [filters, setFilters] = useState<AFilters>(EMPTY_FILTERS);
  const [target, setTarget] = useState<DrawerTarget | null>(null);
  const q = useQuery({
    queryKey: ["lead-analytics", filters], placeholderData: keepPreviousData, staleTime: 30_000,
    queryFn: () => api<Analytics>("getLeadDiscoveryAnalytics", filterParams(filters)),
  });
  return (
    <div>
      <Filters value={filters} onChange={setFilters} data={q.data} />
      {q.isError && !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : <div className={clsx(q.isFetching && "opacity-70 transition-opacity")}><Performance a={q.data} open={setTarget} /></div>}
      <UserDrawer target={target} filters={filters} statuses={q.data?.filter_options.statuses ?? []} onClose={() => setTarget(null)} />
    </div>
  );
}
