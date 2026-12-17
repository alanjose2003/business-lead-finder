import { useEffect, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowRight, ClipboardCheck, Filter, Globe, Play, RotateCcw, Users, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Overview as OverviewData, OverviewFilters } from "../lib/types";
import { SCHEDULE_LABELS, formatDate, formatNumber, humanize } from "../lib/format";
import {
  Badge, Button, Card, Dialog, EmptyState, ErrorState, ExecutionBadge, Field, PageHeader, Select, Skeleton,
} from "../components/ui";
import { DEFAULT_LEAD_STATUSES, useCategories, useMyLeadStatuses, useRunNow, useSettingsQuery } from "../lib/queries";
import Leads from "./Leads";
import Review from "./Review";
import WebsitesList from "../components/WebsitesList";

type CardKey = "qualified" | "review" | "website";

const NO_FILTERS: OverviewFilters = { main_category: "", city: "", status: "", priority: "", website: "", group: "" };

const PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;
type Priority = (typeof PRIORITIES)[number];

const WEBSITE_LABELS = { with: "Has a website", without: "No website" } as const;
const GROUP_LABELS = { qualified: "Qualified leads", review: "Review required", website: "With websites" } as const;

const CARDS: {
  key: CardKey; title: string; hint: string; icon: ReactNode; tone: string;
  count: (t: OverviewData["totals"]) => number;
}[] = [
  {
    key: "qualified", title: "Qualified Leads", hint: "Confirmed to have no website",
    icon: <Users className="h-5 w-5" />, tone: "bg-indigo-50 text-indigo-600 ring-indigo-100",
    count: (t) => t.qualified_leads,
  },
  {
    key: "review", title: "Review Required", hint: "Waiting for a manual check",
    icon: <ClipboardCheck className="h-5 w-5" />, tone: "bg-amber-50 text-amber-600 ring-amber-100",
    count: (t) => t.review_pending,
  },
  {
    key: "website", title: "With Websites", hint: "Found to have their own website",
    icon: <Globe className="h-5 w-5" />, tone: "bg-emerald-50 text-emerald-600 ring-emerald-100",
    count: (t) => t.with_website,
  },
];

/** One of the three Overview cards: the whole card opens its popup. */
function LeadCard({ title, hint, icon, tone, value, onOpen }: {
  title: string; hint: string; icon: ReactNode; tone: string; value: number; onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${title}: ${formatNumber(value)}. Open the list.`}
      className="group flex h-full w-full cursor-pointer flex-col rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className={clsx("rounded-lg p-2.5 ring-1", tone)}>{icon}</div>
        <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-500" />
      </div>
      <div className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">{formatNumber(value)}</div>
      <div className="mt-1 text-sm font-medium text-slate-800">{title}</div>
      <div className="text-xs text-slate-500">{hint}</div>
      <div className="mt-4 text-xs font-medium text-indigo-600 opacity-80 transition group-hover:opacity-100">View records</div>
    </button>
  );
}

/** Filter button with a panel: edits a draft, Apply sets the active filters. */
function FilterMenu({ value, onApply, options }: {
  value: OverviewFilters;
  onApply: (f: OverviewFilters) => void;
  options: { categories: string[]; statuses: string[]; cities: string[]; priorities: string[] };
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLDivElement>(null);
  const active = Object.values(value).filter(Boolean).length;

  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const set = <K extends keyof OverviewFilters>(k: K, v: OverviewFilters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const apply = (f: OverviewFilters) => { onApply(f); setOpen(false); };

  return (
    <div className="relative" ref={ref}>
      <Button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        icon={<Filter className="h-4 w-4" />}
        className={clsx(active > 0 && "border-indigo-300 text-indigo-700")}
      >
        Filter
        {active > 0 && (
          <span className="ml-1 rounded-full bg-indigo-600 px-1.5 text-xs font-semibold text-white">{active}</span>
        )}
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Overview filters"
          className="anim-pop fixed inset-x-4 top-20 z-40 rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-sm font-semibold text-slate-900">Filter the Overview</p>
            <p className="text-xs text-slate-500">Applies to the three cards, their lists and the priority chart.</p>
          </div>
          <div className="max-h-[60vh] space-y-3 overflow-y-auto px-4 py-3">
            <Field label="Business category">
              {(id) => (
                <Select id={id} value={draft.main_category} onChange={(e) => set("main_category", e.target.value)}>
                  <option value="">All categories</option>
                  {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Location">
              {(id) => (
                <Select id={id} value={draft.city} onChange={(e) => set("city", e.target.value)}>
                  <option value="">All locations</option>
                  {options.cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Lead status" hint="Only qualified leads have a lead status.">
              {(id) => (
                <Select id={id} value={draft.status} onChange={(e) => set("status", e.target.value)}>
                  <option value="">All statuses</option>
                  {options.statuses.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Priority" hint="Only qualified leads have a priority.">
              {(id) => (
                <Select id={id} value={draft.priority} onChange={(e) => set("priority", e.target.value as OverviewFilters["priority"])}>
                  <option value="">All priorities</option>
                  {options.priorities.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Website availability">
              {(id) => (
                <Select id={id} value={draft.website} onChange={(e) => set("website", e.target.value as OverviewFilters["website"])}>
                  <option value="">Any</option>
                  <option value="with">{WEBSITE_LABELS.with}</option>
                  <option value="without">{WEBSITE_LABELS.without}</option>
                </Select>
              )}
            </Field>
            <Field label="Lead qualification">
              {(id) => (
                <Select id={id} value={draft.group} onChange={(e) => set("group", e.target.value as OverviewFilters["group"])}>
                  <option value="">All</option>
                  <option value="qualified">{GROUP_LABELS.qualified}</option>
                  <option value="review">{GROUP_LABELS.review}</option>
                  <option value="website">{GROUP_LABELS.website}</option>
                </Select>
              )}
            </Field>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
            <Button variant="ghost" size="sm" onClick={() => setDraft(NO_FILTERS)}>Clear</Button>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setOpen(false)}>Cancel</Button>
              <Button size="sm" variant="primary" onClick={() => apply(draft)}>Apply</Button>
            </div>
          </div>
        </div>
      )}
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
        <span key={c.key} className="anim-fade inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 py-1 pl-3 pr-1 text-xs text-indigo-900">
          <span className="truncate"><span className="text-indigo-700/80">{c.label}:</span> <span className="font-medium">{c.text}</span></span>
          <button
            type="button"
            onClick={() => onChange({ ...value, [c.key]: "" })}
            className="shrink-0 rounded-full p-0.5 text-indigo-400 transition hover:bg-indigo-100 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 hover:underline"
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

/** Qualified leads of one priority (or all), with the other active filters. */
function PriorityList({ priority, filters }: { priority: Priority | "ALL"; filters: OverviewFilters }) {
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
      initial={{
        main_category: filters.main_category, city: filters.city, status: filters.status,
        priority: priority === "ALL" ? filters.priority : priority,
      }}
      scope={{ website: filters.website || undefined }}
    />
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-800">{value}</span>
    </div>
  );
}

export default function Overview() {
  const [filters, setFilters] = useState<OverviewFilters>(NO_FILTERS);
  const [openCard, setOpenCard] = useState<CardKey | null>(null);
  const [openPriority, setOpenPriority] = useState<Priority | "ALL" | null>(null);
  const filtered = Object.values(filters).some(Boolean);

  const q = useQuery({
    queryKey: ["overview", filters],
    queryFn: () => api<OverviewData>("getOverview", filters),
    refetchInterval: 60_000, // keeps the counts current (replaces the old Refresh button)
    placeholderData: keepPreviousData,
  });
  const settings = useSettingsQuery();
  const runNow = useRunNow();
  const catalog = useCategories();
  const mine = useMyLeadStatuses();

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
    <PageHeader title="Overview" description="A summary of everything the lead finder has done so far." actions={filterMenu} />
  );

  if (q.isError && !d) {
    return <>{header}<ActiveFilters value={filters} onChange={setFilters} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  }

  const priorityMax = Math.max(1, ...PRIORITIES.map(p => d?.leads_by_priority[p] ?? 0));
  const priorityTotal = PRIORITIES.reduce((sum, p) => sum + (d?.leads_by_priority[p] ?? 0), 0);
  const latest = d?.latest_execution;
  const auto = d?.automation;
  const card = CARDS.find((c) => c.key === openCard);

  return (
    <>
      {header}
      <ActiveFilters value={filters} onChange={setFilters} />

      <div className={clsx("grid grid-cols-1 gap-4 sm:grid-cols-3 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
        {!t ? CARDS.map((c) => <Skeleton key={c.key} className="h-[190px] rounded-xl" />) : CARDS.map((c) => (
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
          <>{card.hint}{filtered && <span className="text-indigo-600"> · {filterSummary(filters)}</span>}</>
        )}
      >
        {/* key: a fresh list (filters, search, page) each time a popup opens with other filters */}
        {card && <CardList key={card.key + JSON.stringify(filters)} card={card.key} filters={filters} />}
      </Dialog>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card
          title={filtered ? "Leads by priority (filtered)" : "Leads by priority"}
          className="lg:col-span-2"
          action={d && (
            <button
              type="button"
              onClick={() => setOpenPriority("ALL")}
              aria-haspopup="dialog"
              className="text-xs font-medium text-indigo-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              View all {formatNumber(priorityTotal)}
            </button>
          )}
        >
          {!d ? <Skeleton className="h-24" /> : (
            <div className={clsx("space-y-1 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
              {PRIORITIES.map(p => {
                const n = d.leads_by_priority[p] ?? 0;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setOpenPriority(p)}
                    aria-haspopup="dialog"
                    aria-label={`${humanize(p)} priority: ${formatNumber(n)} leads. Open the list.`}
                    className="group block w-full cursor-pointer rounded-lg px-2 py-2 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <span className="font-medium text-slate-700 group-hover:text-indigo-700">{humanize(p)}</span>
                      <span className="flex items-center gap-1 text-slate-500">
                        {formatNumber(n)}
                        <ArrowRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-500" />
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-100">
                      <div
                        className={p === "HIGH" ? "h-2.5 rounded-full bg-emerald-500" : p === "MEDIUM" ? "h-2.5 rounded-full bg-amber-400" : "h-2.5 rounded-full bg-slate-400"}
                        style={{ width: `${(n / priorityMax) * 100}%` }}
                      />
                    </div>
                  </button>
                );
              })}
              <p className="px-2 pt-2 text-xs text-slate-500">High = phone and email, Medium = phone only, Low = no phone yet. Select a priority to see its leads.</p>
            </div>
          )}
        </Card>

        <Dialog
          open={openPriority !== null}
          onClose={() => setOpenPriority(null)}
          title={openPriority === "ALL" || openPriority === null ? "Qualified leads by priority" : `${humanize(openPriority)} priority leads`}
          size="xl"
          description={openPriority && (
            <>
              {openPriority === "ALL"
                ? `${formatNumber(priorityTotal)} leads across all priorities`
                : `${formatNumber(d?.leads_by_priority[openPriority] ?? 0)} leads with ${humanize(openPriority).toLowerCase()} priority`}
              {filtered && <span className="text-indigo-600"> · {filterSummary(filters)}</span>}
            </>
          )}
        >
          {openPriority && <PriorityList key={openPriority + JSON.stringify(filters)} priority={openPriority} filters={filters} />}
        </Dialog>

        <Card title="Run statistics">
          {!d ? <Skeleton className="h-24" /> : (
            <div className="divide-y divide-slate-100">
              <Row label="Businesses checked" value={formatNumber(d.totals.businesses_checked)} />
              <Row label="Total discovered" value={formatNumber(d.totals.total_discovered)} />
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

    </>
  );
}
