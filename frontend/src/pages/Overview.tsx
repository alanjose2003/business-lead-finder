import { useQuery } from "@tanstack/react-query";
import { Building2, CheckCircle2, ClipboardCheck, Globe, Mail, Phone, Play, RefreshCw, Search, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Overview as OverviewData, Reports } from "../lib/types";
import { SCHEDULE_LABELS, formatDate, formatNumber, humanize } from "../lib/format";
import { Badge, Button, Card, ErrorState, ExecutionBadge, PageHeader, Skeleton, StatusBadge } from "../components/ui";
import { useRunNow, useSettingsQuery } from "../lib/queries";

function Stat({ label, value, icon, to }: { label: string; value: number; icon: ReactNode; to?: string }) {
  const body = (
    <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow">
      <div className="rounded-lg bg-indigo-50 p-2.5 text-indigo-600">{icon}</div>
      <div>
        <div className="text-2xl font-semibold text-slate-900">{formatNumber(value)}</div>
        <div className="text-xs font-medium text-slate-500">{label}</div>
      </div>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-800">{value}</span>
    </div>
  );
}

/** Horizontal bars: name and count, longest first. */
function Bars({ rows, empty }: { rows: { name: string; count: number; hint?: string }[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <div className="space-y-3">
      {rows.map(r => (
        <div key={r.name + (r.hint ?? "")}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="truncate font-medium text-slate-700" title={r.hint ? `${r.name} (${r.hint})` : r.name}>
              {r.name}{r.hint && <span className="font-normal text-slate-400"> · {r.hint}</span>}
            </span>
            <span className="shrink-0 text-slate-500">{formatNumber(r.count)}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-indigo-500" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function pct(n: number, total: number) {
  return total ? ` (${Math.round((n / total) * 100)}%)` : "";
}

/** Lead reports by category and location, and contact coverage. */
function ReportsSection({ r }: { r?: Reports }) {
  return (
    <>
      <h2 className="mb-3 mt-8 text-base font-semibold text-slate-900">Lead reports</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {!r ? Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />) : <>
          <Stat label={`Leads without a website${pct(r.without_website, r.total_leads)}`} value={r.without_website} icon={<CheckCircle2 className="h-5 w-5" />} to="/leads" />
          <Stat label={`Leads with a valid phone${pct(r.with_valid_phone, r.total_leads)}`} value={r.with_valid_phone} icon={<Phone className="h-5 w-5" />} />
          <Stat label={`Leads with a public email${pct(r.with_public_email, r.total_leads)}`} value={r.with_public_email} icon={<Mail className="h-5 w-5" />} />
        </>}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Leads by main category">
          {!r ? <Skeleton className="h-40" /> : <Bars rows={r.by_main_category} empty="No leads yet." />}
        </Card>
        <Card title="Leads by subcategory">
          {!r ? <Skeleton className="h-40" /> : (
            <div className="max-h-96 overflow-y-auto pr-1">
              <Bars rows={r.by_subcategory.map(x => ({ name: x.name, count: x.count, hint: x.main_category }))} empty="No leads with a subcategory yet." />
            </div>
          )}
        </Card>
        <Card title="Leads by location">
          {!r ? <Skeleton className="h-40" /> : (
            <div className="max-h-96 overflow-y-auto pr-1">
              <Bars rows={r.by_location} empty="No leads yet." />
            </div>
          )}
        </Card>
      </div>
      {r && r.by_main_category.some(x => x.name === "(not categorised)") && (
        <p className="mt-3 text-xs text-slate-500">
          Older leads are counted under the category worked out from their old category text. “(not categorised)” means it could not be matched. The sheet is not changed.
        </p>
      )}
    </>
  );
}

export default function Overview() {
  const q = useQuery({
    queryKey: ["overview"],
    queryFn: () => api<OverviewData>("getOverview"),
    refetchInterval: 60_000,
  });
  const settings = useSettingsQuery();
  const runNow = useRunNow();

  const refresh = (
    <Button onClick={() => q.refetch()} loading={q.isFetching} icon={<RefreshCw className="h-4 w-4" />}>Refresh</Button>
  );

  if (q.isError) return <><PageHeader title="Overview" actions={refresh} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;

  const d = q.data;
  const t = d?.totals;
  const priorityMax = Math.max(1, ...["HIGH", "MEDIUM", "LOW"].map(p => d?.leads_by_priority[p as "HIGH"] ?? 0));
  const latest = d?.latest_execution;
  const auto = d?.automation;

  return (
    <>
      <PageHeader title="Overview" description="A summary of everything the lead finder has done so far." actions={refresh} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {!t ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />) : <>
          <Stat label="Businesses checked" value={t.businesses_checked} icon={<Building2 className="h-5 w-5" />} />
          <Stat label="Qualified leads" value={t.qualified_leads} icon={<Users className="h-5 w-5" />} to="/leads" />
          <Stat label="With website" value={t.with_website} icon={<Globe className="h-5 w-5" />} />
          <Stat label="Without website" value={t.without_website} icon={<CheckCircle2 className="h-5 w-5" />} />
          <Stat label="Review pending" value={t.review_pending} icon={<ClipboardCheck className="h-5 w-5" />} to="/review" />
          <Stat label="Total discovered" value={t.total_discovered} icon={<Search className="h-5 w-5" />} />
        </>}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Leads by priority">
          {!d ? <Skeleton className="h-24" /> : (
            <div className="space-y-4">
              {(["HIGH", "MEDIUM", "LOW"] as const).map(p => {
                const n = d.leads_by_priority[p] ?? 0;
                return (
                  <div key={p}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span className="font-medium text-slate-700">{humanize(p)}</span>
                      <span className="text-slate-500">{formatNumber(n)}</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-100">
                      <div
                        className={p === "HIGH" ? "h-2.5 rounded-full bg-emerald-500" : p === "MEDIUM" ? "h-2.5 rounded-full bg-amber-400" : "h-2.5 rounded-full bg-slate-400"}
                        style={{ width: `${(n / priorityMax) * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <p className="text-xs text-slate-500">High = phone and email, Medium = phone only, Low = no phone yet.</p>
            </div>
          )}
        </Card>

        <Card title="Leads by status">
          {!d ? <Skeleton className="h-24" /> : Object.keys(d.leads_by_status).length === 0 ? (
            <p className="text-sm text-slate-500">No leads yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {Object.entries(d.leads_by_status).sort((a, b) => b[1] - a[1]).map(([s, n]) => (
                <Row key={s} label={<StatusBadge value={s} />} value={formatNumber(n)} />
              ))}
            </div>
          )}
        </Card>

        <Card title="Run statistics">
          {!d ? <Skeleton className="h-24" /> : (
            <div className="divide-y divide-slate-100">
              <Row label="Total runs" value={formatNumber(d.executions.total)} />
              <Row label="Success" value={formatNumber(d.executions.success)} />
              <Row label="Partial" value={formatNumber(d.executions.partial)} />
              <Row label="Failed" value={formatNumber(d.executions.failed)} />
              <Row label="Running" value={formatNumber(d.executions.running)} />
            </div>
          )}
        </Card>

        <Card title="Latest run" className="lg:col-span-2" action={<Link to="/executions" className="text-xs font-medium text-indigo-600 hover:underline">All runs</Link>}>
          {!d ? <Skeleton className="h-32" /> : !latest ? (
            <p className="text-sm text-slate-500">No runs yet. Add a search on the Search Configuration page, then press Run now.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <ExecutionBadge value={latest.execution_status} />
                <span className="text-sm font-medium text-slate-800">{latest.category || "—"}</span>
                <span className="text-sm text-slate-500">· {latest.location || "—"}</span>
              </div>
              <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                <Row label="Started" value={formatDate(latest.execution_start)} />
                <Row label="Ended" value={formatDate(latest.execution_end)} />
                <Row label="Processed" value={formatNumber(latest.total_processed)} />
                <Row label="New leads" value={formatNumber(latest.new_leads_inserted)} />
                <Row label="Sent to review" value={formatNumber(latest.review_required)} />
                <Row label="Websites found" value={formatNumber(latest.websites_found)} />
                <Row label="Duplicates skipped" value={formatNumber(latest.duplicates_skipped)} />
                <Row label="Failed records" value={formatNumber(latest.failed_records)} />
              </div>
              {latest.error_message && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{latest.error_message}</p>}
            </div>
          )}
        </Card>

        <Card title="Automation" action={<Link to="/settings" className="text-xs font-medium text-indigo-600 hover:underline">Settings</Link>}>
          {!auto ? <Skeleton className="h-32" /> : (
            <div className="space-y-3">
              <div className="divide-y divide-slate-100">
                <Row label="Status" value={auto.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>} />
                <Row label="Schedule" value={SCHEDULE_LABELS[auto.schedule] ?? humanize(auto.schedule)} />
                <Row label="Credits used today" value={`${formatNumber(auto.credits_used_today)} of ${settings.data ? formatNumber(settings.data.daily_credit_budget) : "…"}`} />
                <Row label="Job in progress" value={auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} processed` : "None"} />
              </div>
              {auto.job_in_progress?.note && <p className="text-xs text-amber-700">{auto.job_in_progress.note}</p>}
              <Button variant="primary" className="w-full" icon={<Play className="h-4 w-4" />} loading={runNow.isPending} onClick={() => runNow.mutate()}>
                Run now
              </Button>
            </div>
          )}
        </Card>
      </div>

      {(q.isPending || d?.reports) && <ReportsSection r={d?.reports} />}
    </>
  );
}
