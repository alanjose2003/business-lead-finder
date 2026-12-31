import { DEFAULT_LEAD_STATUSES } from "../lib/queries";
import { CalendarClock, CalendarX } from "lucide-react";
import clsx from "clsx";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { useCountUp } from "./DailyLeadsCard";
import { formatDay, formatNumber, humanize } from "../lib/format";
import type { OpenFollowUp, Overview } from "../lib/types";
import { Card, Skeleton, darkCardClass, focusRing } from "./ui";

/** The company user's lead pipeline: their leads counted by status; a row opens those leads. It stretches to fill the column. */

export function LeadStatusCard({ counts, onPick }: { counts: Record<string, number> | undefined; onPick: (status: string) => void }) {
  // Follow-ups have their own cards above, so they are not repeated here.
  const names = counts ? Array.from(new Set([...DEFAULT_LEAD_STATUSES, ...Object.keys(counts)])).filter((k) => k !== "(blank)" && k !== "FOLLOW_UP") : [];
  const total = names.reduce((a, n) => a + (counts?.[n] ?? 0), 0);
  return (
    <Card dark title="Lead Pipeline" className="flex flex-1 flex-col [&>div]:flex [&>div]:flex-1 [&>div]:flex-col" action={counts && <span className="tabular text-xs text-ink-500">{formatNumber(total)} leads</span>}>
      {!counts ? <Skeleton className="h-36" /> : (
        <ul className="flex flex-1 flex-col justify-around gap-0.5">
          {names.map((n) => {
            const v = counts[n] ?? 0;
            return (
              <li key={n}>
                <button type="button" onClick={() => onPick(n)} aria-haspopup="dialog" aria-label={`${humanize(n)}: ${formatNumber(v)}. Open the list.`}
                  className={`group grid w-full cursor-pointer grid-cols-[7.5rem_1fr_2.5rem] items-center gap-2 rounded-control px-1.5 py-1 text-left text-[12.5px] transition-colors hover:bg-white/10 ${focusRing}`}>
                <span className="truncate text-ink-600 group-hover:text-gold-200">{humanize(n)}</span>
                <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-success-300" style={{ width: `${total ? (v / total) * 100 : 0}%` }} /></span>
                <span className="tabular text-right font-semibold text-ink-800">{formatNumber(v)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export type FollowKind = "due" | "missed";
export const FOLLOW_TITLE: Record<FollowKind, string> = { due: "Follow-ups", missed: "Missed Follow-ups" };

/** "due" = today or later; "missed" = the date has passed. */
export const followItems = (f: NonNullable<Overview["follow_ups"]>, kind: FollowKind): OpenFollowUp[] =>
  f.items.filter((i) => (kind === "missed" ? i.follow_up_date < f.today : i.follow_up_date >= f.today));

/** One figure in the dashboard's top row. All six are the same shape; the whole tile opens its list. */
export function KpiTile({ title, hint, icon, value, alert = false, onOpen }: {
  title: string; hint: string; icon: ReactNode; value: number | undefined; alert?: boolean; onOpen: () => void;
}) {
  const shown = useCountUp(value);
  const text = value === undefined ? "not available" : formatNumber(value);
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`${title}: ${text}. ${alert ? "Needs attention. " : ""}Open the list.`}
      className={clsx(darkCardClass, "flex min-w-0 cursor-pointer flex-col px-3.5 py-2.5 text-left transition-colors hover:border-gold-400", focusRing, alert && "!border-danger-400")}>
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-ink-600">{title}</span>
        <span className={clsx("relative flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-white/10", alert ? "text-danger-300" : "text-gold-200")}>
          {icon}
          {alert && (
            <span aria-hidden className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
              <span className="absolute inset-0 rounded-full bg-danger-400 opacity-75 motion-safe:animate-ping" />
              <span className="relative h-2.5 w-2.5 rounded-full bg-red-500" />
            </span>
          )}
        </span>
      </span>
      <span className="tabular text-2xl font-semibold leading-8 tracking-tight text-gold-200">{value === undefined ? "–" : formatNumber(shown)}</span>
      <span className={clsx("truncate text-[11px]", alert ? "text-danger-300" : "text-ink-500")}>{hint}</span>
    </button>
  );
}

/** The two follow-up tiles. A red dot: something is due today, or has been missed. */
export function FollowUpCards({ data, onOpen }: { data: Overview["follow_ups"]; onOpen: (kind: FollowKind) => void }) {
  return (
    <>
      {(["due", "missed"] as const).map((kind) => {
        const items = data ? followItems(data, kind) : [];
        const today = data ? items.filter((i) => i.follow_up_date === data.today).length : 0;
        const hint = !data ? "Not available yet" : kind === "missed" ? (items.length ? "Past their date" : "Nothing missed") : today ? `${formatNumber(today)} due today` : "None due today";
        const Icon = kind === "missed" ? CalendarX : CalendarClock;
        return <KpiTile key={kind} title={kind === "missed" ? "Missed" : FOLLOW_TITLE[kind]} hint={hint} icon={<Icon className="h-4 w-4" />}
          value={data ? items.length : undefined} alert={kind === "missed" ? items.length > 0 : today > 0} onOpen={() => onOpen(kind)} />;
      })}
    </>
  );
}

/** The follow-ups behind a card; a row opens the lead. */
export function FollowUpRows({ data, kind }: { data: Overview["follow_ups"]; kind: FollowKind }) {
  if (!data) return <p className="py-10 text-center text-sm text-ink-500">Publish the latest Apps Script to see follow-ups here.</p>;
  const items = followItems(data, kind);
  if (!items.length) return <p className="py-10 text-center text-sm text-ink-500">{kind === "missed" ? "No missed follow-ups." : "No follow-ups scheduled."}</p>;
  return (
    <ul className="card-dark space-y-2 rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-3 text-white">
      {items.map((i) => (
        <li key={i.business_id}>
          <Link to={`/leads?lead=${encodeURIComponent(i.business_id)}`}
            className={clsx("flex flex-wrap items-center gap-x-4 gap-y-1 rounded-control border border-ink-100 px-3 py-2 transition-colors hover:border-gold-400", focusRing)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-ink-900">{i.business_name || "—"}</span>
              <span className="block truncate text-xs text-ink-500">{[i.category, i.phone].filter(Boolean).join(" · ") || "—"}</span>
              {i.remarks && <span className="mt-0.5 block whitespace-pre-line text-[13px] text-ink-700">{i.remarks}</span>}
            </span>
            <span className={clsx("text-xs font-semibold", i.follow_up_date <= data.today ? "text-danger-300" : "text-ink-600")}>
              {i.follow_up_date === data.today ? "Today" : formatDay(i.follow_up_date)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
