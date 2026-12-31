import { Suspense, lazy, useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { api } from "../lib/api";
import { formatNumber, todayYmd } from "../lib/format";
import { Dialog, Skeleton } from "./ui";
import { useTeamFollowAlerts } from "./TeamParts";

/** Administrators: who found how many leads today, and the team's follow-ups, at a glance (Overview, beside the daily card). */

type Today = { summary: { total: number }; people: { email: string; name: string; counts: number[]; total: number }[] };

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

const UserPerformancePanel = lazy(() => import("./analytics/PerformancePanel"));

/** Starts the team card's request at once, with the same key the card will use. */
export function warmPulse(qc: QueryClient) {
  const t = todayYmd();
  void qc.prefetchQuery({
    queryKey: ["daily-leads", t, t, false, "pulse"], staleTime: 60_000,
    queryFn: () => api<Today>("getDailyLeadGeneration", { start_date: t, end_date: t, compare: false }),
  });
}

export default function TeamPulse() {
  const [open, setOpen] = useState(false);
  const t = todayYmd();
  const q = useQuery({
    queryKey: ["daily-leads", t, t, false, "pulse"], staleTime: 60_000, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true,
    queryFn: () => api<Today>("getDailyLeadGeneration", { start_date: t, end_date: t, compare: false }),
  });
  const alerts = useTeamFollowAlerts(true);
  const rows = (q.data?.people ?? []).map((p) => ({ ...p, today: p.counts[0] ?? 0 })).filter((p) => p.today > 0).sort((a, b) => b.today - a.today);
  const max = Math.max(1, ...rows.map((r) => r.today));
  const missed = alerts.data?.missed_count ?? 0, due = alerts.data?.due_today_count ?? 0;

  return (
    <section id="team-pulse" aria-label="Team today" className="anim-card relative flex min-h-[10rem] flex-1 flex-col overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-4 text-white shadow-card">
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gold-400/10 blur-2xl" />
      <header className="relative mb-2 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[13px] font-medium text-white/90">
            <span aria-hidden className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full rounded-full bg-gold-400 opacity-60 motion-safe:animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-gold-400" /></span>
            Team Today
          </div>
          <div className="mt-0.5 text-[11px] text-white/65">Leads found so far, by person</div>
        </div>
        <div className="text-right">
          <div className="tabular text-3xl font-semibold leading-none tracking-tight text-gold-200">{q.data ? formatNumber(q.data.summary.total) : "—"}</div>
          <div className="text-[11px] text-white/65">Today</div>
        </div>
      </header>

      <div className="relative min-h-0 flex-1 space-y-0.5">
        {q.isError ? <p className="text-xs text-white/60">Could not load today's discoveries.</p>
          : !q.data ? <><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-4/5" /></>
          : !rows.length ? <p className="py-3 text-sm text-white/60">No discoveries yet today.</p>
          : rows.slice(0, 5).map((r, i) => (
            <div key={r.email || "none"} className="flex items-center gap-2.5">
              <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[9px] font-semibold text-gold-200">{initials(r.name)}</span>
              <span className="w-24 shrink-0 truncate text-[13px] text-white/85" title={r.name}>{r.name}</span>
              <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10">
                <span className="block h-full origin-left rounded-full motion-safe:animate-[anim-bar_700ms_var(--ease-soft)_both]" style={{ width: `${(r.today / max) * 100}%`, background: i === 0 ? "var(--color-gold-400)" : "rgba(255,255,255,0.55)", animationDelay: `${i * 80}ms` }} />
              </span>
              <span className="tabular w-8 text-right text-[13px] font-semibold text-white">{r.today}</span>
            </div>
          ))}
        {rows.length > 5 && <p className="text-[11px] text-white/40">+{rows.length - 5} more</p>}
      </div>

      <footer className="relative mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-white/10 pt-2 text-xs">
        <span className="text-white/60">Follow-Ups Due Today <b className="tabular ml-1 font-semibold text-white">{alerts.data ? due : "—"}</b></span>
        <span className="text-white/60">Missed <b className={`tabular ml-1 font-semibold ${missed ? "text-danger-300" : "text-white"}`}>{alerts.data ? missed : "—"}</b></span>
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="ml-auto inline-flex items-center gap-0.5 font-medium text-gold-200 hover:text-gold-400">Team Activity <ArrowUpRight className="h-3.5 w-3.5" /></button>
      </footer>
      <Dialog open={open} onClose={() => setOpen(false)} size="xl" title="User Performance" description="How each team member is doing. Click a person for their details.">
        {open && <div className="card-dark relative min-h-full rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-4 text-white"><Suspense fallback={<Skeleton className="h-48 w-full" />}><UserPerformancePanel /></Suspense></div>}
      </Dialog>
    </section>
  );
}
