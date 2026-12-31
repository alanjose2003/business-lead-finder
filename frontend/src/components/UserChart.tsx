import { useCallback, useRef, useState, type MouseEvent } from "react";
import clsx from "clsx";
import { type UserPerformance } from "../lib/parent";
import { Card, EmptyState, Select } from "./ui";

// Colours validated against the dark card surface. After the eighth person they repeat with a dashed line.
const COLORS = ["#0aac23", "#eb6263", "#338ced", "#d28e05", "#9887ef", "#e76624", "#00a888", "#e24d8b"];
const L = 36, R = 8, T = 10, B = 24;
const REACH = 14; // how close (in chart units) the pointer must be to a line

const short = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

/** A smooth line through every point that never dips below or overshoots the values (monotone cubic). */
function curve(points: [number, number][]) {
  const n = points.length;
  if (n < 2) return n ? `M${points[0]}` : "";
  const slope = points.slice(1).map((p, i) => (p[1] - points[i][1]) / (p[0] - points[i][0]));
  const tangent = points.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i])));
  return points.slice(1).reduce((d, p, i) => {
    const q = points[i], h = (p[0] - q[0]) / 3;
    return `${d}C${q[0] + h},${q[1] + tangent[i] * h} ${p[0] - h},${p[1] - tangent[i + 1] * h} ${p[0]},${p[1]}`;
  }, `M${points[0]}`);
}

/** Daily work of each user of the parent company, one line per person. */
export default function UserChart({ data }: { data?: UserPerformance }) {
  // Drawn at the size it is shown, so it can fill any space without stretching the text.
  const [{ W, H }, setSize] = useState({ W: 1000, H: 260 });
  const watch = useRef<ResizeObserver>(null);
  const plot = useCallback((el: HTMLDivElement | null) => {
    watch.current?.disconnect();
    if (!el) return;
    watch.current = new ResizeObserver(([e]) => { const { width, height } = e.contentRect; if (width && height) setSize({ W: width, H: height }); });
    watch.current.observe(el);
  }, []);
  const [metric, setMetric] = useState("converted");
  const [hidden, setHidden] = useState<string[]>([]);
  const [hover, setHover] = useState<{ i: number; ids: string[]; value: number } | null>(null);
  const [table, setTable] = useState(false);

  // An Apps Script published before this graph answers with company totals, which carry no role.
  const outdated = Boolean(data?.series.length && (data.series[0].role === undefined || (metric === "converted" && !data.series[0].converted_days)));
  const series = (outdated ? [] : data?.series ?? []).map(s => {
    // one answer carries every measure, so switching needs no request
    const values = metric === "converted" ? s.converted_days ?? [] : s.follow_ups;
    return { ...s, values, total: sum(values) };
  }).map((s, i) => ({ ...s, color: COLORS[i % COLORS.length], dashed: i >= COLORS.length }));
  const shown = series.filter(s => !hidden.includes(s.company_id));
  const dates = data?.dates ?? [];
  const span = `${dates[0]} ${dates.length}`;
  const max = Math.max(4, Math.ceil(Math.max(0, ...shown.flatMap(s => s.values)) / 4) * 4);
  const slot = (W - L - R) / Math.max(1, dates.length);
  const x = (i: number) => L + slot * (i + 0.5);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const line = (v: number[]) => curve(v.map((n, i) => [x(i), y(n)]));
  const on = (id: string) => !hover || hover.ids.includes(id);

  /** Finds the line under the pointer; people whose lines sit on top of each other are reported together. */
  const point = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - box.left) / box.width * W, py = (e.clientY - box.top) / box.height * H;
    const pos = Math.min(dates.length - 1, Math.max(0, (px - L) / slot - 0.5));
    const lo = Math.floor(pos), hi = Math.ceil(pos), i = Math.round(pos);
    const near = shown.map(s => ({ s, gap: Math.abs(y(s.values[lo] + (s.values[hi] - s.values[lo]) * (pos - lo)) - py) })).filter(n => n.gap <= REACH);
    if (!near.length) { setHover(null); return; }
    const best = near.reduce((a, b) => (b.gap < a.gap ? b : a));
    const value = best.s.values[i];
    setHover({ i, value, ids: shown.filter(s => s.values[i] === value && near.some(n => n.s === s && n.gap - best.gap < 1)).map(s => s.company_id) });
  };
  const people = hover ? shown.filter(s => hover.ids.includes(s.company_id)) : [];

  return (
    <Card compact title="Company Users Performance" className="flex min-h-[18rem] flex-col xl:min-h-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col">
      <div className="mb-2 flex flex-wrap items-center justify-end gap-1.5 text-xs [&>select]:!w-44">
        <Select aria-label="Measure" value={metric} onChange={e => setMetric(e.target.value)} className="!h-8 text-xs">
          <option value="converted">Converted Leads</option>
          <option value="follow_ups_completed">Follow-Ups Completed</option>
        </Select>
        <button className="rounded-control px-2 py-1 text-ink-600 hover:bg-white/10" onClick={() => setTable(t => !t)}>{table ? "Chart" : "Table"}</button>
      </div>
      {outdated ? <EmptyState title="Apps Script Needs an Update" message="Publish the latest Apps Script to see this measure." />
        : !series.length ? <EmptyState title="No Users Yet" message="Add users to this company to compare their work." />
        : table ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead><tr><th className="px-2 py-1">Date</th>{shown.map(s => <th key={s.company_id} className="px-2 py-1">{s.name}</th>)}</tr></thead>
              <tbody>{dates.map((d, i) => <tr key={d} className="border-t border-ink-100"><td className="px-2 py-1">{short(d)}</td>{shown.map(s => <td key={s.company_id} className="tabular px-2 py-1">{s.values[i]}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : (
          <div ref={plot} className="relative min-h-0 flex-1">
            <svg viewBox={`0 0 ${W} ${H}`} className={clsx("absolute inset-0 h-full w-full", hover && "cursor-pointer")} role="img" aria-label="Daily values per user"
              onMouseMove={point} onMouseLeave={() => setHover(null)}>
              {[0, 1, 2, 3, 4].map(i => {
                const v = max * i / 4;
                return <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.1)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="rgba(255,255,255,0.6)">{v}</text></g>;
              })}
              {dates.map((d, i) => (i % Math.ceil(dates.length / 8) === 0 ? <text key={d} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="rgba(255,255,255,0.6)">{short(d)}</text> : null))}
              {hover && <line x1={x(hover.i)} x2={x(hover.i)} y1={T} y2={H - B} stroke="rgba(255,255,255,0.3)" />}
              {shown.map(s => (
                <g key={`${s.company_id} ${metric} ${span}`} opacity={on(s.company_id) ? 1 : 0.25} className="transition-opacity">
                  <path d={line(s.values)} fill="none" stroke={s.color} strokeWidth={hover && on(s.company_id) ? 3.5 : 2.25} pathLength={s.dashed ? undefined : 1}
                    strokeDasharray={s.dashed ? "6 4" : undefined} strokeLinejoin="round" strokeLinecap="round" className={s.dashed ? "anim-fade" : "anim-draw"} />
                  {s.values.map((v, i) => (v > 0 ? <circle key={i} cx={x(i)} cy={y(v)} r="3" fill="#072a30" stroke={s.color} strokeWidth="2" className="anim-fade" style={{ animationDelay: `${350 + (i / dates.length) * 900}ms` }} /> : null))}
                </g>
              ))}
              {hover && people.map(s => <circle key={s.company_id} cx={x(hover.i)} cy={y(s.values[hover.i])} r="5" fill={s.color} stroke="#072a30" strokeWidth="2" />)}
              {dates.length === 1 && shown.map(s => <circle key={s.company_id} cx={x(0)} cy={y(s.values[0])} r="4" fill={s.color} />)}
            </svg>
            {hover && people.length > 0 && (
              <div role="tooltip" className="pointer-events-none absolute z-10 max-h-full w-52 overflow-hidden rounded-xl border border-gold-400/40 bg-forest-950 px-3 py-2 text-xs text-white shadow-pop"
                style={{ top: `${Math.min(55, y(hover.value) / H * 100)}%`, ...(x(hover.i) > W / 2 ? { right: `${100 - x(hover.i) / W * 100 + 1.5}%` } : { left: `${x(hover.i) / W * 100 + 1.5}%` }) }}>
                <div className="mb-1 text-white/60">{short(dates[hover.i])}</div>
                {people.slice(0, 3).map(s => (
                  <div key={s.company_id} className="border-t border-white/10 py-1 first-of-type:border-0">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                      <span className="truncate">{s.name}</span>
                      <span className="ml-auto text-[10px] font-normal text-white/50">{s.role === "ADMIN" || s.role === "SUPER_ADMIN" ? "Admin" : "User"}</span>
                    </div>
                    {s.converted_days && <div className="mt-0.5 flex justify-between text-gold-200"><span>Converted</span><span className="tabular"><b>{s.converted_days[hover.i]}</b> of {sum(s.converted_days)}</span></div>}
                    <div className="flex justify-between text-white/70"><span>Follow-Ups Done</span><span className="tabular"><b className="text-white">{s.follow_ups[hover.i]}</b> of {sum(s.follow_ups)}</span></div>
                  </div>
                ))}
                {people.length > 3 && <div className="text-white/50">and {people.length - 3} more on this point</div>}
              </div>
            )}
          </div>
        )}
      {series.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {series.map(s => {
            const off = hidden.includes(s.company_id);
            return (
              <button key={s.company_id} aria-pressed={!off} onClick={() => setHidden(h => off ? h.filter(id => id !== s.company_id) : [...h, s.company_id])}
                className={clsx("flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-0.5 text-xs hover:bg-white/10", off && "opacity-40")}>
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.name}<span className="tabular text-ink-500">{s.total}</span>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}
