import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import clsx from "clsx";
import { ArrowRight, Bookmark, ClipboardCheck, Compass, Filter, Globe, Loader2, MousePointerClick, Play, RefreshCw, RotateCcw, Square, Users, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PersonFilter, TeamFollowList, useTeamFollowAlerts } from "../components/TeamParts";
import AdminWelcome from "../components/AdminWelcome";
import { usePersistedState } from "../lib/hooks";
import type { CategoryCatalog, FollowUpItem, FollowUpList, Overview as OverviewData, OverviewFilters, SavedFilter, SavedFilterValue, SearchConfig, Settings } from "../lib/types";
import { EMPTY_DISCOVERY, RADIUS_OPTIONS, fromStored, toParams, toStored, validateDiscovery, type FormErrors, type FormState } from "../lib/discovery";
import { DiscoveryFields } from "../components/DiscoveryFields";
import { SCHEDULE_LABELS, formatDate, formatDay, formatNumber, humanize } from "../lib/format";
import {
  Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, ExecutionBadge, Field, Input, PageHeader, Skeleton, Switch, cardClass, focusRing, showError,
} from "../components/ui";
import { DEFAULT_LEAD_STATUSES, useCategories, useMyLeadStatuses, prefetchLead, useRecentlyQueued, useRunNow, useSettingsQuery, useStopRun } from "../lib/queries";
import Leads from "./Leads";
import { NAME_MAX, SAVED_FILTERS_KEY, SavedFiltersDropdown, cleanName, noFilters, sameFilters, useSavedFilters } from "../components/SavedFilters";
import Review from "./Review";
import WebsitesList from "../components/WebsitesList";
import { WhatsAppLauncher } from "../components/whatsapp/Launcher";

type CardKey = "qualified" | "review" | "website";

const NO_FILTERS: OverviewFilters = { main_category: "", subcategory: "", city: "", status: "", priority: "", website: "", group: "" };

const PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;
/** Dot colours for the default lead statuses (design tokens); other statuses cycle through EXTRA_DOTS. */
const STATUS_DOTS: Record<string, string> = {
  NEW: "bg-brand-500", CONTACTED: "bg-gold-500", FOLLOW_UP: "bg-warning-400", INTERESTED: "bg-forest-600",
  CONVERTED: "bg-success-500", NOT_INTERESTED: "bg-ink-400", INVALID: "bg-danger-500",
};
const EXTRA_DOTS = ["bg-brand-300", "bg-gold-400", "bg-forest-600", "bg-ink-500"];
const statusDot = (status: string, extraIndex: number) => STATUS_DOTS[status] ?? EXTRA_DOTS[extraIndex % EXTRA_DOTS.length];
/** Rows shown on the card itself; the popup lists every status. */
const CARD_STATUS_ROWS = 3;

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
        "group flex w-full cursor-pointer items-center gap-3.5 bg-gradient-to-br from-white to-ink-50/70 px-4 py-3 text-left",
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

/** Filter button and popup. Two sections: Discovery configuration (search for new businesses) and Lead filters (what the Overview shows). */
function FilterMenu({ value, onApply, options, catalog, runNow, openSignal, savedSignal, automationOn }: {
  /** The global automation (schedule) state; undefined while loading. */
  automationOn?: boolean;
  value: OverviewFilters;
  onApply: (f: OverviewFilters) => void;
  options: { categories: string[]; statuses: string[]; cities: string[]; priorities: string[] };
  catalog?: CategoryCatalog;
  runNow: ReturnType<typeof useRunNow>;
  /** Increase to open the popup from elsewhere (the discovery banner). */
  openSignal: number;
  /** changes when "Saved filters and discoveries" is clicked: opens the popup with the saved list showing */
  savedSignal: number;
}) {
  const { can, isAdmin } = useAuth();
  const people = useQuery({ queryKey: ["users"], queryFn: () => api<{ email: string; full_name: string }[]>("listUsers", {}), enabled: isAdmin, staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);                       // lead filters
  // Remembered while you visit other pages and come back (see usePersistedState).
  const [discovery, setDiscovery] = usePersistedState<FormState>("overview.discovery", EMPTY_DISCOVERY);   // the search; kept between openings
  const [customRadius, setCustomRadius] = usePersistedState("overview.customRadius", false);
  const [pinnedId, setPinnedId] = usePersistedState("overview.pinnedId", "");
  const [errors, setErrors] = useState<FormErrors>({});
  const [loaded, setLoaded] = usePersistedState<SavedFilter | null>("overview.loaded", null);   // the saved filter picked last: Save updates it
  const [naming, setNaming] = useState<string | null>(null);   // name typed in the "Name this filter" pop-up
  const [saveError, setSaveError] = useState("");
  const [replace, setReplace] = useState<string | null>(null);
  const runAfterSave = useRef(false);   // "Run & Save": start the search once the filter is saved
  const qc = useQueryClient();
  const active = Object.values(value).filter(Boolean).length;
  const saved = useSavedFilters(open);

  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  const [showSaved, setShowSaved] = useState(false);
  useEffect(() => { if (openSignal > 0) { setShowSaved(false); setOpen(true); } }, [openSignal]);
  useEffect(() => { if (savedSignal > 0) { setShowSaved(true); setOpen(true); } }, [savedSignal]);
  useEffect(() => { if (!open) setShowSaved(false); }, [open]);

  const set = <K extends keyof OverviewFilters>(k: K, v: OverviewFilters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // What to search for is the Business category filter below; the popup's search fields add the place, radius and result count.
  const pickedMain = catalog?.mains.find((m) => m.name === draft.main_category);
  const subOptions = pickedMain?.subs ?? [];
  const pickedSub = subOptions.find((s) => s.name === draft.subcategory);
  const search: FormState = {
    ...discovery, custom: false, business_category: "",
    categories: pickedMain ? { all: false, mains: [pickedMain.id], subs: pickedSub ? [pickedSub.id] : subOptions.map((s) => s.id) } : { all: false, mains: [], subs: [] },
  };
  const current: SavedFilterValue = { ...draft, discovery: toStored(search, pinnedId) };
  const close = () => { runAfterSave.current = false; setNaming(null); setSaveError(""); setOpen(false); };
  const cancelNaming = () => { runAfterSave.current = false; setNaming(null); setSaveError(""); };

  const load = (f: SavedFilterValue, from?: SavedFilter) => {
    setLoaded(from ?? null);
    const { discovery: d, ...lead } = f;
    setDraft({ ...NO_FILTERS, ...lead });
    const form = fromStored(d);
    if (!d && lead.city) form.target_city = lead.city;   // a filter saved without a search: its city is the Location
    setDiscovery(form);
    setCustomRadius(Boolean(form.radius_km) && !RADIUS_OPTIONS.includes(form.radius_km));
    setPinnedId(d?.place_id ?? "");
    setErrors({});
  };
  const clear = () => { setLoaded(null); setDraft(NO_FILTERS); setDiscovery({ ...EMPTY_DISCOVERY }); setCustomRadius(false); setPinnedId(""); setErrors({}); };

  // Save: stores every field (search and lead filters) as a saved filter and applies the lead filters to the Overview. Same backend action and cache as the Saved filters list.
  const save = useMutation({
    mutationFn: (p: { name: string; filter: SavedFilterValue; overwrite?: boolean }) =>
      api<{ saved?: SavedFilter; filters: SavedFilter[] }>("saveSavedFilter", p),
    onSuccess: (r, p) => {
      qc.setQueryData(SAVED_FILTERS_KEY, r.filters);
      setReplace(null); setNaming(null); setSaveError("");
      toast.success(p.overwrite ? `Filter "${p.name}" updated` : `Filter "${p.name}" saved`);
      onApply(draft);   // Save also applies the selection to the Overview; the filter popup stays open
      if (r.saved) setLoaded(r.saved);   // later Saves update this filter
      if (runAfterSave.current) { runAfterSave.current = false; run.mutate(); }
    },
    onError: (err, p) => {
      if (err instanceof ApiError && err.code === "DUPLICATE" && !p.overwrite) { setReplace(p.name); return; }
      setReplace(null);
      if (naming === null) { showError(err); return; }   // updated in place: no name box to show the error in
      if (err instanceof ApiError && err.code === "UNKNOWN_ACTION") setSaveError("Saving filters needs the latest Apps Script deployment.");
      else setSaveError(err instanceof Error ? err.message : "Could not save the filter.");
    },
  });
  // A filter picked from the list is updated ("Save"); anything else is saved as a new filter ("Save filter").
  const updating = Boolean(loaded && (saved.data ?? []).some((f) => f.filter_id === loaded.filter_id));
  const onSaveClick = () => {
    if (noFilters(current)) { toast.error("Choose at least one setting to save."); return; }
    // A filter picked from the list is updated in place, without asking for a name.
    const picked = loaded && (saved.data ?? []).find((f) => f.filter_id === loaded.filter_id);
    if (picked && sameFilters(picked.filter, current)) { toast.info("Nothing to update"); return; }
    if (picked) { setSaveError(""); save.mutate({ name: picked.name, filter: current, overwrite: true }); return; }
    const selected = (saved.data ?? []).find((f) => sameFilters(f.filter, current));
    setSaveError(""); setNaming(selected?.name ?? "");
  };
  const saveNamed = () => {
    if (save.isPending) return;
    const name = cleanName(naming ?? "");
    if (!name) { setSaveError("Enter a name."); return; }
    if (name.length > NAME_MAX) { setSaveError(`Use at most ${NAME_MAX} characters.`); return; }
    setSaveError("");
    save.mutate({ name, filter: current });
  };

  // Run Discovery: checks the search fields, saves the search (updating the one this filter is linked to), then starts it right away.
  const run = useMutation({
    mutationFn: async () => {
      // Run uses only the place, category, subcategory, radius and maximum results. The automation switch is global, not part of the search.
      const params = { ...toParams(search, catalog), enabled: true, place_id: pinnedId || undefined };
      let config: SearchConfig;
      try {
        config = await api<SearchConfig>("saveConfig", params);
      } catch (err) {
        if (!(err instanceof ApiError && err.code === "NOT_FOUND" && discovery.config_id)) throw err;
        const { config_id: _gone, ...fresh } = params;   // the linked search was deleted: make a new one
        config = await api<SearchConfig>("saveConfig", fresh);
      }
      await runNow.mutateAsync(config.config_id);
      return config;
    },
    onSuccess: (config) => {
      setDiscovery((d) => ({ ...d, config_id: config.config_id }));
      void qc.invalidateQueries({ queryKey: ["configs"] });
      close();
    },
    onError: showError,
  });
  const automation = useMutation({
    mutationFn: (on: boolean) => api<Settings>(on ? "startAutomation" : "stopAutomation"),
    onSuccess: (s) => {
      void qc.invalidateQueries({ queryKey: ["overview"] }); void qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success(s.automation.enabled ? "Automation is ON" : "Automation is OFF");
    },
    onError: showError,
  });
  // New filter: one button that asks for the name, saves the filter, then runs the search.
  const onRunSaveClick = () => {
    const next = validateDiscovery(search, catalog, { customRadius });
    setErrors(next);
    if (Object.keys(next).length) { toast.error("Check the highlighted search fields."); return; }
    runAfterSave.current = true;
    const selected = (saved.data ?? []).find((f) => sameFilters(f.filter, current));
    setSaveError(""); setNaming(selected?.name ?? "");
  };
  const onRunClick = () => {
    const next = validateDiscovery(search, catalog, { customRadius });
    setErrors(next);
    if (Object.keys(next).length) { toast.error("Check the highlighted search fields."); return; }
    run.mutate();
  };

  return (
    <>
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

      <Dialog
        open={open}
        onClose={close}
        blurBackdrop
        size="md"
        side
        title="Filter & discovery"
        description="Search for new businesses, or filter the leads you already have."
        footer={<>
          <Button variant="ghost" onClick={clear} disabled={run.isPending} icon={<RotateCcw className="h-4 w-4" />}>Clear</Button>
          <span className="flex-1" />
          {!updating ? (
            <Button variant="primary" onClick={onRunSaveClick} disabled={run.isPending || save.isPending} icon={<Play className="h-4 w-4" />}>
              {run.isPending ? "Starting…" : "Run & Save"}
            </Button>
          ) : <>
          <Button onClick={() => { onApply(draft); close(); }} disabled={run.isPending}>Apply</Button>
          <Button onClick={onSaveClick} disabled={run.isPending || save.isPending} icon={<Bookmark className="h-4 w-4" />}
            className="border-gold-500! bg-white text-gold-600! hover:border-gold-600! hover:bg-gold-400/10">{updating ? "Save" : "Save filter"}</Button>
          <Button variant="primary" onClick={onRunClick} loading={run.isPending} icon={<Play className="h-4 w-4" />}>
            {run.isPending ? "Starting…" : "Run"}
          </Button>
          </>}
        </>}
      >
        <div className="space-y-5">
          <div>
            <p className={panelLabel}>Saved filters</p>
            <SavedFiltersDropdown current={current} onPick={load} startOpen={showSaved} />
            <p className="mt-1 text-xs text-ink-500">Picking one fills in every field below. Nothing runs until you click Run.</p>
          </div>

          <DiscoveryFields
              part="where"
              form={discovery}
              onChange={(patch) => {
                setDiscovery((d) => ({ ...d, ...patch }));
                // One Location field: the same place also filters the leads already found.
                // A district or state picked on the map has no city: filter by that name instead (leads keep the place they were searched in).
                if ("target_city" in patch) set("city", (patch.target_city || patch.target_district || patch.target_state || "").trim());
              }}
              errors={errors}
              onClearError={(k) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e))}
              customRadius={customRadius} onCustomRadius={setCustomRadius}
              pinnedId={pinnedId} onPin={setPinnedId}
            />

          <div className="grid gap-x-6 gap-y-3.5 border-t border-ink-100 pt-4 sm:grid-cols-2">
              <PanelField label="Business category">
                {(id) => (<>
                  <select id={id} className={panelSelect(draft.main_category)} value={draft.main_category} onChange={(e) => { setDraft((d) => ({ ...d, main_category: e.target.value, subcategory: "" })); setErrors((er) => (er.categories ? { ...er, categories: undefined } : er)); }}>
                    <option value="">All categories</option>
                    {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {errors.categories && <p className="mt-1 text-xs text-danger-600" role="alert">Pick a Business category to search for.</p>}
                </>)}
              </PanelField>
              <PanelField label="Subcategory">
                {(id) => (
                  <select id={id} className={panelSelect(draft.subcategory)} value={draft.subcategory} disabled={!pickedMain} onChange={(e) => set("subcategory", e.target.value)}>
                    <option value="">{pickedMain ? "All subcategories" : "Pick a category first"}</option>
                    {subOptions.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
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
              <PanelField label="Website availability">
                {(id) => (
                  <select id={id} className={panelSelect(draft.website)} value={draft.website} onChange={(e) => set("website", e.target.value as OverviewFilters["website"])}>
                    <option value="">Any</option>
                    <option value="with">{WEBSITE_LABELS.with}</option>
                    <option value="without">{WEBSITE_LABELS.without}</option>
                  </select>
                )}
              </PanelField>
              {isAdmin && (
                <PanelField label="Discovered by">
                  {(id) => (
                    <select id={id} className={panelSelect(draft.discovered_by ?? "")} value={draft.discovered_by ?? ""} onChange={(e) => set("discovered_by", e.target.value)}>
                      <option value="">Anyone</option>
                      {(people.data ?? []).map((u) => <option key={u.email} value={u.email}>{u.full_name || u.email}</option>)}
                      <option value="__none__">Unattributed</option>
                    </select>
                  )}
                </PanelField>
              )}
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

          <DiscoveryFields
            part="limits"
            form={discovery}
            onChange={(patch) => setDiscovery((d) => ({ ...d, ...patch }))}
            errors={errors}
            onClearError={(k) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e))}
            customRadius={customRadius} onCustomRadius={setCustomRadius}
            pinnedId={pinnedId} onPin={setPinnedId}
          />

          <div className="flex flex-wrap items-center gap-3 rounded-control border border-ink-100 bg-ink-50/60 px-3 py-2">
            {can("MANAGE_GLOBAL_SETTINGS") ? (
              <Switch checked={automationOn === true} disabled={automationOn === undefined || automation.isPending} onChange={(v) => automation.mutate(v)} label="Automation" />
            ) : null}
            <span className="text-[13px] text-ink-700">
              {automationOn ? "On: enabled searches also run on the schedule" : "Off: searches run only when you click Run"}
            </span>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={naming !== null && replace === null}
        onClose={cancelNaming}
        title="Name this filter"
        size="sm"
        footer={<>
          <Button onClick={cancelNaming} disabled={save.isPending}>Cancel</Button>
          <Button variant="primary" onClick={saveNamed} aria-busy={save.isPending || undefined}
            icon={save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}>Save</Button>
        </>}
      >
        <Field label="Filter name" hideLabel error={saveError}>
          {(id) => (
            <Input
              id={id} autoFocus value={naming ?? ""} maxLength={NAME_MAX + 10} placeholder="e.g. Kochi tailors"
              aria-invalid={saveError ? true : undefined}
              onChange={(e) => { setNaming(e.target.value); setSaveError(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveNamed(); } }}
            />
          )}
        </Field>
      </Dialog>
      <ConfirmDialog
        open={replace !== null}
        onClose={() => { runAfterSave.current = false; setReplace(null); }}
        onConfirm={() => replace && save.mutate({ name: replace, filter: current, overwrite: true })}
        loading={save.isPending}
        title="Replace saved filter?"
        message={<>You already have a filter named <b>{replace}</b>. Replace it with these settings?</>}
        confirmLabel="Replace"
      />
    </>
  );
}

/** Active filters as one line of text, e.g. "Fashion & Clothing · Kochi". */
function filterSummary(f: OverviewFilters) {
  return [
    f.main_category, f.subcategory, f.city, f.status && humanize(f.status), f.priority && `${humanize(f.priority)} priority`,
    f.website && WEBSITE_LABELS[f.website], f.group && GROUP_LABELS[f.group],
    f.discovered_by && (f.discovered_by === "__none__" ? "Unattributed" : `found by ${f.discovered_by}`),
  ].filter(Boolean).join(" · ");
}

/** Active filters as removable capsules under the Filter button; Reset all when there are several. */
function ActiveFilters({ value, onChange }: { value: OverviewFilters; onChange: (f: OverviewFilters) => void }) {
  const chips: { key: keyof OverviewFilters; label: string; text: string }[] = [];
  if (value.main_category) chips.push({ key: "main_category", label: "Category", text: value.main_category });
  if (value.subcategory) chips.push({ key: "subcategory", label: "Subcategory", text: value.subcategory });
  if (value.city) chips.push({ key: "city", label: "Location", text: value.city });
  if (value.status) chips.push({ key: "status", label: "Lead status", text: humanize(value.status) });
  if (value.priority) chips.push({ key: "priority", label: "Priority", text: humanize(value.priority) });
  if (value.website) chips.push({ key: "website", label: "Website", text: WEBSITE_LABELS[value.website] });
  if (value.group) chips.push({ key: "group", label: "Qualification", text: GROUP_LABELS[value.group] });
  if (value.discovered_by) chips.push({ key: "discovered_by", label: "Discovered by", text: value.discovered_by === "__none__" ? "Unattributed" : value.discovered_by });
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

/** Administrators: the list behind a card, with a "Found by" row of people above it. Everyone else: just the list. */
function CardListWithPeople({ card, filters }: { card: CardKey; filters: OverviewFilters }) {
  const { isAdmin } = useAuth();
  const [person, setPerson] = useState(filters.discovered_by ?? "");
  if (!isAdmin || card === "website" || (filters.group && filters.group !== card)) return <CardList card={card} filters={filters} />;
  return (
    <>
      <PersonFilter kind={card} value={person} onChange={setPerson} />
      <CardList key={person} card={card} filters={{ ...filters, discovered_by: person }} />
    </>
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
    return <Leads embedded initial={{ main_category: filters.main_category, subcategory: filters.subcategory, city: filters.city, status: filters.status, priority: filters.priority }} scope={{ website, discovered_by: filters.discovered_by || undefined }} />;
  }
  if (card === "review") {
    return <Review embedded initial={{ city: filters.city }} scope={{ main_category: filters.main_category || undefined, subcategory: filters.subcategory || undefined, website, discovered_by: filters.discovered_by || undefined }} />;
  }
  return <WebsitesList scope={{ main_category: filters.main_category || undefined, subcategory: filters.subcategory || undefined, city: filters.city || undefined, website }} />;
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
      initial={{ main_category: filters.main_category, subcategory: filters.subcategory, city: filters.city, status: status || filters.status, priority: filters.priority }}
      scope={{ website: filters.website || undefined, discovered_by: filters.discovered_by || undefined }}
    />
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5 text-[13px]">
      <span className="text-ink-500">{label}</span>
      <span className="text-right font-medium text-ink-800">{value}</span>
    </div>
  );
}

const SEEN_KEY = "blf_followups_seen";

/** Today's and missed follow-ups of the signed-in user, as two separate cards (same list as the bell; no extra server call). */
function FollowUpsCard() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const team = useTeamFollowAlerts(isAdmin);
  const [open, setOpen] = useState<null | "today" | "missed">(null);
  // Follow-ups already looked at (id + date): the red mark is off for them, and comes back for new or rescheduled ones.
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"); } catch { return []; } });
  const mark = (i: Row) => i.business_id + "|" + i.follow_up_date;
  const q = useQuery({ queryKey: ["follow-ups"], queryFn: () => api<FollowUpList>("listFollowUps"), refetchInterval: 5 * 60_000, refetchOnWindowFocus: true, enabled: !isAdmin });
  type Row = { business_id: string; business_name: string; follow_up_date: string; who?: string };
  const items = q.data?.items ?? [];
  // Administrators see everyone's follow-ups (with who owns each); everyone else sees their own.
  const lists: { today: Row[]; missed: Row[] } = isAdmin
    ? {
        today: (team.data?.due_today ?? []).map((m) => ({ business_id: m.lead_id, business_name: m.business_name, follow_up_date: m.follow_up_date, who: m.assigned_to_name })),
        missed: (team.data?.missed ?? []).map((m) => ({ business_id: m.lead_id, business_name: m.business_name, follow_up_date: m.follow_up_date, who: m.assigned_to_name })),
      }
    : { today: items.filter((i) => !i.overdue), missed: items.filter((i) => i.overdue) };
  const totals = { today: isAdmin ? team.data?.due_today_count ?? 0 : lists.today.length, missed: isAdmin ? team.data?.missed_count ?? 0 : lists.missed.length };
  const ready = isAdmin ? Boolean(team.data) : Boolean(q.data);
  const TITLES = { today: "Today's follow-ups", missed: "Missed follow-ups" };

  const openList = (kind: "today" | "missed") => {
    setOpen(kind);
    const next = Array.from(new Set([...seen, ...lists[kind].map(mark)]));   // only the card that was opened
    setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next.slice(-500))); } catch { /* storage full or blocked: the mark just returns next visit */ }
  };
  const card = (kind: "today" | "missed") => {
    const list = lists[kind];
    const total = totals[kind];
    const red = list.some((i) => !seen.includes(mark(i)));
    return (
      <div key={kind} role="button" tabIndex={0} aria-haspopup="dialog" onClick={() => openList(kind)}
        aria-label={`${TITLES[kind]}: ${total}. Open the list.`}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openList(kind); } }}
        className={clsx("cursor-pointer rounded-card transition-shadow duration-200 hover:shadow-pop", focusRing)}>
        <Card compact className="h-full" title={
          <span className="inline-flex items-center gap-2">
            {TITLES[kind]}
            {red && (
              <span className="relative inline-flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger-500 opacity-60" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger-600" />
              </span>
            )}
          </span>
        } action={<span className={clsx("tabular rounded-full px-2 text-xs font-semibold", red ? (kind === "missed" ? "bg-danger-50 text-danger-700" : "bg-brand-50 text-brand-700") : "bg-ink-100 text-ink-500")}>{total}</span>}>
          {!ready ? <Skeleton className="h-6" /> : !isAdmin && q.data?.disabled ? (
            <p className="text-xs text-ink-500">Alerts are off in Scheduler.</p>
          ) : total === 0 ? <p className="text-xs text-ink-400">None</p> : (
            <ul className="divide-y divide-ink-100">
              {list.slice(0, 2).map((i) => (
                <li key={i.business_id} className="flex items-center justify-between gap-2 py-0.5 text-[13px]">
                  <span className="truncate font-medium text-ink-800">{i.business_name || "—"}{i.who && <span className="ml-1.5 text-xs font-normal text-ink-500">· {i.who}</span>}</span>
                  <span className="shrink-0 text-xs text-ink-500">{formatDay(i.follow_up_date)}</span>
                </li>
              ))}
              {total > 2 && <li className="pt-0.5 text-xs text-ink-500">+ {total - 2} more</li>}
            </ul>
          )}
        </Card>
      </div>
    );
  };
  const row = (i: FollowUpItem) => {
    const to = `/leads?lead=${encodeURIComponent(i.business_id)}`;
    return (
      <li key={i.business_id} className="px-2 py-2">
        <div className="flex items-center justify-between gap-2">
          <Link to={to} onMouseEnter={() => prefetchLead(queryClient, i.business_id)} onFocus={() => prefetchLead(queryClient, i.business_id)} onClick={() => { prefetchLead(queryClient, i.business_id); setOpen(null); }} className={clsx("min-w-0 truncate rounded-control text-sm font-medium text-ink-900 hover:text-brand-700 hover:underline", focusRing)}>{i.business_name || "—"}</Link>
          <span className={clsx("shrink-0 text-xs font-medium", i.overdue ? "text-ink-600" : "text-brand-700")}>{formatDay(i.follow_up_date)}</span>
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-500">
          {i.category && <span>{i.category}</span>}{i.phone && <span>{i.phone}</span>}
        </div>
        {i.remarks && <p className="mt-0.5 line-clamp-2 text-xs text-ink-600">{i.remarks}</p>}
      </li>
    );
  };
  return (
    <div className="grid grid-cols-2 gap-3 md:col-span-2 xl:col-span-5">
      {card("today")}
      {card("missed")}
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? TITLES[open] : ""} size="lg"
        description={open ? `${totals[open]} follow-up${totals[open] === 1 ? "" : "s"}${isAdmin ? " across the team" : ""}` : undefined}>
        {open && isAdmin && <TeamFollowList key={open} status={open === "missed" ? "MISSED" : "DUE_TODAY"} onNavigate={() => setOpen(null)} />}
        {open && !isAdmin && (lists[open].length === 0
          ? <p className="py-6 text-center text-sm text-ink-500">No follow-ups here. They appear when a lead has a follow-up date with the alert on.</p>
          : <ul className="divide-y divide-ink-100">{(lists[open] as FollowUpItem[]).map(row)}</ul>)}
      </Dialog>
    </div>
  );
}

/** One figure in the compact Run statistics grid. */
function Stat({ label, value, tone }: { label: string; value: number; tone?: "success" | "warning" | "danger" | "info" }) {
  return (
    <div className="rounded-control border border-ink-100 bg-gradient-to-br from-white to-ink-50 px-3 py-1.5">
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
function DiscoveryBanner({ configs, catalog, onSetUp, onSaved }: { configs?: SearchConfig[]; catalog?: CategoryCatalog; onSaved: () => void; onSetUp: () => void }) {
  const enabled = (configs ?? []).filter(c => c.enabled);
  return (
    <section aria-labelledby="discover-title" className="relative mb-3 overflow-hidden rounded-card bg-forest-900 text-white shadow-card">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,var(--color-forest-700)_0%,transparent_55%)]" />
      <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute -right-10 top-1/2 h-56 w-56 -translate-y-1/2 opacity-60" fill="none">
        <g stroke="var(--color-gold-500)">
          <circle cx="100" cy="100" r="92" strokeOpacity="0.14" /><circle cx="100" cy="100" r="64" strokeOpacity="0.2" /><circle cx="100" cy="100" r="36" strokeOpacity="0.28" />
        </g>
        <circle cx="54" cy="70" r="3" fill="var(--color-gold-400)" /><circle cx="140" cy="128" r="3" fill="var(--color-gold-400)" opacity="0.7" />
      </svg>
      <div className="relative flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gold-400/40 bg-white/[0.06] text-gold-400">
          <Compass className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="discover-title" className="text-[15px] font-semibold tracking-tight">Ready to discover new business opportunities?</h2>
          <p className="mt-0.5 text-sm text-white/70">Open Filter, choose the place and business type, then click Run to start finding businesses.</p>
          {configs && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-white/55">
              {enabled.length === 0 ? (
                <>No searches are scheduled yet. <button type="button" onClick={onSaved} className="font-medium text-gold-400 underline-offset-2 hover:underline">Saved filters and discoveries</button></>
              ) : (
                <>
                  <span className="font-medium text-gold-200">{enabled.length} active search{enabled.length === 1 ? "" : "es"}</span>
                  <span aria-hidden>·</span>
                  <span className="truncate">{searchLabel(enabled[0], catalog)}{enabled.length > 1 ? ` and ${enabled.length - 1} more` : ""}</span>
                  <span aria-hidden>·</span>
                  <button type="button" onClick={onSaved} className="font-medium text-gold-400 underline-offset-2 hover:underline">Saved filters and discoveries</button>
                </>
              )}
            </p>
          )}
        </div>
        <button
          type="button" onClick={onSetUp}
          className={clsx("inline-flex shrink-0 items-center gap-1.5 self-start rounded-control border border-gold-400/40 px-3 py-1.5 text-xs font-medium text-gold-200 transition-colors duration-200 hover:border-gold-400 hover:bg-white/[0.06] hover:text-white sm:self-center", focusRing)}
        >
          <MousePointerClick className="h-3.5 w-3.5" /> Open Filter &amp; Run
        </button>
      </div>
    </section>
  );
}

export default function Overview() {
  const { can, isAdmin } = useAuth();
  const [filters, setFilters] = usePersistedState<OverviewFilters>("overview.filters", NO_FILTERS);
  const [openCard, setOpenCard] = useState<CardKey | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusTab, setStatusTab] = useState("");
  const filtered = Object.values(filters).some(Boolean);

  const [filterOpenSignal, setFilterOpenSignal] = useState(0);
  const [savedSignal, setSavedSignal] = useState(0);
  const qc = useQueryClient();
  const runNow = useRunNow();
  // Sync: reloads the counts and every open list now, with the filters currently applied, so records a run has just added show up.
  const sync = useMutation({
    mutationFn: () => Promise.all(["overview", "leads", "review", "websites", "configs"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
    onSuccess: () => toast.success("Synced with the latest data"),
    onError: showError,
  });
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

  const d = q.data;
  const t = d?.totals;
  const statusOptions = Array.from(new Set([
    ...DEFAULT_LEAD_STATUSES, ...(d?.filter_options?.lead_statuses ?? []), ...(mine.data ?? []),
  ]));
  const filterMenu = (
    <FilterMenu
      value={filters}
      onApply={setFilters}
      catalog={catalog.data}
      runNow={runNow}
      automationOn={d?.automation?.enabled}
      openSignal={filterOpenSignal}
      savedSignal={savedSignal}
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
      title={isAdmin ? <AdminWelcome /> : "Overview"}
      actions={<>
        <Button onClick={() => sync.mutate()} loading={sync.isPending} icon={<RefreshCw className="h-4 w-4" />} title="Sync: reload with the filters applied" aria-label="Sync">{null}</Button>
        {filterMenu}
      </>}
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
    <div className="relative">
      {header}
      <ActiveFilters value={filters} onChange={setFilters} />
      <DiscoveryBanner configs={configs.data} catalog={catalog.data} onSetUp={() => setFilterOpenSignal((n) => n + 1)} onSaved={() => setSavedSignal((n) => n + 1)} />


      <Card title="Run statistics" compact className="mb-3">
        {!d ? <Skeleton className="h-12" /> : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
            <Stat label="Businesses checked" value={d.totals.businesses_checked} />
            <Stat label="Total discovered" value={d.totals.total_discovered} />
            <Stat label="Total runs" value={d.executions.total} />
            <Stat label="Success" value={d.executions.success} tone="success" />
            <Stat label="Partial" value={d.executions.partial} tone="warning" />
            <Stat label="Failed" value={d.executions.failed} tone="danger" />
            <Stat label="Running" value={d.executions.running} tone="info" />
          </div>
        )}
      </Card>
      <div className={clsx("grid grid-cols-1 gap-3 sm:grid-cols-3 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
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
        {card && <CardListWithPeople key={card.key + JSON.stringify(filters)} card={card.key} filters={filters} />}
      </Dialog>

      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12">
        {/* The whole card opens the popup */}
        <div
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          aria-label={`Leads by status: ${formatNumber(statusTotal)} leads. Open the list by status.`}
          onClick={openStatus}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openStatus(); } }}
          className={clsx("group/card cursor-pointer rounded-card transition-shadow duration-200 hover:shadow-pop xl:col-span-4", focusRing)}
        >
          <Card
            compact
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
              <div className={clsx("space-y-1 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
                {statusRows.slice(0, CARD_STATUS_ROWS).map((k) => {
                  const n = statusCounts[k];
                  const share = statusTotal ? Math.round((n / statusTotal) * 100) : 0;
                  return (
                    <div key={k}>
                      <div className="mb-0.5 flex items-center justify-between gap-3 text-xs">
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

        <Card title="Automation" compact className="xl:col-span-3" action={
          <span className="flex items-center gap-2">
            <Button id="overview-stop-run" size="sm" variant={auto?.job_in_progress || recentlyQueued ? "danger" : "danger-outline"} icon={<Square className="h-3.5 w-3.5" />} loading={stopRun.isPending} onClick={() => stopRun.mutate()}>Stop</Button>
            {can("MANAGE_GLOBAL_SETTINGS") && <Link to="/settings" className="text-xs font-medium text-brand-600 hover:underline">Scheduler</Link>}
          </span>}>
          {!auto ? <Skeleton className="h-32" /> : (
            <div className="space-y-1.5">
              <div className="divide-y divide-ink-100">
                <Row label="Status" value={auto.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>} />
                {can("MANAGE_GLOBAL_SETTINGS") && <>
                  <Row label="Schedule" value={SCHEDULE_LABELS[auto.schedule] ?? humanize(auto.schedule)} />
                  <Row label="Credits used today" value={`${formatNumber(auto.credits_used_today)} of ${settings.data ? formatNumber(settings.data.daily_credit_budget) : "…"}`} />
                </>}
                <Row label="Job in progress" value={auto.job_in_progress ? `${formatNumber(auto.job_in_progress.processed_so_far)} processed` : auto.queued ? "Queued, starting…" : "None"} />
              </div>
              {auto.job_in_progress?.note && <p className="text-xs text-warning-700">{auto.job_in_progress.note}</p>}
            </div>
          )}
        </Card>
        <FollowUpsCard />
        <Card title="Latest run" compact className="md:col-span-2 xl:col-span-12" action={<Link to="/executions" className="text-xs font-medium text-brand-600 hover:underline">All runs</Link>}>
          {!d ? <Skeleton className="h-32" /> : !latest ? (
            <p className="text-sm text-ink-500">No runs yet. Add a search on the Search Configuration page, then run it from Filter.</p>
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

      {/* WhatsApp button (bottom right): opens a panel with every lead and chat */}
      {can("ACCESS_WHATSAPP") && <WhatsAppLauncher />}
    </div>
  );
}
