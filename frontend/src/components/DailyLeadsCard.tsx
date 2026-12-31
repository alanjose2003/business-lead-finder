import { useEffect, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { BarChart3, LineChart as LineIcon, RefreshCw, Users as UsersIcon } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { usePersistedState } from "../lib/hooks";
import { formatDay, formatNumber, todayYmd } from "../lib/format";
import { SERIES_COLORS, bucketLabel, colorMap } from "../lib/analytics";
import { Dialog, ErrorState, Input, Select, Skeleton, focusRing } from "./ui";
import type { OverviewFilters } from "../lib/types";
import { Legend, TipRow, TipTitle, useTip, useWidth } from "./analytics/charts";

/** The Overview's daily graph, from getDailyLeadGeneration. Administrators: leads found per day. Everyone else: their converted leads, as a line. */

type Daily = {
  period: { start_date: string; end_date: string; days: number; timezone: string; previous: { start_date: string; end_date: string; total: number } | null };
  summary: { total: number; daily_average: number; growth: { kind: "percent" | "new" | "none"; value: number | null } | null; today: number; best_day: { date: string; count: number } | null };
  series: { date: string; total: number; qualified: number; reviewRequired: number; previousPeriod: number | null; previousDate: string }[];
  people: { email: string; name: string; counts: number[]; total: number }[];
  /** Missing on a backend that cannot count converted leads yet. */
  metric?: "found" | "converted";
  /** True when the Overview filter was applied to these numbers. */
  filtered?: boolean;
  scope: string; attribution_coverage?: { attributed: number; unattributed: number }; users?: { email: string; name: string }[];
};

const RANGES: [string, string][] = [
  ["today", "Today"], ["yesterday", "Yesterday"], ["last7", "Last 7 Days"], ["last14", "Last 14 Days"], ["last30", "Last 30 Days"],
  ["last90", "Last 90 Days"], ["thismonth", "This Month"], ["lastmonth", "Last Month"], ["custom", "Custom Date Range"],
];
const MAX_DAYS = 400;

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const span = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

function resolve(range: string, from: string, to: string): { start: string; end: string } | { error: string } {
  const t = todayYmd();
  switch (range) {
    case "today": return { start: t, end: t };
    case "yesterday": return { start: addDays(t, -1), end: addDays(t, -1) };
    case "last7": return { start: addDays(t, -6), end: t };
    case "last14": return { start: addDays(t, -13), end: t };
    case "last30": return { start: addDays(t, -29), end: t };
    case "last90": return { start: addDays(t, -89), end: t };
    case "thismonth": return { start: `${t.slice(0, 8)}01`, end: t };
    case "lastmonth": { const last = addDays(`${t.slice(0, 8)}01`, -1); return { start: `${last.slice(0, 8)}01`, end: last }; }
    default:
      if (!from || !to) return { error: "Choose both dates." };
      if (to < from) return { error: "The end date cannot be before the start date." };
      if (span(from, to) > MAX_DAYS) return { error: `Choose at most ${MAX_DAYS} days.` };
      return { start: from, end: to };
  }
}

const GREEN = "var(--color-forest-600)";
const GOLD = "var(--color-gold-500)";

/** A smooth path through the points that never dips below or above its neighbours (no overshoot). */
function smooth(pts: [number, number][]): string {
  if (!pts.length) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const mx = (x0 + x1) / 2; d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`; }
  return d;
}

function Chart({ data, mode, compare, who }: { data: Daily; mode: "line" | "area" | "bar"; compare: boolean; who: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  // The line graph on the page takes whatever height its panel has to give.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = ref.current; if (!el || mode !== "line") return;
    const ro = new ResizeObserver(() => setRoom(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, ref]);
  const gid = useId().replace(/:/g, "");
  const s = data.series, n = s.length;
  const H = mode === "line" ? Math.max(room, 140) : w < 520 ? 190 : 240, L = 34, R = 10, T = 12, B = 24;
  const showPrev = compare && s.some((p) => p.previousPeriod !== null);
  const rawMax = Math.max(1, ...s.map((p) => p.total), ...(showPrev ? s.map((p) => p.previousPeriod ?? 0) : []));
  const pow = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = rawMax <= 4 ? 4 : ([1, 2, 2.5, 5, 10].map((m) => m * pow).find((v) => v >= rawMax) ?? rawMax);
  const ticks = [0, 1, 2, 3, 4].map((i) => (max * i) / 4);
  const iw = Math.max(0, w - L - R), ih = H - T - B;
  const band = iw / Math.max(n, 1);
  const converted = mode === "line";
  const main = converted ? "var(--color-gold-200)" : GREEN;   // the user's line wears the daily card's gold
  const barMode = mode === "bar" || (n === 1 && !converted);
  const x = (i: number) => (barMode ? L + band * i + band / 2 : n <= 1 ? L + iw / 2 : L + (i * iw) / (n - 1));
  const y = (v: number) => T + (1 - v / max) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62))));
  const cur = s.map((p, i) => [x(i), y(p.total)] as [number, number]);
  // Company users' line: it draws itself from left to right, the days appear as it passes, and the latest one pulses.
  // The key follows the numbers, so it plays again when they change (not when the window is resized).
  const drawKey = converted ? `${data.period.start_date} ${s.map((p) => `${p.total},${p.previousPeriod}`).join(" ")}` : "line";
  const after = (ms: number) => (converted ? { className: "anim-fade", style: { animationDelay: `${ms}ms` } } : {});
  const prev = showPrev ? s.map((p, i) => [x(i), y(p.previousPeriod ?? 0)] as [number, number]) : [];
  const bw = Math.max(3, Math.min(30, band * (showPrev ? 0.34 : 0.55)));

  const point = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, barMode ? Math.floor(((e.clientX - r.left) / Math.max(iw, 1)) * n) : Math.round(((e.clientX - r.left) / Math.max(iw, 1)) * (n - 1))));
    setHover(i);
    const p = s[i];
    tip.show(
      <>
        <TipTitle>{new Date(`${p.date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</TipTitle>
        {who && <div className="mb-1 truncate text-ink-500">{who}</div>}
        <TipRow label={converted ? "Converted Leads" : "Total Leads"} value={formatNumber(p.total)} color={main} />
        {!converted && <TipRow label="Qualified" value={formatNumber(p.qualified)} />}
        {!converted && <TipRow label="Review Required" value={formatNumber(p.reviewRequired)} />}
        {showPrev && <div className="mt-1 border-t border-ink-100 pt-1"><TipRow label="Previous Period" value={formatNumber(p.previousPeriod ?? 0)} color="var(--color-gold-500)" /></div>}
      </>,
    )(e);
  };

  return (
    <div ref={ref} className={converted ? "relative min-h-[190px] w-full flex-1 xl:min-h-[140px]" : "w-full"}>
      <svg width={w} height={H} role="img" aria-label={`${converted ? "Converted leads" : "Leads generated"} per day, ${formatDay(data.period.start_date)} to ${formatDay(data.period.end_date)}: ${formatNumber(data.summary.total)} in total`} className={clsx("block touch-pan-y", converted && "absolute inset-x-0 top-0")}>
        <defs><linearGradient id={`dl${gid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={converted ? "var(--color-gold-400)" : GREEN} stopOpacity="0.28" /><stop offset="100%" stopColor={converted ? "var(--color-gold-400)" : GREEN} stopOpacity="0.02" /></linearGradient>{converted && <GoldStroke id={`gs${gid}`} from={L} to={w - R} />}</defs>
        {ticks.map((t) => (<g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke="var(--color-ink-100)" /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-ink-400)">{formatNumber(t)}</text></g>))}
        {s.map((p, i) => i % every === 0 && <text key={p.date} x={x(i)} y={H - 7} textAnchor={!barMode && i === n - 1 && n > 1 ? "end" : "middle"} fontSize="10" fill="var(--color-ink-500)">{bucketLabel("day", p.date)}</text>)}
        {barMode ? s.map((p, i) => (
          <g key={p.date} opacity={hover === null || hover === i ? 1 : 0.6}>
            {showPrev ? (<>
              <rect x={x(i) - bw - 1} y={y(p.previousPeriod ?? 0)} width={bw} height={Math.max(0, y(0) - y(p.previousPeriod ?? 0))} rx="3" fill={GOLD} />
              <rect x={x(i) + 1} y={y(p.total)} width={bw} height={Math.max(0, y(0) - y(p.total))} rx="3" fill={GREEN} />
            </>) : <rect x={x(i) - bw / 2} y={y(p.total)} width={bw} height={Math.max(0, y(0) - y(p.total))} rx="3" fill={GREEN} />}
          </g>
        )) : (<g key={drawKey}>
          {showPrev && <path {...after(500)} d={smooth(prev)} fill="none" stroke={converted ? "rgb(255 255 255 / 0.35)" : GOLD} strokeWidth="1.5" strokeDasharray="5 4" strokeLinecap="round" />}
          <path {...after(700)} d={`${smooth(cur)} L${x(n - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#dl${gid})`} />
          <path d={smooth(cur)} fill="none" stroke={converted ? `url(#gs${gid})` : main} strokeWidth="2.2" strokeLinecap="round" pathLength={converted ? 1 : undefined} className={converted ? "anim-draw" : undefined} style={converted ? GLOW : undefined} />
          {n <= 45 && cur.map(([cx, cy], i) => <circle key={i} {...after(300 + Math.round((i / Math.max(n - 1, 1)) * 1000))} cx={cx} cy={cy} r={hover === i ? 4.5 : 2.6} fill={main} stroke={converted ? "none" : "#fff"} strokeWidth="1.5" />)}
          {converted && <circle cx={cur[n - 1][0]} cy={cur[n - 1][1]} r="3.5" fill="none" stroke={main} strokeWidth="1.2" className="anim-ring pointer-events-none" />}
        </g>)}
        {hover !== null && !barMode && <line x1={x(hover)} x2={x(hover)} y1={T} y2={y(0)} stroke="var(--color-ink-300)" strokeDasharray="3 3" />}
        <rect x={L} y={T} width={iw} height={ih} fill="transparent" onPointerMove={point} onPointerDown={point} onPointerLeave={() => { setHover(null); tip.hide(); }} />
      </svg>
      {tip.node}
    </div>
  );
}

const PERSON_GREY = "#b9c0c2";
const personColors = (people: Daily["people"]) => { const m = colorMap(people.filter((p) => p.email)); return (e: string) => (e ? m[e] ?? SERIES_COLORS[0] : PERSON_GREY); };


/** Stacked columns per day, one colour per person. */
function UserStack({ data, hidden }: { data: Daily; hidden: Set<string> }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const color = personColors(data.people);
  const live = data.people.filter((p) => !hidden.has(p.email || "none"));
  const s = data.series, n = s.length;
  const H = w < 520 ? 210 : 270, L = 34, R = 10, T = 12, B = 24;
  const sums = s.map((_, i) => live.reduce((a, p) => a + (p.counts[i] ?? 0), 0));
  const rawMax = Math.max(1, ...sums);
  const pow = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = rawMax <= 4 ? 4 : ([1, 2, 2.5, 5, 10].map((m) => m * pow).find((v) => v >= rawMax) ?? rawMax);
  const iw = Math.max(0, w - L - R), ih = H - T - B, band = iw / Math.max(n, 1);
  const bw = Math.max(4, Math.min(38, band * 0.62));
  const y = (v: number) => T + (1 - v / max) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62))));
  const point = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / Math.max(iw, 1)) * n)));
    setHover(i);
    tip.show(<>
      <TipTitle>{new Date(`${s[i].date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</TipTitle>
      {live.filter((p) => (p.counts[i] ?? 0) > 0).map((p) => <TipRow key={p.email || "none"} label={p.name} value={p.counts[i]} color={color(p.email)} />)}
      <div className="mt-1 border-t border-ink-100 pt-1"><TipRow label="Total" value={formatNumber(sums[i])} /></div>
    </>)(e);
  };
  return (
    <div ref={ref} className="w-full">
      <svg width={w} height={H} role="img" aria-label="Leads found per day, split by person" className="block touch-pan-y">
        {[0, 1, 2, 3, 4].map((k) => { const t = (max * k) / 4; return <g key={k}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke="var(--color-ink-100)" /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-ink-400)">{formatNumber(t)}</text></g>; })}
        {s.map((p, i) => i % every === 0 && <text key={p.date} x={L + band * i + band / 2} y={H - 7} textAnchor="middle" fontSize="10" fill="var(--color-ink-500)">{bucketLabel("day", p.date)}</text>)}
        {s.map((p, i) => {
          let acc = 0;
          const x = L + band * i + band / 2 - bw / 2;
          const segs = live.filter((q) => (q.counts[i] ?? 0) > 0);
          return (
            <g key={p.date} opacity={hover === null || hover === i ? 1 : 0.55}>
              {segs.map((q, k) => {
                const v = q.counts[i]; const y1 = y(acc + v), y0 = y(acc); acc += v;
                return <rect key={q.email || "none"} x={x} y={y1} width={bw} height={Math.max(1, y0 - y1 - (k < segs.length - 1 ? 1 : 0))} rx={k === segs.length - 1 ? 4 : 0} fill={color(q.email)} />;
              })}
            </g>
          );
        })}
        <rect x={L} y={T} width={iw} height={ih} fill="transparent" onPointerMove={point} onPointerDown={point} onPointerLeave={() => { setHover(null); tip.hide(); }} />
      </svg>
      {tip.node}
    </div>
  );
}

/** Each person's total for the period, with their colour and share. */
function PeopleSummary({ d, hidden, onToggle }: { d: Daily; hidden: Set<string>; onToggle: (id: string) => void }) {
  if (!d.people.length) return null;
  const color = personColors(d.people);
  const total = d.people.reduce((a, p) => a + p.total, 0) || 1;
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {d.people.map((p) => {
        const id = p.email || "none"; const off = hidden.has(id);
        const best = p.counts.reduce((b, v, i) => (v > b.v ? { v, i } : b), { v: 0, i: 0 });
        return (
          <button key={id} type="button" onClick={() => onToggle(id)} aria-pressed={!off}
            className={clsx("rounded-control border border-ink-100 bg-white px-3 py-2 text-left transition-opacity hover:border-ink-300", off && "opacity-45")}>
            <div className="flex items-center gap-2"><i aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color(p.email) }} /><span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-900">{p.name}</span><span className="tabular text-sm font-semibold text-ink-900">{formatNumber(p.total)}</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100"><span className="block h-full rounded-full" style={{ width: `${Math.round((p.total / total) * 100)}%`, background: color(p.email) }} /></div>
            <div className="mt-1 flex justify-between text-[11px] text-ink-500"><span>{Math.round((p.total / total) * 100)}% of leads</span><span>{best.v ? `best: ${formatDay(d.series[best.i].date)} · ${best.v}` : "No Leads"}</span></div>
          </button>
        );
      })}
    </div>
  );
}

function Growth({ g, dark = false }: { g: Daily["summary"]["growth"]; dark?: boolean }) {
  if (!g) return <span className={dark ? "text-white/40" : "text-ink-400"}>—</span>;
  if (g.kind === "new") return <span className={dark ? "text-gold-200" : "text-brand-700"}>New Activity</span>;
  if (g.kind === "none" || g.value === 0) return <span className={dark ? "text-white/50" : "text-ink-500"}>No Change</span>;
  const up = (g.value ?? 0) > 0;
  return <span className={up ? (dark ? "text-emerald-300" : "text-success-700") : (dark ? "text-danger-300" : "text-danger-600")}>{up ? "↑" : "↓"} {Math.abs(g.value ?? 0).toFixed(1)}%</span>;
}

const Metric = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0"><div className="text-[11px] text-ink-500">{label}</div><div className="tabular truncate text-lg font-semibold tracking-tight text-ink-900">{children}</div></div>
);



/** The card's gold line: the daily counts as one fine gold stroke over a soft glow, with a pulsing point on the latest day.
 *  While the numbers load, a thread of light travels along a calm line instead. */
function GoldLine({ values, loading }: { values: number[]; loading: boolean }) {
  const W = 240, H = 84, padX = 6, padT = 10, padB = 8;
  const n = values.length;
  const calm = loading || n === 0;
  const max = Math.max(1, ...values);
  const pts: [number, number][] = calm
    ? Array.from({ length: 9 }, (_, k) => [padX + (k * (W - 2 * padX)) / 8, H * 0.55 + Math.sin(k * 1.1) * 7])
    : values.map((v, k) => [n === 1 ? W / 2 : padX + (k * (W - 2 * padX)) / (n - 1), padT + (1 - v / max) * (H - padT - padB)]);
  const d = smooth(pts);
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-full w-full overflow-visible" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="gl-line" x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stopColor="var(--color-gold-600)" /><stop offset="60%" stopColor="var(--color-gold-400)" /><stop offset="100%" stopColor="var(--color-gold-200)" /></linearGradient>
        <linearGradient id="gl-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--color-gold-400)" stopOpacity="0.32" /><stop offset="100%" stopColor="var(--color-gold-400)" stopOpacity="0" /></linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((t) => <line key={t} x1="0" x2={W} y1={H * t} y2={H * t} stroke="white" strokeOpacity="0.06" />)}
      {!calm && <path className="anim-fade" style={{ animationDelay: "700ms" }} d={`${d} L${last[0]},${H} L${pts[0][0]},${H} Z`} fill="url(#gl-fill)" />}
      <path d={d} fill="none" stroke="url(#gl-line)" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" pathLength={calm ? undefined : 1}
        className={calm ? "anim-travel" : "anim-draw"} style={calm ? { opacity: 0.9 } : undefined} />
      {!calm && <>
        <circle cx={last[0]} cy={last[1]} r="3" fill="var(--color-gold-200)" className="anim-fade" style={{ animationDelay: "1100ms" }} />
        <circle cx={last[0]} cy={last[1]} r="3" fill="none" stroke="var(--color-gold-200)" strokeWidth="1" className="anim-ring" />
      </>}
    </svg>
  );
}

/** The gold of the daily card's line, running across the given width (also works for a perfectly flat line). */
const GoldStroke = ({ id, from, to }: { id: string; from: number; to: number }) => (
  <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={from} x2={to} y1="0" y2="0">
    <stop offset="0%" stopColor="var(--color-gold-600)" /><stop offset="60%" stopColor="var(--color-gold-400)" /><stop offset="100%" stopColor="var(--color-gold-200)" />
  </linearGradient>
);
const GLOW = { filter: "drop-shadow(0 0 6px rgb(216 189 130 / 0.45))" };

/** While the graph loads or updates, as on the daily card: a thread of gold light travels along a calm wave. */
export function WaveLoader({ className }: { className?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const H = 140, pad = 10;
  const d = smooth(Array.from({ length: 9 }, (_, k) => [pad + (k * (w - 2 * pad)) / 8, H * 0.52 + Math.sin(k * 1.1) * 20] as [number, number]));
  return (
    <div ref={ref} role="status" aria-label="Loading the graph" className={clsx("anim-fade relative w-full overflow-hidden", className)}>
      <div aria-hidden className="absolute inset-0 flex items-center">
        <svg width={w} height={H} className="block shrink-0" fill="none" strokeLinecap="round">
          <defs>
            <GoldStroke id={`wl${gid}`} from={0} to={w} />
            <linearGradient id={`wf${gid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--color-gold-400)" stopOpacity="0.16" /><stop offset="100%" stopColor="var(--color-gold-400)" stopOpacity="0" /></linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((t) => <line key={t} x1="0" x2={w} y1={H * t} y2={H * t} stroke="white" strokeOpacity="0.06" />)}
          <path d={`${d} L${w - pad},${H} L${pad},${H} Z`} fill={`url(#wf${gid})`} />
          <path d={d} stroke="var(--color-gold-400)" strokeOpacity="0.18" strokeWidth="2" />
          <path d={d} stroke={`url(#wl${gid})`} strokeWidth="2.4" pathLength={300} className="anim-travel" style={GLOW} />
        </svg>
      </div>
    </div>
  );
}

/** True while something is loading, and briefly after any change, so the wave is seen even when the answer is instant. */
function useWave(busy: boolean, key: string): boolean {
  const [on, setOn] = useState(true);
  const last = useRef(key);
  useEffect(() => {
    if (busy || last.current !== key) { last.current = key; setOn(true); }
    if (busy) return;
    const t = window.setTimeout(() => setOn(false), 800);
    return () => window.clearTimeout(t);
  }, [busy, key]);
  return on;
}

/** Counts up to the value when it first arrives (and again after a page refresh). No motion when the person prefers none. */
export function useCountUp(target: number | undefined): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (target === undefined) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (now: number) => { const p = Math.min(1, (now - t0) / 900); setV(Math.round(target * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return target === undefined ? 0 : v;
}


/** Day by day, person by person: what each user found. */
function PerUserTable({ d }: { d: Daily }) {
  const people = d.people;
  if (!people.length) return null;
  const rows = d.series.map((s, i) => ({ s, i })).reverse();
  return (
    <div className="mt-4">
      <h3 className="mb-1.5 text-[13px] font-semibold text-ink-800">Leads found by each user, per day</h3>
      <div className="max-h-72 overflow-auto rounded-control border border-ink-100">
        <table className="w-full min-w-max text-[13px]">
          <thead className="sticky top-0 bg-ink-50 text-[12px] text-ink-500">
            <tr>
              <th scope="col" className="px-3 py-2 text-left">Date</th>
              {people.map((p) => <th key={p.email || "none"} scope="col" className="max-w-32 truncate px-3 py-2 text-right" title={p.name}>{p.name}</th>)}
              {people.length > 1 && <th scope="col" className="px-3 py-2 text-right">Total</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map(({ s, i }) => (
              <tr key={s.date} className={clsx(s.total === 0 && "text-ink-400")}>
                <td className="whitespace-nowrap px-3 py-1.5 text-ink-700">{formatDay(s.date)}</td>
                {people.map((p) => <td key={p.email || "none"} className={clsx("tabular px-3 py-1.5 text-right", p.counts[i] > 0 && "font-medium text-ink-900")}>{p.counts[i]}</td>)}
                {people.length > 1 && <td className="tabular px-3 py-1.5 text-right font-semibold">{s.total}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 bg-ink-50 text-[13px] font-semibold">
            <tr><td className="px-3 py-2">Total</td>{people.map((p) => <td key={p.email || "none"} className="tabular px-3 py-2 text-right">{formatNumber(p.total)}</td>)}{people.length > 1 && <td className="tabular px-3 py-2 text-right">{formatNumber(d.summary.total)}</td>}</tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

const savedUi = <T,>(key: string, fallback: T): T => { try { const r = sessionStorage.getItem("blf_ui_" + key); return r === null ? fallback : (JSON.parse(r) as T); } catch { return fallback; } };
/** The filter fields that are set: what the graph sends so it shows the same leads as the cards. */
const activeFilters = (f?: Partial<OverviewFilters>) => Object.fromEntries(Object.entries(f ?? {}).filter(([, v]) => v));

/** Starts the graph's request at once (before sign-in is confirmed), with the same key the card will use. */
export function warmDaily(qc: QueryClient, admin: boolean, filters?: OverviewFilters) {
  const f = activeFilters(filters);
  const r = resolve(savedUi("overview.daily.range", "last7"), savedUi("overview.daily.from", ""), savedUi("overview.daily.to", ""));
  if (!("start" in r)) return;
  const compare = savedUi("overview.daily.compare", true);
  void qc.prefetchQuery({
    queryKey: ["daily-leads", r.start, r.end, compare, ...(admin ? [""] : ["converted", JSON.stringify(f)])], staleTime: 60_000,
    queryFn: () => api<Daily>("getDailyLeadGeneration", { start_date: r.start, end_date: r.end, compare, ...(admin ? { user: "" } : { metric: "converted", filters: f }) }),
  });
}

export default function DailyLeadsCard({ filters }: { /** company users: the Overview filter */ filters?: OverviewFilters }) {
  const { isAdmin } = useAuth();
  const f = activeFilters(filters);
  const filtering = Object.keys(f).length > 0;
  const [open, setOpen] = useState(false);
  const [range, setRange] = usePersistedState("overview.daily.range", "last7");
  const [from, setFrom] = usePersistedState("overview.daily.from", "");
  const [to, setTo] = usePersistedState("overview.daily.to", "");
  const [mode, setMode] = usePersistedState<"area" | "bar" | "users">("overview.daily.mode2", isAdmin ? "users" : "area");
  const [hiddenPeople, setHiddenPeople] = useState<Set<string>>(new Set());
  const [compare, setCompare] = usePersistedState("overview.daily.compare", true);
  const [user, setUser] = useState("");
  const r = useMemo(() => resolve(range, from, to), [range, from, to]);
  const ok = "start" in r;
  const q = useQuery({
    queryKey: ["daily-leads", ok ? r.start : "", ok ? r.end : "", compare, ...(isAdmin ? [user] : ["converted", JSON.stringify(f)])], enabled: ok, placeholderData: keepPreviousData, staleTime: 60_000,
    queryFn: () => api<Daily>("getDailyLeadGeneration", { start_date: (r as { start: string }).start, end_date: (r as { end: string }).end, compare, ...(isAdmin ? { user } : { metric: "converted", filters: f }) }),
  });
  // An older backend answers with the leads found: never show those as converted.
  const outdated = !isAdmin && !!q.data && !q.isPlaceholderData && (q.data.metric !== "converted" || (filtering && !q.data.filtered));
  const d = outdated ? undefined : q.data;
  // Company users: the wave covers the graph on first load, a new filter or range, and every refresh.
  const waving = useWave(q.isFetching, `${ok ? r.start + r.end : ""} ${compare} ${JSON.stringify(f)}`);
  const t = todayYmd();
  const who = isAdmin ? (user === "__none__" ? "Unattributed" : user ? (d?.users?.find((u) => u.email === user)?.name ?? user) : "All users") : "";
  const cov = d?.attribution_coverage;
  const shown = useCountUp(d?.summary.total);
  const rangeName = RANGES.find(([v]) => v === range)?.[1] ?? "";

  const toggleBtn = (m: "area" | "bar" | "users", label: string, icon: React.ReactNode) => (
    <button type="button" aria-pressed={mode === m} aria-label={label} title={label} onClick={() => setMode(m)}
      className={clsx("flex h-7 w-7 items-center justify-center rounded-control", mode === m ? "bg-forest-800 text-gold-200" : "text-ink-500 hover:bg-ink-100", focusRing)}>{icon}</button>
  );

  const body = (
        <div className={clsx("card-dark relative rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-4 text-white", isAdmin ? "min-h-full" : "flex h-full flex-col overflow-hidden")}>
        <div className={clsx("mb-3 flex flex-wrap items-center gap-1.5", !isAdmin && "-mx-4 -mt-4 border-b border-ink-100 px-4 py-2")}>
          {!isAdmin && <h2 className="mr-auto text-[13px] font-semibold tracking-tight text-gold-200">Daily Converted Leads <span className="font-normal text-ink-500">· by day found</span></h2>}
          {isAdmin && (
            <Select aria-label="User" value={user} onChange={(e) => setUser(e.target.value)} className="!h-8 !w-40 !py-0 text-xs">
              <option value="">All Users</option>{(d?.users ?? []).map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}<option value="__none__">Unattributed</option>
            </Select>
          )}
          <Select aria-label="Date range" value={range} onChange={(e) => setRange(e.target.value)} className="!h-8 !w-40 !py-0 text-xs">{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          {range === "custom" && (<>
            <Input type="date" aria-label="From date" value={from} max={t} onChange={(e) => setFrom(e.target.value)} className="!h-8 !w-36 text-xs" />
            <Input type="date" aria-label="To date" value={to} min={from || undefined} max={t} onChange={(e) => setTo(e.target.value)} className="!h-8 !w-36 text-xs" />
          </>)}
          {isAdmin && <span className="flex items-center rounded-control border border-ink-200 p-0.5">{toggleBtn("users", "By User", <UsersIcon className="h-4 w-4" />)}{toggleBtn("area", "Area Chart", <LineIcon className="h-4 w-4" />)}{toggleBtn("bar", "Bar Chart", <BarChart3 className="h-4 w-4" />)}</span>}
          <button type="button" aria-label="Refresh this graph" title="Refresh This Graph" onClick={() => void q.refetch()} disabled={!ok}
            className={clsx("flex h-8 w-8 items-center justify-center rounded-control text-ink-500 hover:bg-ink-100", focusRing)}><RefreshCw className={clsx("h-4 w-4", q.isFetching && "motion-safe:animate-spin")} /></button>
          <label className={clsx("flex cursor-pointer items-center gap-1.5 text-xs text-ink-600", isAdmin && "ml-auto")}><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
            <i aria-hidden className="h-0.5 w-4 rounded" style={{ background: isAdmin ? GOLD : "rgb(255 255 255 / 0.45)" }} />{isAdmin ? "Compare Previous Period" : "Compare"}</label>
        </div>
        {range === "custom" && "error" in r && <p role="alert" className="mb-2 text-xs text-warning-700">{r.error}</p>}
        {!ok ? null : q.isError && !d ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : outdated ? <p className="py-10 text-center text-sm text-ink-500">Publish the latest Apps Script to see {filtering ? "the filtered graph" : "converted leads"} here.</p> : !d ? (isAdmin ? <Skeleton className="h-72 w-full" /> : <WaveLoader className="min-h-[190px] flex-1 xl:min-h-[140px]" />) : (
          <div className={clsx(!isAdmin && "flex flex-1 flex-col", q.isFetching && "opacity-70 transition-opacity")}>
            <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label={isAdmin ? "Total Leads" : "Converted Leads"}>{formatNumber(d.summary.total)}</Metric>
              <Metric label="Daily Average">{d.summary.daily_average.toLocaleString("en-IN", { maximumFractionDigits: 1 })}</Metric>
              <Metric label="Today">{formatNumber(d.summary.today)}</Metric>
              <Metric label={compare ? "vs Previous Period" : "Growth"}><Growth g={d.summary.growth} /></Metric>
            </div>
            {!isAdmin && waving ? <WaveLoader className="min-h-[190px] flex-1 xl:min-h-[140px]" /> : d.summary.total === 0 && !(d.summary.growth && d.summary.growth.kind === "percent") ? (
              <p className={clsx("py-10 text-center text-sm text-ink-500", !isAdmin && "flex flex-1 items-center justify-center")}>{isAdmin ? "No leads were discovered in this period" : filtering ? "No converted leads match the filter in this period" : "None of the leads found in this period are converted yet"}{who && who !== "All users" ? ` for ${who}` : ""}.</p>
            ) : isAdmin && mode === "users" && d.people.length ? (<>
              <div className="mb-2"><Legend hidden={hiddenPeople} items={d.people.map((p) => ({ id: p.email || "none", label: p.name, color: personColors(d.people)(p.email) }))} onToggle={(id) => setHiddenPeople((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} /></div>
              <UserStack data={d} hidden={hiddenPeople} />
            </>) : <Chart data={d} mode={!isAdmin ? "line" : mode === "users" ? "area" : mode} compare={compare} who={who} />}
            <p className="mt-1 text-xs text-ink-600">Best Day: <b className="font-semibold text-ink-900">{d.summary.best_day ? `${formatDay(d.summary.best_day.date)} · ${formatNumber(d.summary.best_day.count)}` : "—"}</b></p>
            {isAdmin && <PeopleSummary d={d} hidden={hiddenPeople} onToggle={(id) => setHiddenPeople((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />}
            {isAdmin && <PerUserTable d={d} />}
            {isAdmin && cov && !user && cov.unattributed > 0 && (
              <p className="mt-2 text-[11px] text-ink-400">{formatNumber(cov.unattributed)} of {formatNumber(cov.attributed + cov.unattributed)} leads in this period were found before discoverers were recorded; they are included in the totals and listed as Unattributed.</p>
            )}
          </div>
        )}
        </div>
  );

  // Company users see the graph on the page itself; administrators get the small card that opens it.
  if (!isAdmin) return <section aria-label="Daily converted leads" className="h-full min-w-0">{body}</section>;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Daily lead generation. Open the graph and the leads found by each user."
        className={clsx("anim-card group flex shrink-0 relative mx-auto w-full flex-col sm:mx-0 justify-between overflow-hidden rounded-card border border-forest-700/60 bg-gradient-to-br from-forest-950 via-forest-900 to-forest-800 p-5 text-white text-left shadow-card transition-all hover:-translate-y-1 hover:border-gold-400 hover:shadow-pop", "aspect-[5/4] max-w-[12.5rem]", focusRing)}>
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-44 w-44 rounded-full bg-gold-400/15 blur-2xl" />
        <span aria-hidden className="anim-foil pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/15 to-transparent" />
        <div className="relative">
          <div className="text-[11.5px] font-semibold text-gold-200/90">Daily Lead Generation</div>
          <div className="mt-1.5 h-px w-10 bg-gradient-to-r from-gold-400 to-transparent" />
          <div className="mt-1.5 text-[11px] text-white/50">{rangeName || "Custom Range"}</div>
        </div>
        <div className="relative">
          <div className="tabular text-5xl font-light leading-none tracking-tight text-gold-200">{d ? formatNumber(shown) : "—"}</div>
          <div className="mt-1.5 inline-flex items-center rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs backdrop-blur-sm">{d ? <Growth g={d.summary.growth} dark /> : <span className="text-white/40">—</span>}</div>
        </div>
        <div className="relative -mx-1 h-10">
          <GoldLine key={d ? d.period.start_date + d.period.end_date + d.summary.total : "loading"} values={d ? d.series.map((s) => s.total) : []} loading={!d || q.isFetching} />
        </div>
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} size="xl" title="Daily Lead Generation" description="Track your daily business discoveries">
        {body}
      </Dialog>
    </>
  );
}
