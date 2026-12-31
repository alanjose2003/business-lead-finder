import { useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CalendarCheck, CalendarClock, CalendarX, Search, Sparkles, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { formatDay } from "../lib/format";
import { Card, Dialog, EmptyState, ErrorState, Skeleton } from "./ui";

/** Administrators: the latest finds and follow-up changes across the team (Overview). */

type Ev = { type: string; at: string; person_email: string; person_name: string; count?: number; title: string; detail: string; lead_id: string };

const ICON: Record<string, { icon: LucideIcon; tone: string }> = {
  leads_found: { icon: Search, tone: "bg-gold-200/50 text-gold-600" },
  followup_created: { icon: Sparkles, tone: "bg-forest-50 text-forest-700" },
  followup_completed: { icon: CalendarCheck, tone: "bg-success-50 text-success-700" },
  followup_rescheduled: { icon: CalendarClock, tone: "bg-warning-50 text-warning-700" },
  followup_cancelled: { icon: CalendarX, tone: "bg-ink-100 text-ink-500" },
};

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return `${Math.floor(s / 86400)} days ago`;
}

function sentence(e: Ev): { who: string; text: string; what: string } {
  const who = e.person_name || "Someone";
  switch (e.type) {
    case "leads_found": return { who, text: `found ${e.count} lead${e.count === 1 ? "" : "s"}`, what: [e.title, e.detail].filter(Boolean).join(" · ") };
    case "followup_created": return { who, text: "set a follow-up for", what: e.title };
    case "followup_completed": return { who, text: "completed the follow-up for", what: e.title };
    case "followup_rescheduled": return { who, text: "moved the follow-up for", what: `${e.title}${e.detail ? ` to ${formatDay(e.detail)}` : ""}` };
    default: return { who, text: "cancelled the follow-up for", what: e.title };
  }
}

/** Starts the feed's request at once, with the same key the card will use. */
export function warmFeed(qc: QueryClient) {
  void qc.prefetchQuery({ queryKey: ["team-feed"], staleTime: 60_000, queryFn: () => api<{ events: Ev[] }>("getTeamActivityFeed", { limit: 25 }) });
}

export default function ActivityFeed() {
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: ["team-feed"], queryFn: () => api<{ events: Ev[] }>("getTeamActivityFeed", { limit: 25 }), staleTime: 60_000, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });
  const events = q.data?.events ?? [];
  const shown = events;
  const list = (rows: Ev[], onNav?: () => void) => (
    <ul className="divide-y divide-ink-100">
      {rows.map((e, i) => {
        const { icon: Icon, tone } = ICON[e.type] ?? ICON.leads_found;
        const s = sentence(e);
        const line = (<><b className="font-semibold text-ink-900">{s.who}</b> <span className="text-ink-600">{s.text}</span> <span className="font-medium text-ink-800">{s.what}</span></>);
        return (
          <li key={`${e.type}-${e.at}-${i}`} className="flex items-center gap-3 py-1.5">
            <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${tone}`}><Icon className="h-3.5 w-3.5" /></span>
            <span className={onNav ? "min-w-0 flex-1 text-[13px]" : "min-w-0 flex-1 truncate text-[13px]"}>{e.lead_id ? <Link to={`/leads?lead=${encodeURIComponent(e.lead_id)}`} onClick={onNav} className="hover:underline">{line}</Link> : line}</span>
            <time dateTime={e.at} title={new Date(e.at).toLocaleString("en-IN")} className="shrink-0 text-[11px] text-ink-400">{ago(e.at)}</time>
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
    <Card dark title="Recent Activity" compact className="mb-4" action={events.length > 6 ? <button type="button" onClick={() => setAll(true)} className="text-xs font-medium text-brand-600 hover:underline">{`Show all ${events.length}`}</button> : undefined}>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <Skeleton className="h-28 w-full" /> : !events.length ? (
        <EmptyState title="No Activity Yet" message="Finds and follow-up changes appear here as your team works." />
      ) : (
        list(shown)
      )}
    </Card>
    <Dialog open={all} onClose={() => setAll(false)} title="Recent Activity" description={`${events.length} latest events across the team`} size="lg"><div className="card-dark relative min-h-full rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-4 text-white">{list(events, () => setAll(false))}</div></Dialog>
    </>
  );
}
