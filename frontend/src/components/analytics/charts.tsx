import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { bucketLabel } from "../../lib/analytics";
import { formatNumber } from "../../lib/format";

/** Small, dependency-free charts (HTML bars and inline SVG) in the dashboard's green and gold. Colours come from the caller. */

/* ---------- tooltip ---------- */

export function useTip() {
  const [t, set] = useState<{ x: number; y: number; c: ReactNode } | null>(null);
  const show = (c: ReactNode) => (e: MouseEvent) => set({ x: e.clientX, y: e.clientY, c });
  const hide = () => set(null);
  const node = t ? createPortal(
    <div role="tooltip" style={{ left: Math.max(8, Math.min(t.x + 14, window.innerWidth - 240)), top: Math.min(t.y + 14, window.innerHeight - 140) }}
      className="pointer-events-none fixed z-[70] w-56 rounded-control border border-ink-200 bg-white px-3 py-2 text-xs shadow-pop">{t.c}</div>, document.body) : null;
  return { show, hide, node };
}

export function TipTitle({ children }: { children: ReactNode }) { return <div className="mb-1 truncate text-[13px] font-semibold text-ink-900">{children}</div>; }
export function TipRow({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-ink-600">
      <span className="flex min-w-0 items-center gap-1.5">{color && <i aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}<span className="truncate">{label}</span></span>
      <span className="tabular font-medium text-ink-900">{value}</span>
    </div>
  );
}

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(240, Math.round(el.clientWidth))));
    ro.observe(el); setW(Math.max(240, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const niceMax = (v: number) => {
  if (v <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

/* ---------- legend ---------- */

export type LegendItem = { id: string; label: string; color: string };
export function Legend({ items, hidden, onToggle, onIsolate }: { items: LegendItem[]; hidden?: Set<string>; onToggle?: (id: string) => void; onIsolate?: (id: string) => void }) {
  return (
    <ul className="flex max-h-20 flex-wrap gap-x-3 gap-y-1 overflow-y-auto" aria-label="Legend">
      {items.map((i) => {
        const off = hidden?.has(i.id);
        return (
          <li key={i.id}>
            <button type="button" aria-pressed={!off} onClick={() => onToggle?.(i.id)} onDoubleClick={() => onIsolate?.(i.id)}
              title={onIsolate ? "Click to show or hide. Double-click to show only this." : undefined}
              className={clsx("inline-flex items-center gap-1.5 rounded px-1 py-0.5 text-xs transition-opacity hover:bg-ink-50", off ? "text-ink-400 line-through opacity-60" : "text-ink-700")}>
              <i aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />{i.label}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- horizontal stacked bars (per person) ---------- */

export type BarRow = { key: string; label: string; values: Record<string, number>; tip: ReactNode; total?: ReactNode };
export type BarSeg = { id: string; label: string; color: string };

export function StackedBars({ rows, segs, hidden, onSeg, onRow, percent = false, ariaLabel }: {
  rows: BarRow[]; segs: BarSeg[]; hidden: Set<string>; onSeg?: (row: string, seg: string) => void; onRow?: (row: string) => void; percent?: boolean; ariaLabel: string;
}) {
  const tip = useTip();
  const live = segs.filter((s) => !hidden.has(s.id));
  const sum = (r: BarRow) => live.reduce((a, s) => a + (r.values[s.id] || 0), 0);
  const max = percent ? 100 : niceMax(Math.max(1, ...rows.map(sum)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f * 10) / 10);
  return (
    <div role="img" aria-label={ariaLabel}>
      <div className="grid gap-y-2" style={{ gridTemplateColumns: "minmax(70px,150px) minmax(0,1fr) auto" }}>
        {rows.map((r) => {
          const tot = sum(r);
          const vis = live.filter((s) => (r.values[s.id] || 0) > 0);
          return (
            <div key={r.key} className="contents group">
              <button type="button" onClick={() => onRow?.(r.key)} className="truncate pr-3 text-left text-[13px] text-ink-800 hover:text-brand-700 hover:underline" title={r.label}>{r.label}</button>
              <div className="relative flex h-6 items-center" onMouseMove={tip.show(r.tip)} onMouseLeave={tip.hide}>
                <div className="absolute inset-0 flex justify-between" aria-hidden>{ticks.map((_, i) => <span key={i} className="h-full w-px bg-ink-100" />)}</div>
                <div className="relative flex h-4.5 overflow-hidden rounded-full opacity-95 transition-opacity group-hover:opacity-100" style={{ width: `${percent ? (tot ? 100 : 0) : (tot / max) * 100}%` }}>
                  {vis.map((s) => {
                    const v = r.values[s.id] || 0;
                    return (
                      <button key={s.id} type="button" onClick={() => onSeg?.(r.key, s.id)} aria-label={`${r.label}, ${s.label}: ${v}`}
                        className="h-full min-w-[3px] motion-safe:transition-[width] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500"
                        style={{ width: `${(v / (tot || 1)) * 100}%`, background: s.color }} />
                    );
                  })}
                </div>
              </div>
              <span className="tabular pl-3 text-right text-[13px] font-semibold text-ink-900">{r.total ?? formatNumber(tot)}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 grid" style={{ gridTemplateColumns: "minmax(70px,150px) minmax(0,1fr) auto" }} aria-hidden>
        <span />
        <div className="flex justify-between text-[10px] text-ink-400">{ticks.map((t, i) => <span key={i} className="tabular">{percent ? `${t}%` : formatNumber(t)}</span>)}</div>
        <span className="pl-3 text-[10px] text-transparent">0000</span>
      </div>
      {tip.node}
    </div>
  );
}

/* ---------- multi-series line chart ---------- */

export type LineSeries = { id: string; name: string; color: string; counts: number[] };

export function LineChart({ keys, unit, series, hidden, ariaLabel }: { keys: string[]; unit: string; series: LineSeries[]; hidden: Set<string>; ariaLabel: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const live = series.filter((s) => !hidden.has(s.id));
  const H = 240, L = 36, R = 10, T = 10, B = 26;
  const max = niceMax(Math.max(1, ...live.flatMap((s) => s.counts)));
  const n = keys.length;
  const x = (i: number) => (n <= 1 ? L + (w - L - R) / 2 : L + (i * (w - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L) / 64))));
  const yt = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f * 10) / 10);
  const onMove = (e: MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = n <= 1 ? 0 : Math.round(((e.clientX - r.left) / (w - L - R)) * (n - 1));
    const idx = Math.max(0, Math.min(n - 1, i));
    setHover(idx);
    tip.show(
      <>
        <TipTitle>{bucketLabel(unit, keys[idx], true)}</TipTitle>
        {live.map((s) => <TipRow key={s.id} label={s.name} value={s.counts[idx] ?? 0} color={s.color} />)}
        {!live.length && <div className="text-ink-500">No users selected</div>}
      </>,
    )(e);
  };
  return (
    <div ref={ref} className="w-full">
      <svg width={w} height={H} role="img" aria-label={ariaLabel} className="block overflow-visible">
        {yt.map((t, i) => (
          <g key={i}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke="var(--color-ink-100)" /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-ink-400)">{formatNumber(t)}</text></g>
        ))}
        {keys.map((k, i) => i % every === 0 && <text key={k} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--color-ink-500)">{bucketLabel(unit, k)}</text>)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--color-ink-300)" strokeDasharray="3 3" />}
        {live.map((s) => (
          <g key={s.id}>
            <polyline fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={s.counts.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
            {n <= 45 && s.counts.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4 : 2.2} fill={s.color} stroke="#fff" strokeWidth={hover === i ? 1.5 : 0} />)}
          </g>
        ))}
        <rect x={L} y={T} width={Math.max(0, w - L - R)} height={H - T - B} fill="transparent" onMouseMove={onMove} onMouseLeave={() => { setHover(null); tip.hide(); }} />
      </svg>
      {tip.node}
    </div>
  );
}

/* ---------- donut ---------- */

export type Slice = { id: string; label: string; value: number; color: string; percent: number };

export function Donut({ slices, total, centerLabel = "Total leads", onSlice, ariaLabel }: { slices: Slice[]; total: number; centerLabel?: string; onSlice?: (id: string) => void; ariaLabel: string }) {
  const tip = useTip();
  const [active, setActive] = useState<string | null>(null);
  const S = 190, r = 72, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} role="img" aria-label={ariaLabel} className="shrink-0">
        <circle cx={S / 2} cy={S / 2} r={r} fill="none" stroke="var(--color-ink-100)" strokeWidth="20" />
        {total > 0 && slices.map((s) => {
          const len = (s.value / total) * c; const off = acc; acc += len;
          return (
            <circle key={s.id} cx={S / 2} cy={S / 2} r={r} fill="none" stroke={s.color} strokeWidth={active === s.id ? 24 : 20}
              strokeDasharray={`${Math.max(0, len - 1.5)} ${c - Math.max(0, len - 1.5)}`} strokeDashoffset={-off} transform={`rotate(-90 ${S / 2} ${S / 2})`}
              className="cursor-pointer motion-safe:transition-[stroke-width]" opacity={active && active !== s.id ? 0.45 : 1}
              onClick={() => onSlice?.(s.id)} onMouseMove={tip.show(<><TipTitle>{s.label}</TipTitle><TipRow label="Unique leads" value={formatNumber(s.value)} /><TipRow label="Share" value={`${s.percent}%`} /></>)}
              onMouseEnter={() => setActive(s.id)} onMouseLeave={() => { setActive(null); tip.hide(); }} />
          );
        })}
        <text x="50%" y={S / 2 + 2} textAnchor="middle" fontSize="26" fontWeight="600" fill="var(--color-ink-900)">{formatNumber(total)}</text>
        <text x="50%" y={S / 2 + 20} textAnchor="middle" fontSize="11" fill="var(--color-ink-500)">{centerLabel}</text>
      </svg>
      <ul className="max-h-48 w-full min-w-0 flex-1 space-y-0.5 overflow-y-auto">
        {slices.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onSlice?.(s.id)} onMouseEnter={() => setActive(s.id)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(s.id)} onBlur={() => setActive(null)}
              className={clsx("flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[13px] hover:bg-ink-50", active === s.id && "bg-ink-50")}>
              <i aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: s.color }} />
              <span className="min-w-0 flex-1 truncate text-ink-800">{s.label}</span>
              <span className="tabular text-ink-600">{formatNumber(s.value)}</span>
              <span className="tabular w-12 text-right font-medium text-ink-900">{s.percent}%</span>
            </button>
          </li>
        ))}
      </ul>
      {tip.node}
    </div>
  );
}

/* ---------- grouped columns (per person, several measures) ---------- */

export type Measure = { id: string; label: string; color: string };
export type GroupRow = { key: string; label: string; values: Record<string, number> };

export function GroupedBars({ rows, measures, hidden, onBar, onGroup, ariaLabel }: {
  rows: GroupRow[]; measures: Measure[]; hidden: Set<string>; onBar?: (row: string, measure: string) => void; onGroup?: (row: string) => void; ariaLabel: string;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const live = measures.filter((m) => !hidden.has(m.id));
  const H = 240, L = 36, T = 10, B = 44;
  const groupW = Math.max(live.length * 16 + 22, 74);
  const width = Math.max(w, L + rows.length * groupW + 10);
  const max = niceMax(Math.max(1, ...rows.flatMap((r) => live.map((m) => r.values[m.id] || 0))));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const gw = (width - L - 10) / Math.max(1, rows.length);
  const bw = Math.min(22, (gw - 16) / Math.max(1, live.length));
  const yt = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f * 10) / 10);
  return (
    <div ref={ref} className="w-full overflow-x-auto">
      <svg width={width} height={H} role="img" aria-label={ariaLabel} className="block">
        {yt.map((t, i) => <g key={i}><line x1={L} x2={width - 10} y1={y(t)} y2={y(t)} stroke="var(--color-ink-100)" /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--color-ink-400)">{formatNumber(t)}</text></g>)}
        {rows.map((r, gi) => {
          const gx = L + gi * gw + (gw - bw * live.length) / 2;
          const name = r.label.length > Math.floor(gw / 6.5) ? `${r.label.slice(0, Math.max(3, Math.floor(gw / 6.5) - 1))}…` : r.label;
          return (
            <g key={r.key}>
              {live.map((m, mi) => {
                const v = r.values[m.id] || 0; const bh = Math.max(v > 0 ? 2 : 0, H - B - y(v));
                return (
                  <rect key={m.id} x={gx + mi * bw} y={H - B - bh} width={Math.max(2, bw - 2)} height={bh} rx="3" fill={m.color} className="cursor-pointer hover:brightness-110"
                    onClick={() => onBar?.(r.key, m.id)}
                    onMouseMove={tip.show(<><TipTitle>{r.label}</TipTitle>{live.map((x) => <TipRow key={x.id} label={x.label} value={formatNumber(r.values[x.id] || 0)} color={x.color} />)}</>)}
                    onMouseLeave={tip.hide}><title>{`${r.label}, ${m.label}: ${v}`}</title></rect>
                );
              })}
              <text x={L + gi * gw + gw / 2} y={H - B + 16} textAnchor="middle" fontSize="11" fill="var(--color-ink-700)" className="cursor-pointer" onClick={() => onGroup?.(r.key)}><title>{r.label}</title>{name}</text>
            </g>
          );
        })}
      </svg>
      {tip.node}
    </div>
  );
}

/* ---------- single area chart (user drawer) ---------- */

export function AreaChart({ keys, unit, counts, color = "#c6a15b", ariaLabel }: { keys: string[]; unit: string; counts: number[]; color?: string; ariaLabel: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const H = 170, L = 30, R = 8, T = 8, B = 22;
  const max = niceMax(Math.max(1, ...counts));
  const n = keys.length;
  const x = (i: number) => (n <= 1 ? L + (w - L - R) / 2 : L + (i * (w - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = counts.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L) / 70))));
  const gid = useRef(`g${Math.random().toString(36).slice(2, 8)}`).current;
  return (
    <div ref={ref} className="w-full">
      <svg width={w} height={H} role="img" aria-label={ariaLabel} className="block">
        <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.35" /><stop offset="100%" stopColor={color} stopOpacity="0.02" /></linearGradient></defs>
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={w - R} y1={y(max * f)} y2={y(max * f)} stroke="var(--color-ink-100)" /><text x={L - 5} y={y(max * f) + 3} textAnchor="end" fontSize="10" fill="var(--color-ink-400)">{formatNumber(max * f)}</text></g>)}
        {keys.map((k, i) => i % every === 0 && <text key={k} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--color-ink-500)">{bucketLabel(unit, k)}</text>)}
        {n > 0 && <polygon points={`${x(0)},${y(0)} ${line} ${x(n - 1)},${y(0)}`} fill={`url(#${gid})`} />}
        <polyline fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" points={line} />
        {hover !== null && <circle cx={x(hover)} cy={y(counts[hover] || 0)} r="4" fill={color} stroke="#fff" strokeWidth="1.5" />}
        <rect x={L} y={T} width={Math.max(0, w - L - R)} height={H - T - B} fill="transparent"
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const i = Math.max(0, Math.min(n - 1, n <= 1 ? 0 : Math.round(((e.clientX - r.left) / (w - L - R)) * (n - 1))));
            setHover(i); tip.show(<><TipTitle>{bucketLabel(unit, keys[i], true)}</TipTitle><TipRow label="Unique leads" value={counts[i] ?? 0} color={color} /></>)(e);
          }}
          onMouseLeave={() => { setHover(null); tip.hide(); }} />
      </svg>
      {tip.node}
    </div>
  );
}
