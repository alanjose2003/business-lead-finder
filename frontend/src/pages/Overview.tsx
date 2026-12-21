import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import clsx from "clsx";
import { ArrowRight, ClipboardCheck, Compass, Filter, Globe, Loader2, MousePointerClick, Play, RotateCcw, Square, Users, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { CategoryCatalog, Overview as OverviewData, OverviewFilters, SavedFilter, SearchConfig } from "../lib/types";
import { SCHEDULE_LABELS, formatDate, formatNumber, humanize } from "../lib/format";
import {
  Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, ExecutionBadge, Field, Input, PageHeader, Skeleton, cardClass, focusRing,
} from "../components/ui";
import { DEFAULT_LEAD_STATUSES, useCategories, useMyLeadStatuses, useRecentlyQueued, useRunNow, useSettingsQuery, useStopRun } from "../lib/queries";
import Leads from "./Leads";
import { NAME_MAX, SAVED_FILTERS_KEY, SavedFiltersDropdown, cleanName, noFilters, sameFilters, useSavedFilters } from "../components/SavedFilters";
import Review from "./Review";
import WebsitesList from "../components/WebsitesList";

type CardKey = "qualified" | "review" | "website";

const NO_FILTERS: OverviewFilters = { main_category: "", city: "", status: "", priority: "", website: "", group: "" };

const PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;
/** Dot colours for the default lead statuses (design tokens); other statuses cycle through EXTRA_DOTS. */
const STATUS_DOTS: Record<string, string> = {
  NEW: "bg-brand-500", CONTACTED: "bg-gold-500", FOLLOW_UP: "bg-warning-400", INTERESTED: "bg-forest-600",
  CONVERTED: "bg-success-500", NOT_INTERESTED: "bg-ink-400", INVALID: "bg-danger-500",
};
const EXTRA_DOTS = ["bg-brand-300", "bg-gold-400", "bg-forest-600", "bg-ink-500"];
const statusDot = (status: string, extraIndex: number) => STATUS_DOTS[status] ?? EXTRA_DOTS[extraIndex % EXTRA_DOTS.length];
/** Rows shown on the card itself; the popup lists every status. */
const CARD_STATUS_ROWS = 6;

const WEBSITE_LABELS = { with: "Has a website", without: "No website" } as const;
const GROUP_LABELS = { qualified: "Qualified leads", review: "Review required", website: "With websites" } as const;

const CARDS: {
  key: CardKey; title: string; hint: string; icon: ReactNode; tone: string;
  count: (t: OverviewData["totals"]) => number;
}[] = [
  {
    key: "qualified", title: "Qualified Leads", hint: "Confirmed to have no website",
    icon: <Users className="h-[18px] w-[18px]" />, tone: "bg-brand-50 text-brand-600 ring-brand-100",
    count: (t) => t.qualified_leads,
  },
  {
    key: "review", title: "Review Required", hint: "Waiting for a manual check",
    icon: <ClipboardCheck className="h-[18px] w-[18px]" />, tone: "bg-warning-50 text-warning-600 ring-warning-100",
    count: (t) => t.review_pending,
  },
  {
    key: "website", title: "With Websites", hint: "Found to have their own website",
    icon: <Globe className="h-[18px] w-[18px]" />, tone: "bg-success-50 text-success-600 ring-success-100",
    count: (t) => t.with_website,
  },
];

/** One of the three Overview cards: compact, the whole card opens its popup. */
function LeadCard({ title, hint, icon, tone, value, onOpen }: {
  title: string; hint: string; icon: ReactNode; tone: string; value: number; onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${title}: ${formatNumber(value)}. Open the list.`}
      className={clsx(
        cardClass,
        "group flex w-full cursor-pointer items-center gap-3.5 px-4 py-3.5 text-left",
        "transition-[transform,box-shadow,border-color] duration-200 ease-soft hover:-translate-y-px hover:border-ink-300 hover:shadow-card-hover active:translate-y-0",
        focusRing,
      )}
    >
      <span className={clsx("flex h-10 w-10 shrink-0 items-center justify-center rounded-control ring-1 ring-inset", tone)}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-ink-600">{title}</span>
        <span className="tabular block text-2xl font-semibold leading-8 tracking-tight text-ink-900">{formatNumber(value)}</span>
        <span className="block truncate text-xs text-ink-500">{hint}</span>
      </span>
      <ArrowRight className="h-4 w-4 shrink-0 text-ink-300 transition-[transform,color] duration-200 group-hover:translate-x-0.5 group-hover:text-brand-500" />
    </button>
  );
}

/* Filter panel controls. Empty (default) choices use lighter text. */
const panelFocus = "focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50";
const pill = clsx("inline-flex h-10 shrink-0 items-center rounded-full border px-5 text-sm font-semibold transition-colors duration-150", panelFocus);
const panelLabel = "mb-1.5 block text-[13px] font-semibold text-ink-700";
const panelSelect = (v: string) => clsx(
  "select-chevron h-10 w-full cursor-pointer appearance-none rounded-full border border-ink-200 bg-white pl-4 pr-10 text-sm font-medium transition-colors duration-150",
  "hover:border-ink-300 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-500/15 [&>option]:text-ink-800",
  v ? "text-ink-800" : "text-ink-400",
);
function PanelField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div><label htmlFor={id} className={panelLabel}>{label}</label>{children(id)}</div>;
}

/** Filter button with a panel: edits a draft, Apply sets the active filters. */
function FilterMenu({ value, onApply, options }: {
  value: OverviewFilters;
  onApply: (f: OverviewFilters) => void;
  options: { categories: string[]; statuses: string[]; cities: string[]; priorities: string[] };
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [naming, setNaming] = useState<string | null>(null);   // name typed in the "Name this filter" pop-up
  const [saveError, setSaveError] = useState("");
  const [replace, setReplace] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);   // desktop: panel sits over the Filter button
  const qc = useQueryClient();
  const saved = useSavedFilters(open);

  // The panel opens above a dimmed page: placed over the Filter button, page scroll paused.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      setPos(r && window.innerWidth >= 640 ? { top: Math.max(8, r.top - 8), right: Math.max(8, window.innerWidth - r.right - 8) } : null);
    };
    place();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("resize", place); document.body.style.overflow = overflow; };
  }, [open]);
  const active = Object.values(value).filter(Boolean).length;

  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  useEffect(() => {
    if (!open) return;
    // A pop-up opened from the panel is not "outside", and Escape closes it first.
    const inModal = (t: EventTarget | null) => t instanceof Element && Boolean(t.closest('[aria-modal="true"]'));
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !panelRef.current?.contains(t) && !inModal(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const set = <K extends keyof OverviewFilters>(k: K, v: OverviewFilters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const apply = (f: OverviewFilters) => { setNaming(null); setSaveError(""); onApply(f); setOpen(false); };
  // Saving uses the same backend action and cache as the Saved filters dropdown.
  const save = useMutation({
    mutationFn: (p: { name: string; filter: OverviewFilters; overwrite?: boolean }) =>
      api<{ filters: SavedFilter[] }>("saveSavedFilter", p),
    onSuccess: (r, p) => {
      qc.setQueryData(SAVED_FILTERS_KEY, r.filters);
      setReplace(null);
      toast.success(p.overwrite ? `Filter "${p.name}" replaced` : `Filter "${p.name}" saved`);
      apply(p.filter);
    },
    onError: (err, p) => {
      if (err instanceof ApiError && err.code === "DUPLICATE" && !p.overwrite) { setReplace(p.name); return; }
      setReplace(null);
      if (err instanceof ApiError && err.code === "UNKNOWN_ACTION") setSaveError("Saving filters needs the latest Apps Script deployment.");
      else setSaveError(err instanceof Error ? err.message : "Could not save the filter.");
    },
  });
  // Apply asks for a name, unless nothing is selected or these filters are already saved.
  const onApplyClick = () => {
    if (noFilters(draft) || (saved.data ?? []).some((f) => sameFilters(f.filter, draft))) { apply(draft); return; }
    setSaveError(""); setNaming("");
  };
  const saveNamed = () => {
    if (save.isPending) return;
    const name = cleanName(naming ?? "");
    if (!name) { setSaveError("Enter a name, or choose Skip."); return; }
    if (name.length > NAME_MAX) { setSaveError(`Use at most ${NAME_MAX} characters.`); return; }
    setSaveError("");
    save.mutate({ name, filter: draft });
  };

  return (
    <div className="relative" ref={ref}>
      <Button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        icon={<Filter className="h-4 w-4" />}
        className={clsx(active > 0 && "border-brand-300 text-brand-700")}
      >
        Filter
        {active > 0 && (
          <span className="ml-1 rounded-full bg-brand-600 px-1.5 text-xs font-semibold text-white">{active}</span>
        )}
      </Button>

      {open && createPortal(<>
        <div aria-hidden className="anim-fade fixed inset-0 z-40 bg-ink-900/35 backdrop-blur-[2px]" />
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Overview filters"
          style={pos ? { top: pos.top, right: pos.right } : undefined}
          className="anim-pop fixed inset-x-3 top-20 z-40 max-h-[calc(100dvh-6rem)] origin-top-right overflow-y-auto overscroll-contain rounded-[1.25rem] border border-ink-200 bg-white text-ink-900 shadow-pop sm:left-auto sm:max-h-none sm:w-[38rem] sm:overflow-visible"
        >
          <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-50 ring-1 ring-brand-100">
                <Filter className="h-4 w-4 text-brand-600" />
              </span>
              <p className="text-[15px] font-semibold tracking-tight">Filter</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close filters" title="Close" className={clsx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ink-200 text-ink-500 transition-colors hover:bg-ink-50 hover:text-ink-800", panelFocus)}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="px-5 pb-3">
            <p className={panelLabel}>Saved filters</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1"><SavedFiltersDropdown current={draft} onPick={setDraft} /></div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setDraft(NO_FILTERS)} className={clsx(pill, "border-brand-300 text-brand-700 hover:border-brand-400 hover:bg-brand-50")}>Clear</button>
                <button type="button" onClick={() => setOpen(false)} className={clsx(pill, "border-ink-200 text-ink-700 hover:border-ink-300 hover:bg-ink-50")}>Cancel</button>
              </div>
            </div>
          </div>
          <div className="grid gap-x-6 gap-y-3.5 px-5 py-3 sm:grid-cols-2">
            <PanelField label="Business category">
              {(id) => (
                <select id={id} className={panelSelect(draft.main_category)} value={draft.main_category} onChange={(e) => set("main_category", e.target.value)}>
                  <option value="">All categories</option>
                  {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </PanelField>
            <PanelField label="Priority">
              {(id) => (
                <select id={id} className={panelSelect(draft.priority)} value={draft.priority} onChange={(e) => set("priority", e.target.value as OverviewFilters["priority"])}>
                  <option value="">All priorities</option>
                  {options.priorities.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
                </select>
              )}
            </PanelField>
            <PanelField label="Location">
              {(id) => (
                <select id={id} className={panelSelect(draft.city)} value={draft.city} onChange={(e) => set("city", e.target.value)}>
                  <option value="">All locations</option>
                  {options.cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </PanelField>
            <PanelField label="Website availability">
              {(id) => (
                <select id={id} className={panelSelect(draft.website)} value={draft.website} onChange={(e) => set("website", e.target.value as OverviewFilters["website"])}>
                  <option value="">Any</option>
                  <option value="with">{WEBSITE_LABELS.with}</option>
                  <option value="without">{WEBSITE_LABELS.without}</option>
                </select>
              )}
            </PanelField>
            <PanelField label="Lead status">
              {(id) => (
                <select id={id} className={panelSelect(draft.status)} value={draft.status} onChange={(e) => set("status", e.target.value)}>
                  <option value="">All statuses</option>
                  {options.statuses.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                </select>
              )}
            </PanelField>
            <PanelField label="Lead qualification">
              {(id) => (
                <select id={id} className={panelSelect(draft.group)} value={draft.group} onChange={(e) => set("group", e.target.value as OverviewFilters["group"])}>
                  <option value="">All</option>
                  <option value="qualified">{GROUP_LABELS.qualified}</option>
                  <option value="review">{GROUP_LABELS.review}</option>
                  <option value="website">{GROUP_LABELS.website}</option>
                </select>
              )}
            </PanelField>
          </div>
          <div className="flex justify-end px-5 pb-4 pt-3">
            <button type="button" onClick={onApplyClick} className={clsx(pill, "border-transparent bg-brand-600 px-7 text-white shadow-[0_6px_16px_-6px_rgb(15_85_96/0.55)] hover:bg-brand-700")}>Apply</button>
          </div>
        </div>
      </>, document.body)}
      <Dialog
        open={naming !== null && replace === null}
        onClose={() => { setNaming(null); setSaveError(""); }}
        title="Name this filter"
        size="sm"
        footer={<>
          <Button onClick={() => apply(draft)} disabled={save.isPending}>Skip</Button>
          <Button variant="primary" onClick={saveNamed} aria-busy={save.isPending || undefined}
            icon={save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}>Save &amp; apply</Button>
        </>}
      >
        <Field label="Filter name" hideLabel error={saveError}>
          {(id) => (
            <Input
              id={id} autoFocus value={naming ?? ""} maxLength={NAME_MAX + 10} placeholder="e.g. Kochi high priority"
              aria-invalid={saveError ? true : undefined}
              onChange={(e) => { setNaming(e.target.value); setSaveError(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveNamed(); } }}
            />
          )}
        </Field>
      </Dialog>
      <ConfirmDialog
        open={replace !== null}
        onClose={() => setReplace(null)}
        onConfirm={() => replace && save.mutate({ name: replace, filter: draft, overwrite: true })}
        loading={save.isPending}
        title="Replace saved filter?"
        message={<>You already have a filter named <b>{replace}</b>. Replace it with these filters?</>}
        confirmLabel="Replace"
      />
    </div>
  );
}

/** Active filters as one line of text, e.g. "Fashion & Clothing · Kochi". */
function filterSummary(f: OverviewFilters) {
  return [
    f.main_category, f.city, f.status && humanize(f.status), f.priority && `${humanize(f.priority)} priority`,
    f.website && WEBSITE_LABELS[f.website], f.group && GROUP_LABELS[f.group],
  ].filter(Boolean).join(" · ");
}

/** Active filters as removable capsules under the Filter button; Reset all when there are several. */
function ActiveFilters({ value, onChange }: { value: OverviewFilters; onChange: (f: OverviewFilters) => void }) {
  const chips: { key: keyof OverviewFilters; label: string; text: string }[] = [];
  if (value.main_category) chips.push({ key: "main_category", label: "Category", text: value.main_category });
  if (value.city) chips.push({ key: "city", label: "Location", text: value.city });
  if (value.status) chips.push({ key: "status", label: "Lead status", text: humanize(value.status) });
  if (value.priority) chips.push({ key: "priority", label: "Priority", text: humanize(value.priority) });
  if (value.website) chips.push({ key: "website", label: "Website", text: WEBSITE_LABELS[value.website] });
  if (value.group) chips.push({ key: "group", label: "Qualification", text: GROUP_LABELS[value.group] });
  if (!chips.length) return null;
  return (
    <div className="-mt-3 mb-5 flex flex-wrap items-center gap-2 sm:justify-end" aria-label="Active filters">
      {chips.map((c) => (
        <span key={c.key} className="anim-fade inline-flex max-w-full items-center gap-1 rounded-full border border-brand-200 bg-brand-50 py-1 pl-3 pr-1 text-xs text-brand-900">
          <span className="truncate"><span className="text-brand-700/80">{c.label}:</span> <span className="font-medium">{c.text}</span></span>
          <button
            type="button"
            onClick={() => onChange({ ...value, [c.key]: "" })}
            className="shrink-0 rounded-full p-0.5 text-brand-400 transition hover:bg-brand-100 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            aria-label={`Remove ${c.label} filter`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button
          type="button"
          onClick={() => onChange(NO_FILTERS)}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 hover:underline"
        >
          <RotateCcw className="h-3 w-3" /> Reset all
        </button>
      )}
    </div>
  );
}

/** The list behind one card, with the active filters. */
function CardList({ card, filters }: { card: CardKey; filters: OverviewFilters }) {
  if (filters.group && filters.group !== card) {
    return (
      <EmptyState
        title="Hidden by the Lead qualification filter"
        message={`The filter shows ${GROUP_LABELS[filters.group].toLowerCase()} only. Change or reset it to see these records.`}
      />
    );
  }
  const website = filters.website || undefined;
  if (card === "qualified") {
    return <Leads embedded initial={{ main_category: filters.main_category, city: filters.city, status: filters.status, priority: filters.priority }} scope={{ website }} />;
  }
  if (card === "review") {
    return <Review embedded initial={{ city: filters.city }} scope={{ main_category: filters.main_category || undefined, website }} />;
  }
  return <WebsitesList scope={{ main_category: filters.main_category || undefined, city: filters.city || undefined, website }} />;
}

/** Qualified leads of one status (or all), with the other active filters. */
function StatusList({ status, filters }: { status: string; filters: OverviewFilters }) {
  if (filters.group && filters.group !== "qualified") {
    return (
      <EmptyState
        title="Hidden by the Lead qualification filter"
        message={`The filter shows ${GROUP_LABELS[filters.group].toLowerCase()} only. Change or reset it to see qualified leads.`}
      />
    );
  }
  return (
    <Leads
      embedded
      initial={{ main_category: filters.main_category, city: filters.city, status: status || filters.status, priority: filters.priority }}
      scope={{ website: filters.website || undefined }}
    />
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-[7px] text-sm">
      <span className="text-ink-500">{label}</span>
      <span className="text-right font-medium text-ink-800">{value}</span>
    </div>
  );
}

/** One figure in the compact Run statistics grid. */
function Stat({ label, value, tone }: { label: string; value: number; tone?: "success" | "warning" | "danger" | "info" }) {
  return (
    <div className="rounded-control border border-ink-100 bg-ink-50/70 px-3 py-1.5">
      <div className="text-[11px] font-medium text-ink-500">{label}</div>
      <div className={clsx("tabular text-base font-semibold leading-snug",
        tone === "success" ? "text-success-700" : tone === "warning" ? "text-warning-700" : tone === "danger" ? "text-danger-700" : tone === "info" ? "text-info-700" : "text-ink-900")}>
        {formatNumber(value)}
      </div>
    </div>
  );
}

/** "Fashion & Clothing in Kochi" for a saved search row. */
function searchLabel(c: SearchConfig, catalog?: CategoryCatalog) {
  const what = c.all_categories ? (catalog?.all_label ?? "All categories")
    : c.main_categories.length ? c.main_categories.map(id => catalog?.mains.find(m => m.id === id)?.name ?? id).join(", ")
    : c.business_category || "Businesses";
  const where = [c.target_city, c.target_district, c.target_state].filter(Boolean)[0] ?? "";
  return where ? `${what} in ${where}` : what;
}

/**
 * Invitation to start a run. Points at the existing Run now button (no second button)
 * and names the searches a run would use.
 */
function DiscoveryBanner({ configs, catalog, onShowRun }: { configs?: SearchConfig[]; catalog?: CategoryCatalog; onShowRun: () => void }) {
  const enabled = (configs ?? []).filter(c => c.enabled);
  return (
    <section aria-labelledby="discover-title" className="relative mb-4 overflow-hidden rounded-card bg-forest-900 text-white shadow-card">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,var(--color-forest-700)_0%,transparent_55%)]" />
      <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute -right-10 top-1/2 h-56 w-56 -translate-y-1/2 opacity-60" fill="none">
        <g stroke="var(--color-gold-500)">
          <circle cx="100" cy="100" r="92" strokeOpacity="0.14" /><circle cx="100" cy="100" r="64" strokeOpacity="0.2" /><circle cx="100" cy="100" r="36" strokeOpacity="0.28" />
        </g>
        <circle cx="54" cy="70" r="3" fill="var(--color-gold-400)" /><circle cx="140" cy="128" r="3" fill="var(--color-gold-400)" opacity="0.7" />
      </svg>
      <div className="relative flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gold-400/40 bg-white/[0.06] text-gold-400">
          <Compass className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="discover-title" className="text-[15px] font-semibold tracking-tight">Ready to discover new business opportunities?</h2>
          <p className="mt-0.5 text-sm text-white/70">Just click the Run button to start finding businesses based on your search configuration.</p>
          {configs && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-white/55">
              {enabled.length === 0 ? (
                <>No searches are switched on yet. <Link to="/configs" className="font-medium text-gold-400 underline-offset-2 hover:underline">Add a search</Link></>
              ) : (
                <>
                  <span className="font-medium text-gold-200">{enabled.length} active search{enabled.length === 1 ? "" : "es"}</span>
                  <span aria-hidden>·</span>
                  <span className="truncate">{searchLabel(enabled[0], catalog)}{enabled.length > 1 ? ` and ${enabled.length - 1} more` : ""}</span>
                  <span aria-hidden>·</span>
                  <Link to="/configs" className="font-medium text-gold-400 underline-offset-2 hover:underline">Manage</Link>
                </>
              )}
            </p>
          )}
        </div>
        <button
          type="button" onClick={onShowRun}
          className={clsx("inline-flex shrink-0 items-center gap-1.5 self-start rounded-control border border-gold-400/40 px-3 py-1.5 text-xs font-medium text-gold-200 transition-colors duration-200 hover:border-gold-400 hover:bg-white/[0.06] hover:text-white sm:self-center", focusRing)}
        >
          <MousePointerClick className="h-3.5 w-3.5" /> Show me the Run button
        </button>
      </div>
    </section>
  );
}

export default function Overview() {
  const [filters, setFilters] = useState<OverviewFilters>(NO_FILTERS);
  const [openCard, setOpenCard] = useState<CardKey | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusTab, setStatusTab] = useState("");
  const filtered = Object.values(filters).some(Boolean);

  const runNow = useRunNow();
  const recentlyQueued = useRecentlyQueued(runNow.isSuccess);
  const q = useQuery({
    queryKey: ["overview", filters],
    queryFn: () => api<OverviewData>("getOverview", filters),
    // Every minute normally; every 5 seconds while a run is queued or working, so it shows up straight away.
    refetchInterval: (query) => {
      const a = query.state.data?.automation;
      return recentlyQueued || a?.queued || a?.job_in_progress || (query.state.data?.executions.running ?? 0) > 0 ? 5_000 : 60_000;
    },
    placeholderData: keepPreviousData,
  });
  const settings = useSettingsQuery();
  const stopRun = useStopRun();
  const catalog = useCategories();
  const mine = useMyLeadStatuses();
  const configs = useQuery({ queryKey: ["configs"], queryFn: () => api<SearchConfig[]>("listConfigs"), staleTime: 60_000 });
  const [pointRun, setPointRun] = useState(0);
  const showRun = () => {
    const btn = document.getElementById("overview-run-now");
    btn?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    setPointRun(n => n + 1);
  };
  // After the button remounts (restarting its highlight), move keyboard focus to it.
  useEffect(() => {
    if (pointRun) document.getElementById("overview-run-now")?.focus({ preventScroll: true });
  }, [pointRun]);

  const d = q.data;
  const t = d?.totals;
  const statusOptions = Array.from(new Set([
    ...DEFAULT_LEAD_STATUSES, ...(d?.filter_options?.lead_statuses ?? []), ...(mine.data ?? []),
  ]));
  const filterMenu = (
    <FilterMenu
      value={filters}
      onApply={setFilters}
      options={{
        categories: catalog.data?.mains.map((m) => m.name) ?? [],
        statuses: statusOptions,
        cities: d?.filter_options?.cities ?? [],
        priorities: d?.filter_options?.priorities ?? [...PRIORITIES],
      }}
    />
  );
  const header = (
    <PageHeader
      title="Overview"
      description="A summary of everything the lead finder has done so far."
      actions={filterMenu}
    />
  );

  if (q.isError && !d) {
    return <>{header}<ActiveFilters value={filters} onChange={setFilters} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  }

  // Every status that has leads: the defaults in their usual order, then custom statuses A-Z. Real counts from the backend.
  const statusCounts = d?.leads_by_status ?? {};
  const statusRows = Object.keys(statusCounts)
    .filter((k) => (statusCounts[k] ?? 0) > 0 && k !== "(blank)")
    .sort((a, b) => {
      const ia = DEFAULT_LEAD_STATUSES.indexOf(a as never), ib = DEFAULT_LEAD_STATUSES.indexOf(b as never);
      return ia === -1 && ib === -1 ? a.localeCompare(b) : ia === -1 ? 1 : ib === -1 ? -1 : ia - ib;
    });
  const blankCount = statusCounts["(blank)"] ?? 0;
  const statusTotal = statusRows.reduce((sum, k) => sum + statusCounts[k], 0) + blankCount;
  const statusMax = Math.max(1, ...statusRows.map((k) => statusCounts[k]));
  const extraIndex = (k: string) => statusRows.filter((x) => !(x in STATUS_DOTS)).indexOf(k);
  const openStatus = () => { setStatusTab(""); setStatusOpen(true); };
  const latest = d?.latest_execution;
  const auto = d?.automation;
  const card = CARDS.find((c) => c.key === openCard);

  return (
    <>
      {header}
      <ActiveFilters value={filters} onChange={setFilters} />
      <DiscoveryBanner configs={configs.data} catalog={catalog.data} onShowRun={showRun} />

      <div className={clsx("grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
        {!t ? CARDS.map((c) => <Skeleton key={c.key} className="h-[88px] rounded-card" />) : CARDS.map((c) => (
          <LeadCard key={c.key} title={c.title} hint={c.hint} icon={c.icon} tone={c.tone} value={c.count(t)} onOpen={() => setOpenCard(c.key)} />
        ))}
      </div>

      <Dialog
        open={Boolean(card)}
        onClose={() => setOpenCard(null)}
        title={card?.title ?? ""}
        size="xl"
        // The live count (it follows the search) is shown at the top of the list itself.
        description={card && (
          <>{card.hint}{filtered && <span className="text-brand-600"> · {filterSummary(filters)}</span>}</>
        )}
      >
        {/* key: a fresh list (filters, search, page) each time a popup opens with other filters */}
        {card && <CardList key={card.key + JSON.stringify(filters)} card={card.key} filters={filters} />}
      </Dialog>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
        {/* The whole card opens the popup */}
        <div
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          aria-label={`Leads by status: ${formatNumber(statusTotal)} leads. Open the list by status.`}
          onClick={openStatus}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openStatus(); } }}
          className={clsx("group/card cursor-pointer rounded-card transition-shadow duration-200 hover:shadow-pop md:col-span-2 xl:col-span-5", focusRing)}
        >
          <Card
            title={filtered ? "Leads by status (filtered)" : "Leads by status"}
            className="h-full"
            action={d && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 group-hover/card:underline">
                View all {formatNumber(statusTotal)}
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover/card:translate-x-0.5" />
              </span>
            )}
          >
            {!d ? <Skeleton className="h-24" /> : statusRows.length === 0 && blankCount === 0 ? (
              <p className="py-6 text-center text-sm text-ink-500">No qualified leads{filtered ? " match these filters" : " yet"}.</p>
            ) : (
              <div className={clsx("space-y-2.5 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
                {statusRows.slice(0, CARD_STATUS_ROWS).map((k) => {
                  const n = statusCounts[k];
                  const share = statusTotal ? Math.round((n / statusTotal) * 100) : 0;
                  return (
                    <div key={k}>
                      <div className="mb-1 flex items-center justify-between gap-3 text-[13px]">
                        <span className="flex min-w-0 items-center gap-2 font-medium text-ink-700">
                          <span className={clsx("h-2 w-2 shrink-0 rounded-full", statusDot(k, extraIndex(k)))} />
                          <span className="truncate">{humanize(k)}</span>
                        </span>
                        <span className="tabular flex items-center gap-2 text-ink-500">
                          <span className="font-semibold text-ink-800">{formatNumber(n)}</span>
                          <span className="w-9 text-right text-xs">{share}%</span>
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-ink-100">
                        <div
                          className={clsx("anim-bar h-full rounded-full transition-[width] duration-500 ease-soft", statusDot(k, extraIndex(k)))}
                          style={{ width: `${(n / statusMax) * 100}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {statusRows.length > CARD_STATUS_ROWS && (
                  <p className="pt-0.5 text-xs text-ink-500">+ {statusRows.length - CARD_STATUS_ROWS} more status{statusRows.length - CARD_STATUS_ROWS === 1 ? "" : "es"} in the list</p>
                )}
              </div>
            )}
          </Card>
        </div>

        <Dialog
          open={statusOpen}
          onClose={() => setStatusOpen(false)}
          title="Qualified leads by status"
          size="xl"
          blurBackdrop
          description={
            <>
              {formatNumber(statusTotal)} leads across {formatNumber(statusRows.length)} status{statusRows.length === 1 ? "" : "es"}
              {filtered && <span className="text-brand-600"> · {filterSummary(filters)}</span>}
            </>
          }
        >
          <div role="tablist" aria-label="Lead status" className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {[{ key: "", label: "All", count: statusTotal }, ...statusRows.map((k) => ({ key: k, label: humanize(k), count: statusCounts[k] }))].map((t) => {
              const active = statusTab === t.key;
              return (
                <button
                  key={t.key || "all"}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusTab(t.key)}
                  className={clsx(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-medium transition-colors duration-150",
                    active ? "border-brand-600 bg-brand-600 text-white shadow-card" : "border-ink-200 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50",
                    focusRing,
                  )}
                >
                  {t.key && <span className={clsx("h-1.5 w-1.5 rounded-full", active ? "bg-white" : statusDot(t.key, extraIndex(t.key)))} />}
                  {t.label}
                  <span className={clsx("tabular text-xs", active ? "text-white/80" : "text-ink-500")}>{formatNumber(t.count)}</span>
                </button>
              );
            })}
          </div>
          {statusOpen && <StatusList key={statusTab + JSON.stringify(filters)} status={statusTab} filters={filters} />}
        </Dialog>

        <Card title="Run statistics" className="xl:col-span-3">
          {!d ? <Skeleton className="h-40" /> : (
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Businesses checked" value={d.totals.businesses_checked} />
              <Stat label="Total discovered" value={d.totals.total_discovered} />
              <Stat label="Total runs" value={d.executions.total} />
              <Stat label="Success" value={d.executions.success} tone="success" />
              <Stat label="Partial" value={d.executions.partial} tone="warning" />
              <Stat label="Failed" value={d.executions.failed} tone="danger" />
              <div className="col-span-2"><Stat label="Running" value={d.executions.running} tone="info" /></div>
            </div>
          )}
        </Card>

        <Card title="Automation" className="xl:col-span-4" action={<Link to="/settings" className="text-xs font-medium text-brand-600 hover:underline">Settings</Link>}>
          {!auto ? <Skeleton className="h-32" /> : (
            <div className="space-y-3">
              <div className="divide-y divide-ink-100">
                <Row label="Status" value={auto.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>} />
                <Row label="Schedule" value={SCHEDULE_LABELS[auto.schedule] ?? humanize(auto.schedule)} />
                <Row label="Credits used today" value={`${formatNumber(auto.credits_used_today)} of ${settings.data ? formatNumber(settings.data.daily_credit_budget) : "…"}`} />
                <Row label="Job in progress" value={auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} processed` : auto.queued ? "Queued, starting…" : "None"} />
              </div>
              {auto.job_in_progress?.note && <p className="text-xs text-warning-700">{auto.job_in_progress.note}</p>}
              <Button
                id="overview-run-now" key={pointRun} variant="primary" icon={<Play className="h-4 w-4" />} loading={runNow.isPending} onClick={() => runNow.mutate()}
                className={clsx("w-full", pointRun > 0 && "run-attention")}
              >
                Run now
              </Button>
              <Button id="overview-stop-run" variant={auto.job_in_progress || recentlyQueued ? "danger" : "danger-outline"} icon={<Square className="h-4 w-4" />} loading={stopRun.isPending} onClick={() => stopRun.mutate()} className="w-full">
                Stop run
              </Button>
            </div>
          )}
        </Card>
        <Card title="Latest run" className="md:col-span-2 xl:col-span-12" action={<Link to="/executions" className="text-xs font-medium text-brand-600 hover:underline">All runs</Link>}>
          {!d ? <Skeleton className="h-32" /> : !latest ? (
            <p className="text-sm text-ink-500">No runs yet. Add a search on the Search Configuration page, then press Run now.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <ExecutionBadge value={latest.execution_status} />
                <span className="text-sm font-medium text-ink-800">{latest.category || "—"}</span>
                <span className="text-sm text-ink-500">· {latest.location || "—"}</span>
              </div>
              <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-4">
                <Row label="Started" value={formatDate(latest.execution_start)} />
                <Row label="Ended" value={formatDate(latest.execution_end)} />
                <Row label="Processed" value={formatNumber(latest.total_processed)} />
                <Row label="New leads" value={formatNumber(latest.new_leads_inserted)} />
                <Row label="Sent to review" value={formatNumber(latest.review_required)} />
                <Row label="Websites found" value={formatNumber(latest.websites_found)} />
                <Row label="Duplicates skipped" value={formatNumber(latest.duplicates_skipped)} />
                <Row label="Failed records" value={formatNumber(latest.failed_records)} />
              </div>
              {latest.error_message && <p className="rounded-control bg-danger-50 px-3 py-2 text-sm text-danger-700 ring-1 ring-inset ring-danger-200">{latest.error_message}</p>}
            </div>
          )}
        </Card>

      </div>

    </>
  );
}
