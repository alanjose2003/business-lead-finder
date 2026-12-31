import type { ReactNode } from "react";
import { AlarmClock, ListTodo, TrendingUp, UserPlus, type LucideIcon } from "lucide-react";
import clsx from "clsx";
import { MAX_DAYS, PERIODS, dayBack, type Period } from "../../lib/panel";
import type { UserPerformance } from "../../lib/parent";
import { useParentPanel } from "../../components/ParentLayout";
import UserChart from "../../components/UserChart";
import { Card, ErrorState, Input } from "../../components/ui";

export default function ParentOverview() {
  const { overview, data, error, retry, updating, period, setPeriod, custom, setCustom, valid } = useParentPanel();
  // the parent company's own row: this page is about it
  const own = overview.companies.find(c => c.is_parent);
  const found = data?.leads?.series[0];
  const f = data?.followUps;

  return (
    // as tall as the company list beside it: the bottom row takes whatever the cards leave
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-7.6rem)]">
      <h1 className="sr-only">Overview</h1>
      <section aria-label={`${own?.display_name ?? "Creztio"} figures for the chosen period`} className="flex min-h-0 flex-1 flex-col rounded-card border border-gold-400/50 bg-forest-950/35 shadow-pop">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/25 px-4 py-2.5">
        <h2 className="truncate text-base font-semibold text-white">{own?.display_name ?? "Company"} Performance</h2>
        {/* all time: the period buttons do not change it */}
        <p className="mr-auto flex items-center gap-1.5 whitespace-nowrap rounded-full border border-gold-400/40 bg-forest-950 px-3 py-1 text-xs text-white/75">
          <TrendingUp aria-hidden className="h-3.5 w-3.5 text-gold-400" />
          Total Leads <b className="tabular text-sm text-gold-200">{own?.converted_leads ?? "–"}</b>
          <span className="max-sm:hidden">{own && (own.converted_leads === undefined ? "Publish the latest Apps Script" : `converted, from ${own.total_leads} found (all time)`)}</span>
        </p>
        {period === "custom" && (
          <span className="order-last flex flex-wrap items-center gap-1.5 text-xs text-white [&>input]:!h-8 [&>input]:!w-36">
            {!valid && <span role="alert" className="text-gold-200">Choose a range of up to {MAX_DAYS} days.</span>}
            <Input type="date" aria-label="From" value={custom.start} max={custom.end} onChange={e => setCustom({ ...custom, start: e.target.value })} className="text-xs" />
            to
            <Input type="date" aria-label="To" value={custom.end} min={custom.start} max={dayBack(0)} onChange={e => setCustom({ ...custom, end: e.target.value })} className="text-xs" />
          </span>
        )}
        <div role="group" aria-label="Period" className="flex gap-0.5 rounded-full border border-gold-400/40 bg-forest-950 p-0.5">
          {(Object.keys(PERIODS) as Period[]).map(key => (
            <button key={key} type="button" aria-pressed={key === period} onClick={() => setPeriod(key)}
              className={clsx("rounded-full px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-gold-400", key === period ? "bg-gradient-to-b from-gold-200 to-gold-400 text-forest-950" : "text-white/75 hover:text-white")}>
              {PERIODS[key]}
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="p-3"><ErrorState error={error} onRetry={retry} /></div> : (
      <div aria-busy={updating} className={clsx("flex min-h-0 flex-1 flex-col gap-3 p-3 transition-opacity duration-200", updating && "opacity-50")}>
      <div className="grid shrink-0 grid-cols-3 gap-3">
        <Stat label="New Leads" icon={UserPlus} value={found?.converted ?? "–"}
          hint={found && (found.converted === undefined ? "Publish the latest Apps Script" : `Converted, from ${found.total} found`)} />
        <Stat label="Open Follow-Ups" icon={ListTodo} value={f ? f.upcoming + f.due_today + f.missed + f.rescheduled : "–"} />
        <Stat label="Missed Follow-Ups" icon={AlarmClock} value={f?.missed ?? "–"} alert />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <UserChart data={data?.users} />
        <TopUsers data={data?.users} />
      </div>
      </div>
      )}
      </section>
    </div>
  );
}

const PANEL = "flex min-h-[9rem] flex-col xl:min-h-0 [&>div]:min-h-0 [&>div]:flex-1 [&>div]:overflow-y-auto";
const Note = ({ children }: { children: ReactNode }) => <p className="py-3 text-center text-xs text-ink-500">{children}</p>;

/** The period's users: most converted leads first, then most follow-ups done. Same data as the graph. */
function TopUsers({ data }: { data?: UserPerformance }) {
  const sum = (v: number[] = []) => v.reduce((a, b) => a + b, 0);
  const rows = (data?.series ?? []).map(u => ({ id: u.company_id, name: u.name, done: sum(u.follow_ups), converted: u.converted ?? 0 })).sort((a, b) => b.converted - a.converted || b.done - a.done);
  const max = Math.max(1, ...rows.map(r => r.converted));
  return (
    <Card compact title="Top Users" className={PANEL}>
      {!rows.length ? <Note>No users yet.</Note> : (
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.id} className="text-xs">
              <div className="flex items-baseline gap-2">
                <span className="w-4 shrink-0 text-ink-400">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                <span className="tabular font-semibold text-gold-200">{r.converted} converted</span>
              </div>
              <div className="ml-6 mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="anim-grow h-full origin-left rounded-full bg-gradient-to-r from-gold-500 to-gold-200" style={{ width: `${(r.converted / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const Label = ({ children, icon: Icon }: { children: ReactNode; icon: LucideIcon }) => (
  <div className="flex items-start gap-1.5 text-[12px] font-semibold leading-tight text-ink-500">
    <Icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-gold-400" />{children}
  </div>
);

function Stat({ label, icon, value, hint, alert = false }: { label: string; icon: LucideIcon; value: number | string; hint?: string; /** draw attention when above zero */ alert?: boolean }) {
  return (
    <Card compact className="h-20 max-sm:h-28 [&>div]:h-full">
      <div className="flex h-full flex-col justify-between">
        <Label icon={icon}>{label}</Label>
        <div className={clsx("flex flex-wrap items-end gap-x-2 gap-y-0.5", alert && Number(value) > 0 ? "text-danger-300" : undefined)}>
          <div className="tabular text-[28px] font-semibold leading-none tracking-tight">{value}</div>
          {hint && <span className="truncate text-[10.5px] leading-none text-ink-400 max-sm:hidden">{hint}</span>}
        </div>
      </div>
    </Card>
  );
}
