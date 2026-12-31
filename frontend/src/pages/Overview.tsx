import { hasRestoredOverview } from "../lib/queryCache";
import { Suspense, lazy, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useIsFetching, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import clsx from "clsx";
import { ArrowRight, Bookmark, ClipboardCheck, Filter, Globe, Handshake, Loader2, Play, RefreshCw, RotateCcw, Square, Users, X } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PersonFilter } from "../components/TeamParts";
import DailyLeadsCard, { WaveLoader, warmDaily } from "../components/DailyLeadsCard";
import { FOLLOW_TITLE, FollowUpCards, FollowUpRows, KpiTile, LeadStatusCard, type FollowKind } from "../components/UserDashboard";
import ActivityFeed, { warmFeed } from "../components/ActivityFeed";
import TeamPulse, { warmPulse } from "../components/TeamPulse";
import AdminWelcome from "../components/AdminWelcome";
import { usePersistedState } from "../lib/hooks";
import type { CategoryCatalog, Overview as OverviewData, OverviewFilters, SavedFilter, SavedFilterValue, SearchConfig, Settings } from "../lib/types";
import { EMPTY_DISCOVERY, RADIUS_OPTIONS, fromStored, toParams, toStored, validateDiscovery, type FormErrors, type FormState } from "../lib/discovery";
import { DiscoveryFields } from "../components/DiscoveryFields";
import { formatDate, formatNumber, humanize } from "../lib/format";
import {
  Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, ExecutionBadge, Field, Input, PageHeader, Skeleton, Switch, darkCardClass, focusRing, showError,
} from "../components/ui";
import { DEFAULT_LEAD_STATUSES, useCategories, useMyLeadStatuses, useRecentlyQueued, useRunNow, useStopRun } from "../lib/queries";
import { NAME_MAX, SAVED_FILTERS_KEY, SavedFiltersDropdown, cleanName, noFilters, sameFilters, useSavedFilters } from "../components/SavedFilters";
import { useCountUp } from "../components/DailyLeadsCard";
import WebsitesList from "../components/WebsitesList";
import { WhatsAppLauncher } from "../components/whatsapp/Launcher";

// The popup lists are fetched once the page is up, not before it can be shown.
const loadLeads = () => import("./Leads");
const loadReview = () => import("./Review");
const Leads = lazy(loadLeads);
const Review = lazy(loadReview);

type CardKey = "qualified" | "converted" | "review" | "website";

const NO_FILTERS: OverviewFilters = { main_category: "", subcategory: "", city: "", status: "", priority: "", website: "", group: "" };

const PRIORITIES = ["HIGH", "MEDIUM", "LOW"] as const;

const WEBSITE_LABELS = { with: "Has a Website", without: "No Website" } as const;
const GROUP_LABELS = { qualified: "Without Website", review: "Review Required", website: "With Websites" } as const;

const CARDS: {
  key: CardKey; title: string; hint: string; icon: ReactNode; tone: string;
  count: (t: OverviewData["totals"], d: OverviewData) => number;
  userOnly?: boolean;
}[] = [
  {
    key: "converted", title: "Converted Clients", hint: "Leads that became clients", userOnly: true,
    icon: <Handshake className="h-[18px] w-[18px]" />, tone: "bg-white/10 text-gold-200 ring-white/15",
    count: (_, d) => d.leads_by_status.CONVERTED ?? 0,
  },
  {
    key: "qualified", title: "Without Website", hint: "Confirmed to have no website",
    icon: <Users className="h-[18px] w-[18px]" />, tone: "bg-white/10 text-gold-200 ring-white/15",
    count: (t) => t.qualified_leads,
  },
  {
    key: "review", title: "Review Required", hint: "Waiting for a manual check",
    icon: <ClipboardCheck className="h-[18px] w-[18px]" />, tone: "bg-white/10 text-warning-300 ring-white/15",
    count: (t) => t.review_pending,
  },
  {
    key: "website", title: "With Websites", hint: "Have their own website",
    icon: <Globe className="h-[18px] w-[18px]" />, tone: "bg-white/10 text-success-300 ring-white/15",
    count: (t) => t.with_website,
  },
];

/** One of the Overview cards: compact, the whole card opens its popup. */
function LeadCard({ title, hint, icon, tone, value, onOpen }: {
  title: string; hint: string; icon: ReactNode; tone: string; value: number; onOpen: () => void;
}) {
  const shown = useCountUp(value);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${title}: ${formatNumber(value)}. Open the list.`}
      className={clsx(
        darkCardClass,
        "group flex w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left",
        "transition-[transform,box-shadow,border-color] duration-200 ease-soft hover:-translate-y-px hover:border-gold-400 hover:shadow-card-hover active:translate-y-0",
        focusRing,
      )}
    >
      <span className={clsx("flex h-9 w-9 shrink-0 items-center justify-center rounded-control ring-1 ring-inset", tone)}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-ink-600">{title}</span>
        <span className="tabular block text-xl font-semibold leading-7 tracking-tight text-gold-200">{formatNumber(shown)}</span>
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
function FilterMenu({ value, onApply, options, catalog, runNow, automationOn }: {
  /** The global automation (schedule) state; undefined while loading. */
  automationOn?: boolean;
  value: OverviewFilters;
  onApply: (f: OverviewFilters) => void;
  options: { categories: string[]; statuses: string[]; cities: string[]; priorities: string[] };
  catalog?: CategoryCatalog;
  runNow: ReturnType<typeof useRunNow>;
}) {
  const { can, isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);                       // lead filters
  // Remembered while you visit other pages and come back (see usePersistedState).
  const [discovery, setDiscovery] = usePersistedState<FormState>("overview.discovery", EMPTY_DISCOVERY);   // the search; kept between openings
  const [customRadius, setCustomRadius] = usePersistedState("overview.customRadius", false);
  const [pinnedId, setPinnedId] = usePersistedState("overview.pinnedId", "");
  const [errors, setErrors] = useState<FormErrors>({});
  const [loaded, setLoaded] = usePersistedState<SavedFilter | null>("overview.loaded", null);   // the saved filter picked last: Update changes it
  const [naming, setNaming] = useState<string | null>(null);   // name typed in the "Name this filter" pop-up
  const [saveError, setSaveError] = useState("");
  const [replace, setReplace] = useState<string | null>(null);
  const runAfterSave = useRef(false);   // "Run & Save": start the search once the filter is saved
  const qc = useQueryClient();
  const active = Object.values(value).filter(Boolean).length;
  const saved = useSavedFilters(open);

  useEffect(() => { if (open) setDraft(value); }, [open, value]);

  const set = <K extends keyof OverviewFilters>(k: K, v: OverviewFilters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // What to search for is the Business category filter below; the popup's search fields add the place, radius and result count.
  const pickedMain = catalog?.mains.find((m) => m.name === draft.main_category);
  const subOptions = pickedMain?.subs ?? [];
  // The search the panel runs: the typed place and limits, plus the Business category picked in the filters.
  const searchFor = (lead: OverviewFilters, form: FormState): FormState => {
    const main = catalog?.mains.find((m) => m.name === lead.main_category);
    const sub = main?.subs.find((s) => s.name === lead.subcategory);
    return {
      ...form, custom: false, business_category: "",
      categories: main ? { all: false, mains: [main.id], subs: sub ? [sub.id] : main.subs.map((s) => s.id) } : { all: false, mains: [], subs: [] },
    };
  };
  const search = searchFor(draft, discovery);
  const current: SavedFilterValue = { ...draft, discovery: toStored(search, pinnedId) };
  const close = () => { runAfterSave.current = false; setNaming(null); setSaveError(""); setOpen(false); };
  const cancelNaming = () => { runAfterSave.current = false; setNaming(null); setSaveError(""); };

  // How a saved filter looks once it is loaded into the fields.
  const asForm = (f: SavedFilterValue) => {
    const { discovery: d, ...lead } = f;
    const form = fromStored(d);
    if (!d && lead.city) form.target_city = lead.city;   // a filter saved without a search: its city is the Location
    return { lead: { ...NO_FILTERS, ...lead } as OverviewFilters, form, d };
  };
  // True when the fields still show exactly this saved filter.
  const unchanged = (f: SavedFilterValue) => {
    const { lead, form, d } = asForm(f);
    return sameFilters({ ...lead, discovery: toStored(searchFor(lead, form), d?.place_id ?? "") }, current);
  };
  const load = (f: SavedFilterValue, from?: SavedFilter) => {
    setLoaded(from ?? null);
    const { lead, form, d } = asForm(f);
    setDraft(lead);
    setDiscovery(form);
    setCustomRadius(Boolean(form.radius_km) && !RADIUS_OPTIONS.includes(form.radius_km));
    setPinnedId(d?.place_id ?? "");
    setErrors({});
  };
  const clear = () => { setLoaded(null); setDraft(NO_FILTERS); setDiscovery({ ...EMPTY_DISCOVERY }); setCustomRadius(false); setPinnedId(""); setErrors({}); };

  // Save: stores every field (search and lead filters) as a saved filter and applies the lead filters to the Overview. Same backend action and cache as the Saved filters list.
  const save = useMutation({
    mutationFn: ({ fresh: _fresh, ...p }: { name: string; filter: SavedFilterValue; overwrite?: boolean; fresh?: boolean }) =>
      api<{ saved?: SavedFilter; filters: SavedFilter[] }>("saveSavedFilter", p),
    onSuccess: (r, p) => {
      qc.setQueryData(SAVED_FILTERS_KEY, r.filters);
      setReplace(null); setNaming(null); setSaveError("");
      toast.success(p.overwrite ? `Filter "${p.name}" updated` : `Filter "${p.name}" saved`);
      onApply(draft);   // Save also applies the selection to the Overview; the filter popup stays open
      if (r.saved) setLoaded(r.saved);   // later Saves update this filter
      if (p.fresh) setDiscovery((d) => ({ ...d, config_id: undefined }));   // no longer the original's search, even if the run fails
      if (runAfterSave.current) { runAfterSave.current = false; run.mutate(p.fresh ? { configId: "" } : undefined); }
    },
    onError: (err, p) => {
      if (err instanceof ApiError && err.code === "DUPLICATE" && !p.overwrite) { setReplace(p.name); return; }
      setReplace(null);
      if (naming === null) { showError(err); return; }   // updated in place: no name box to show the error in
      if (err instanceof ApiError && err.code === "UNKNOWN_ACTION") setSaveError("Saving filters needs the latest Apps Script deployment.");
      else setSaveError(err instanceof Error ? err.message : "Could not save the filter.");
    },
  });
  // A filter picked from the list is changed with "Update"; anything else is saved as a new filter ("Run & Save").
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
  // Saved from a changed filter: the new one gets its own search, so the original's search is left alone.
  const newFilter = (name: string) => {
    const fresh = updating && Boolean(current.discovery);
    return { name, fresh, filter: fresh ? { ...current, discovery: { ...current.discovery!, config_id: "" } } : current };
  };
  const saveNamed = () => {
    if (save.isPending) return;
    const name = cleanName(naming ?? "");
    if (!name) { setSaveError("Enter a name."); return; }
    if (name.length > NAME_MAX) { setSaveError(`Use at most ${NAME_MAX} characters.`); return; }
    setSaveError("");
    save.mutate(newFilter(name));
  };

  // Run Discovery: checks the search fields, saves the search (updating the one this filter is linked to), then starts it right away.
  const run = useMutation({
    // configId: the linked search to use instead of the one in the fields ("" = a new one).
    mutationFn: async (use: { configId: string } | void) => {
      // Run uses only the place, category, subcategory, radius and maximum results. The automation switch is global, not part of the search.
      const params = { ...toParams(search, catalog), enabled: true, place_id: pinnedId || undefined };
      if (use) params.config_id = use.configId || undefined;
      let config: SearchConfig;
      try {
        config = await api<SearchConfig>("saveConfig", params);
      } catch (err) {
        if (!(err instanceof ApiError && err.code === "NOT_FOUND" && params.config_id)) throw err;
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
    // A picked filter that was changed is saved as a new filter before it runs.
    const picked = (saved.data ?? []).find((f) => f.filter_id === loaded?.filter_id);
    if (picked && can("MANAGE_FILTERS") && !unchanged(picked.filter)) {
      const match = (saved.data ?? []).find((f) => unchanged(f.filter));
      if (match) {   // the fields are another saved filter as it is: run that one's own search
        const configId = match.filter.discovery?.config_id ?? "";
        setLoaded(match); setDiscovery((d) => ({ ...d, config_id: configId || undefined }));
        run.mutate({ configId });
        return;
      }
      const names = new Set((saved.data ?? []).map((f) => f.name.toLowerCase()));
      let n = 2, name = "";
      do { const end = ` ${n++}`; name = picked.name.slice(0, NAME_MAX - end.length) + end; } while (names.has(name.toLowerCase()));
      runAfterSave.current = true;
      setSaveError(""); setNaming(name);
      return;
    }
    run.mutate();
  };

  return (
    <>
      <Button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        icon={<Filter className="h-4 w-4" />}
        className={clsx("!border-forest-700 !bg-forest-900 bg-gradient-to-br from-forest-900 to-forest-800 !text-gold-200 [&_svg]:!text-gold-400 [&_svg]:drop-shadow-[0_0_6px_rgba(216,189,130,0.55)] hover:!border-gold-400 hover:!bg-forest-800 hover:!text-gold-200", active > 0 && "!border-gold-400")}
      >
        Filter
        {active > 0 && (
          <span className="ml-1 rounded-full bg-gold-400 px-1.5 text-xs font-semibold text-forest-950">{active}</span>
        )}
      </Button>

      <Dialog
        open={open}
        onClose={close}
        blurBackdrop
        size="md"
        side
        fit={isAdmin}
        title={isAdmin ? "Filter Leads" : "Filter & Discovery"}
        description={isAdmin ? "Find the leads you already have." : "Search for new businesses, or filter the leads you already have."}
        footer={<>
          <Button variant="ghost" onClick={clear} disabled={run.isPending} icon={<RotateCcw className="h-4 w-4" />}>Clear</Button>
          <span className="flex-1" />
          {isAdmin ? <>
            {updating
              ? <Button variant="primary" onClick={() => { onApply(draft); close(); }}>Apply</Button>
              : <Button variant="primary" onClick={onSaveClick} disabled={save.isPending} icon={<Bookmark className="h-4 w-4" />}>Save &amp; Apply</Button>}
          </> : !updating ? (
            <Button variant="primary" onClick={onRunSaveClick} disabled={run.isPending || save.isPending} icon={<Play className="h-4 w-4" />}>
              {run.isPending ? "Starting…" : "Run & Save"}
            </Button>
          ) : <>
          <Button onClick={() => { onApply(draft); close(); }} disabled={run.isPending}>Apply</Button>
          <Button onClick={onSaveClick} disabled={run.isPending || save.isPending} icon={<Bookmark className="h-4 w-4" />}
            className="border-gold-500! bg-white text-gold-600! hover:border-gold-600! hover:bg-gold-400/10">Update</Button>
          <Button variant="primary" onClick={onRunClick} loading={run.isPending} icon={<Play className="h-4 w-4" />}>
            {run.isPending ? "Starting…" : "Run"}
          </Button>
          </>}
        </>}
      >
        <div className="space-y-5">
          <div>
            <p className={panelLabel}>Saved Filters</p>
            <SavedFiltersDropdown current={current} onPick={load} />
            <p className="mt-1 text-xs text-ink-500">{isAdmin ? "Picking one fills in the filters below." : "Picking one fills in every field below. Nothing runs until you click Run."}</p>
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
              <PanelField label="Business Category">
                {(id) => (<>
                  <select id={id} className={panelSelect(draft.main_category)} value={draft.main_category} onChange={(e) => { setDraft((d) => ({ ...d, main_category: e.target.value, subcategory: "" })); setErrors((er) => (er.categories ? { ...er, categories: undefined } : er)); }}>
                    <option value="">All Categories</option>
                    {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {errors.categories && <p className="mt-1 text-xs text-danger-600" role="alert">Pick a Business category to search for.</p>}
                </>)}
              </PanelField>
              <PanelField label="Subcategory">
                {(id) => (
                  <select id={id} className={panelSelect(draft.subcategory)} value={draft.subcategory} disabled={!pickedMain} onChange={(e) => set("subcategory", e.target.value)}>
                    <option value="">{pickedMain ? "All Subcategories" : "Pick a Category First"}</option>
                    {subOptions.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
                  </select>
                )}
              </PanelField>
              <PanelField label="Priority">
                {(id) => (
                  <select id={id} className={panelSelect(draft.priority)} value={draft.priority} onChange={(e) => set("priority", e.target.value as OverviewFilters["priority"])}>
                    <option value="">All Priorities</option>
                    {options.priorities.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
                  </select>
                )}
              </PanelField>
              <PanelField label="Website Availability">
                {(id) => (
                  <select id={id} className={panelSelect(draft.website)} value={draft.website} onChange={(e) => set("website", e.target.value as OverviewFilters["website"])}>
                    <option value="">Any</option>
                    <option value="with">{WEBSITE_LABELS.with}</option>
                    <option value="without">{WEBSITE_LABELS.without}</option>
                  </select>
                )}
              </PanelField>
              <PanelField label="Lead Status">
                {(id) => (
                  <select id={id} className={panelSelect(draft.status)} value={draft.status} onChange={(e) => set("status", e.target.value)}>
                    <option value="">All Statuses</option>
                    {options.statuses.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                  </select>
                )}
              </PanelField>
              <PanelField label="Lead Qualification">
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

          {!isAdmin && <DiscoveryFields
            part="limits"
            form={discovery}
            onChange={(patch) => setDiscovery((d) => ({ ...d, ...patch }))}
            errors={errors}
            onClearError={(k) => setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e))}
            customRadius={customRadius} onCustomRadius={setCustomRadius}
            pinnedId={pinnedId} onPin={setPinnedId}
          />}

          {!isAdmin && <div className="flex flex-wrap items-center gap-3 rounded-control border border-ink-100 bg-ink-50/60 px-3 py-2">
            {can("MANAGE_GLOBAL_SETTINGS") ? (
              <Switch checked={automationOn === true} disabled={automationOn === undefined || automation.isPending} onChange={(v) => automation.mutate(v)} label="Automation" />
            ) : null}
            <span className="text-[13px] text-ink-700">
              {automationOn ? "On: enabled searches also run on the schedule" : "Off: searches run only when you click Run"}
            </span>
          </div>}
        </div>
      </Dialog>

      <Dialog
        open={naming !== null && replace === null}
        onClose={cancelNaming}
        title="Name This Filter"
        size="sm"
        footer={<>
          <Button onClick={cancelNaming} disabled={save.isPending}>Cancel</Button>
          <Button variant="primary" onClick={saveNamed} aria-busy={save.isPending || undefined}
            icon={save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}>Save</Button>
        </>}
      >
        <Field label="Filter Name" hideLabel error={saveError}>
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
        onConfirm={() => replace && save.mutate({ ...newFilter(replace), overwrite: true })}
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
function ActiveFilters({ value, onChange, inline = false }: { value: OverviewFilters; onChange: (f: OverviewFilters) => void; inline?: boolean }) {
  const chips: { key: keyof OverviewFilters; label: string; text: string }[] = [];
  if (value.main_category) chips.push({ key: "main_category", label: "Category", text: value.main_category });
  if (value.subcategory) chips.push({ key: "subcategory", label: "Subcategory", text: value.subcategory });
  if (value.city) chips.push({ key: "city", label: "Location", text: value.city });
  if (value.status) chips.push({ key: "status", label: "Lead Status", text: humanize(value.status) });
  if (value.priority) chips.push({ key: "priority", label: "Priority", text: humanize(value.priority) });
  if (value.website) chips.push({ key: "website", label: "Website", text: WEBSITE_LABELS[value.website] });
  if (value.group) chips.push({ key: "group", label: "Qualification", text: GROUP_LABELS[value.group] });
  if (value.discovered_by) chips.push({ key: "discovered_by", label: "Discovered By", text: value.discovered_by === "__none__" ? "Unattributed" : value.discovered_by });
  if (!chips.length) return null;
  return (
    <div className={clsx("flex flex-wrap items-center gap-2", inline ? "min-w-0" : "-mt-3 mb-5 sm:justify-end")} aria-label="Active filters">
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
          <RotateCcw className="h-3 w-3" /> Reset All
        </button>
      )}
    </div>
  );
}

/** Administrators: the list behind a card, with a "Found by" row of people above it. Everyone else: just the list. */
function CardListWithPeople({ card, filters, openLeadId }: { card: CardKey; filters: OverviewFilters; openLeadId?: string }) {
  const { isAdmin } = useAuth();
  const [person, setPerson] = useState(filters.discovered_by ?? "");
  if (!isAdmin || card === "website" || card === "converted" || (filters.group && filters.group !== card)) return <CardList card={card} filters={filters} openLeadId={openLeadId} />;
  return (
    <>
      <PersonFilter kind={card} value={person} onChange={setPerson} />
      <CardList key={person} card={card} filters={{ ...filters, discovered_by: person }} openLeadId={openLeadId} />
    </>
  );
}

/** The list behind one card, with the active filters. */
function CardList({ card, filters, openLeadId }: { card: CardKey; filters: OverviewFilters; openLeadId?: string }) {
  if (card === "converted" && filters.status && filters.status !== "CONVERTED") {
    return <EmptyState title="Hidden by the Lead Status Filter" message="The filter shows another lead status. Change or reset it to see converted clients." />;
  }
  if (filters.group && filters.group !== (card === "converted" ? "qualified" : card)) {
    return (
      <EmptyState
        title="Hidden by the Lead Qualification Filter"
        message={`The filter shows ${GROUP_LABELS[filters.group].toLowerCase()} only. Change or reset it to see these records.`}
      />
    );
  }
  const website = filters.website || undefined;
  if (card === "qualified" || card === "converted") {
    return <Leads embedded initial={{ main_category: filters.main_category, subcategory: filters.subcategory, city: filters.city, status: card === "converted" ? "CONVERTED" : filters.status, priority: filters.priority }} scope={{ website, discovered_by: filters.discovered_by || undefined }} openLeadId={openLeadId} />;
  }
  if (card === "review") {
    return <Review embedded initial={{ city: filters.city }} scope={{ main_category: filters.main_category || undefined, subcategory: filters.subcategory || undefined, website, discovered_by: filters.discovered_by || undefined }} />;
  }
  return <WebsitesList scope={{ main_category: filters.main_category || undefined, subcategory: filters.subcategory || undefined, city: filters.city || undefined, website }} />;
}


function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5 text-[13px]">
      <span className="text-ink-500">{label}</span>
      <span className="text-right font-medium text-ink-800">{value}</span>
    </div>
  );
}


/** One figure in the compact Run statistics grid. */
function Stat({ label, value, tone }: { label: string; value: number; tone?: "success" | "warning" | "danger" | "info" }) {
  const shown = useCountUp(value);
  return (
    <div className="rounded-control border border-ink-100 bg-gradient-to-br from-white to-ink-50 flex items-baseline justify-between gap-2 px-3 py-1 [.card-dark_&]:from-white/10 [.card-dark_&]:to-white/5">
      <div className="text-[11px] font-medium text-ink-500">{label}</div>
      <div className={clsx("tabular text-base font-semibold leading-snug",
        tone === "success" ? "text-success-700" : tone === "warning" ? "text-warning-700" : tone === "danger" ? "text-danger-700" : tone === "info" ? "text-info-700" : "text-gold-200")}>
        {formatNumber(shown)}
      </div>
    </div>
  );
}

/** Placeholder shown until every part of the Overview has its data, so the page appears in one go. */
function OverviewSkeleton({ admin }: { admin: boolean }) {
  const bar = (cls: string) => <Skeleton className={cls} />;
  return (
    <div aria-busy="true" aria-label="Loading the overview">
      <div className={clsx("mb-4 grid gap-3", admin ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-6")}>
        {(admin ? [0, 1, 2] : [0, 1, 2, 3, 4, 5]).map((i) => <div key={i} className={clsx(darkCardClass, "flex h-[88px] items-center gap-3.5 px-4")}>{bar("h-10 w-10 shrink-0 rounded-control")}<div className="min-w-0 flex-1 space-y-2">{bar("h-3 w-1/3")}{bar("h-5 w-1/4")}</div></div>)}
      </div>
      {!admin && <>
        <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className={clsx(darkCardClass, "flex h-[22rem] flex-col gap-3 p-4 xl:col-span-8")}>{bar("h-4 w-1/4")}<WaveLoader className="flex-1" /></div>
          <div className={clsx(darkCardClass, "h-[22rem] space-y-3 p-4 xl:col-span-4")}>{bar("h-4 w-1/3")}{[0, 1, 2, 3, 4].map((i) => <div key={i}>{bar("h-4 w-full")}</div>)}</div>
        </div>
      </>}
      {admin && <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-stretch">
        <div className={clsx(darkCardClass, "aspect-square w-full max-w-[17rem] shrink-0 space-y-3 p-5")}>{bar("h-3 w-1/2")}{bar("h-14 w-2/3")}{bar("h-16 w-full")}</div>
        <div className={clsx(darkCardClass, "min-h-[10rem] flex-1 space-y-3 p-4")}>{bar("h-4 w-1/4")}{[0, 1, 2, 3].map((i) => <div key={i}>{bar("h-4 w-full")}</div>)}</div>
      </div>}
      {admin && <div className={clsx(darkCardClass, "mb-4 space-y-3 p-4")}>{bar("h-3 w-1/5")}{bar("h-12 w-full")}</div>}
      {admin && <div className={clsx(darkCardClass, "mb-4 space-y-3 p-4")}>{bar("h-3 w-1/5")}{[0, 1, 2].map((i) => <div key={i}>{bar("h-6 w-full")}</div>)}</div>}
    </div>
  );
}

/**
 * Starts the Overview's requests while sign-in is still being confirmed (they do not depend on its answer), so the
 * page is not held up by one request after another. Same keys as the page itself; the server still checks permissions.
 */
export function warmOverview(qc: QueryClient) {
  if (!sessionStorage.getItem("blf_id_token")) return;
  let saved: Partial<OverviewFilters> = {};
  try { saved = JSON.parse(sessionStorage.getItem("blf_ui_overview.filters") ?? "{}") ?? {}; } catch { /* ignore */ }
  const filters = { ...NO_FILTERS, ...saved };
  void qc.prefetchQuery({ queryKey: ["overview", filters], queryFn: () => api<OverviewData>("getOverview", filters) });
  const admin = sessionStorage.getItem("blf.admin") === "1";
  warmDaily(qc, admin, filters);
  if (admin) { warmPulse(qc); warmFeed(qc); }
}

let overviewShown = false;   // once the page has appeared in this visit, later visits show it straight away

export default function Overview() {
  const { can, isAdmin } = useAuth();
  const [filters, setFilters] = usePersistedState<OverviewFilters>("overview.filters", NO_FILTERS);
  const [openCard, setOpenCard] = useState<CardKey | null>(null);
  const [follow, setFollow] = useState<FollowKind | null>(null);
  const [pick, setPick] = useState("");   // a Lead Pipeline row: the qualified list narrowed to that status
  // An admin who opens a lead from the follow-up bell lands here: the Qualified Leads popup opens with that lead's panel on top.
  const navigate = useNavigate();
  const location = useLocation();
  const [focusLead, setFocusLead] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    const id = (location.state as { openLead?: string } | null)?.openLead;
    if (!id) return;
    setOpenCard("qualified");
    setFocusLead((f) => ({ id, n: (f?.n ?? 0) + 1 }));
    navigate(location.pathname, { replace: true, state: null });   // a reload must not open it again
  }, [location.key]);
  const filtered = Object.values(filters).some(Boolean);

  const qc = useQueryClient();
  const runNow = useRunNow();
  // Sync: reloads the counts and every open list now, with the filters currently applied, so records a run has just added show up.
  const sync = useMutation({
    mutationFn: () => Promise.all(["overview", "leads", "review", "websites", "configs", "daily-leads", "team-feed"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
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
  const stopRun = useStopRun();
  const catalog = useCategories();
  const mine = useMyLeadStatuses();

  const d = q.data;
  const t = d?.totals;
  // Wait for the overview AND the cards that fetch for themselves (daily graph, team, activity), then show everything together.
  const busy = useIsFetching({ predicate: (qq) => ["daily-leads", "team-feed", "admin-follow-alerts"].includes(String(qq.queryKey[0])) && qq.state.data === undefined }) > 0;
  useEffect(() => { const t = window.setTimeout(() => { loadLeads().catch(() => {}); loadReview().catch(() => {}); }, 1500); return () => window.clearTimeout(t); }, []);
  useEffect(() => { try { sessionStorage.setItem("blf.admin", isAdmin ? "1" : "0"); } catch { /* ignore */ } }, [isAdmin]);
  const [revealed, setRevealed] = useState(overviewShown || hasRestoredOverview());
  const ready = (!!d || q.isError) && !busy;
  useEffect(() => {
    if (revealed) return;
    if (ready) { overviewShown = true; setRevealed(true); return; }
    const tm = window.setTimeout(() => { overviewShown = true; setRevealed(true); }, 8000);   // never hold the page back for long
    return () => window.clearTimeout(tm);
  }, [ready, revealed]);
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
      options={{
        categories: catalog.data?.mains.map((m) => m.name) ?? [],
        statuses: statusOptions,
        cities: d?.filter_options?.cities ?? [],
        priorities: d?.filter_options?.priorities ?? [...PRIORITIES],
      }}
    />
  );
  const filterButtons = <>
    <Button onClick={() => sync.mutate()} loading={sync.isPending} icon={<RefreshCw className="h-4 w-4" />} title="Sync: Reload with the Filters Applied" aria-label="Sync" className="!border-forest-700 !bg-forest-900 bg-gradient-to-br from-forest-900 to-forest-800 !text-gold-200 hover:!border-gold-400" />
    {filterMenu}
  </>;
  // Company users: the automation status sits beside the welcome line, outside the filtered area.
  const automation = d?.automation;
  const automationStrip = automation && (
    <div aria-label="Automation" role="group" className="card-dark relative flex flex-wrap items-center gap-x-3 gap-y-1 overflow-hidden rounded-card border border-forest-700/60 bg-forest-950 px-3 py-1.5 text-[13px] text-white">
      <span className="font-semibold text-gold-200">Automation</span>
      {automation.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>}
      <span className="text-white/70">Job in Progress: <b className="font-medium text-white">{automation.job_in_progress ? `${formatNumber(automation.job_in_progress.processed_so_far)} processed` : automation.queued ? "Queued, starting…" : "None"}</b></span>
      {automation.job_in_progress?.note && <span className="text-xs text-warning-300">{automation.job_in_progress.note}</span>}
      <Button id="overview-stop-run" size="sm" variant={automation.job_in_progress || recentlyQueued ? "danger" : "danger-outline"} icon={<Square className="h-3.5 w-3.5" />} loading={stopRun.isPending} onClick={() => stopRun.mutate()}>Stop</Button>
      {can("MANAGE_GLOBAL_SETTINGS") && <Link to="/settings" className="text-xs font-medium text-brand-600 hover:underline">Scheduler</Link>}
    </div>
  );
  const header = (
    <PageHeader dark={false} compact
      title={<AdminWelcome />}
      description={`${new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })} · your ${isAdmin ? "team" : "leads"} at a glance`}
      actions={isAdmin ? filterButtons : <>{automationStrip}{filterButtons}</>}
    />
  );

  if (q.isError && !d) {
    return <>{header}<ActiveFilters value={filters} onChange={setFilters} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  }

  const latest = d?.latest_execution;
  const cards = CARDS.filter((c) => !c.userOnly || !isAdmin);
  const card = cards.find((c) => c.key === openCard);
  const statsCard = (
    <Card dark compact>
      {!d ? <Skeleton className="h-12" /> : (
        <div className={clsx("grid grid-cols-2 gap-2", "sm:grid-cols-4 xl:grid-cols-7")}>
          <Stat label="Businesses Checked" value={d.totals.businesses_checked} />
          <Stat label="Total Discovered" value={d.totals.total_discovered} />
          <Stat label="Total Runs" value={d.executions.total} />
          <Stat label="Success" value={d.executions.success} tone="success" />
          <Stat label="Partial" value={d.executions.partial} tone="warning" />
          <Stat label="Failed" value={d.executions.failed} tone="danger" />
          <Stat label="Running" value={d.executions.running} tone="info" />
        </div>
      )}
    </Card>
  );
  const latestCard = (
    <Card dark title="Latest Run" compact action={<Link to="/executions" className="text-xs font-medium text-brand-600 hover:underline">All Runs</Link>}>
      {!d ? <Skeleton className="h-32" /> : !latest ? (
        <p className="text-sm text-ink-500">No runs yet.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <ExecutionBadge value={latest.execution_status} />
            <span className="text-sm font-medium text-ink-800">{latest.category || "—"}</span>
            <span className="text-sm text-ink-500">· {latest.location || "—"}</span>
          </div>
          <div className={"grid grid-cols-1 gap-x-8 " + "sm:grid-cols-2"}>
            <Row label="Started" value={formatDate(latest.execution_start)} />
            <Row label="Ended" value={formatDate(latest.execution_end)} />
            <Row label="Processed" value={formatNumber(latest.total_processed)} />
            <Row label="New Leads" value={formatNumber(latest.new_leads_inserted)} />
            <Row label="Sent to Review" value={formatNumber(latest.review_required)} />
            <Row label="Websites Found" value={formatNumber(latest.websites_found)} />
            <Row label="Duplicates Skipped" value={formatNumber(latest.duplicates_skipped)} />
            <Row label="Failed Records" value={formatNumber(latest.failed_records)} />
          </div>
          {latest.error_message && <p className="rounded-control bg-danger-50 px-3 py-2 text-sm text-danger-700 ring-1 ring-inset ring-danger-200">{latest.error_message}</p>}
        </div>
      )}
    </Card>
  );
  const cardGrid = (
    <div className={clsx("mb-4 grid grid-cols-1 gap-4 transition-opacity", isAdmin ? "sm:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-4", q.isFetching && q.isPlaceholderData && "opacity-60")}>
      {!t || !d ? cards.map((c) => <div key={c.key} className={clsx(darkCardClass, "flex h-[88px] items-center gap-3.5 px-4")}><Skeleton className="h-10 w-10 shrink-0 rounded-control" /><div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-3 w-1/3" /><Skeleton className="h-5 w-1/4" /></div></div>) : cards.map((c) => (
        <LeadCard key={c.key} title={c.title} hint={c.hint} icon={c.icon} tone={c.tone} value={c.count(t, d)} onOpen={() => setOpenCard(c.key)} />
      ))}
    </div>
  );
  // Administrators: the dashboard fits the window (no page scrolling on a desktop); only the activity list scrolls inside its card.
  return (
    <div className={clsx("relative xl:flex xl:flex-col", isAdmin ? "xl:h-[calc(100dvh-8rem)] xl:min-h-[44rem]" : "xl:min-h-[calc(100dvh-8rem)]")}>
      {header}
      {!revealed && <OverviewSkeleton admin={isAdmin} />}
      {/* key: the page is built again at the reveal, so the numbers count up as it appears */}
      <div key={revealed ? "on" : "off"} className={revealed ? clsx("anim-page xl:flex xl:flex-1 xl:flex-col", isAdmin && "xl:min-h-0") : "hidden"}>
      {isAdmin ? <>
      <ActiveFilters value={filters} onChange={setFilters} />
      {cardGrid}
        <div className="flex flex-col gap-4 xl:min-h-0 xl:flex-1">
          {statsCard}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-stretch xl:col-span-8">
              <DailyLeadsCard />
              <TeamPulse />
            </div>
            <div className="min-w-0 xl:col-span-4 [&>*]:h-full">{latestCard}</div>
          </div>
          <div className="xl:min-h-0 xl:flex-1 [&>section]:mb-0 xl:[&>section]:flex xl:[&>section]:h-full xl:[&>section]:flex-col xl:[&>section>div]:min-h-0 xl:[&>section>div]:flex-1 xl:[&>section>div]:overflow-y-auto"><ActivityFeed /></div>
        </div>
      </> : (
      /* One grid: six equal figures, then the graph and the pipeline filling the rest of the window. */
      <div className="flex flex-col gap-4 pt-2 xl:flex-1">
        <ActiveFilters inline value={filters} onChange={setFilters} />
        <div className={clsx("grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 xl:grid-cols-6", q.isFetching && q.isPlaceholderData && "opacity-60")}>
          {!t || !d ? [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-24 rounded-card" />) : <>
            {cards.map((c) => <KpiTile key={c.key} title={c.title} hint={c.hint} icon={c.icon} value={c.count(t, d)} onOpen={() => setOpenCard(c.key)} />)}
            <FollowUpCards data={d.follow_ups} onOpen={setFollow} />
          </>}
        </div>
        <div className="grid grid-cols-1 gap-4 xl:flex-1 xl:grid-cols-12">
          <div className="min-w-0 xl:col-span-8"><DailyLeadsCard filters={filters} /></div>
          <div className="flex min-w-0 flex-col xl:col-span-4">
            <LeadStatusCard counts={d?.leads_by_status} onPick={(status) => { setPick(status); setOpenCard("qualified"); }} />
          </div>
        </div>
      </div>
      )}

      <Dialog open={follow !== null} onClose={() => setFollow(null)} title={follow ? FOLLOW_TITLE[follow] : ""} size="lg"
        description={<>{follow === "missed" ? "Their date has passed" : "Due today and coming up"}{filtered && <span className="text-brand-600"> · {filterSummary(filters)}</span>}</>}>
        {follow && <FollowUpRows data={d?.follow_ups} kind={follow} />}
      </Dialog>

      <Dialog
        open={Boolean(card)}
        onClose={() => { setOpenCard(null); setPick(""); }}
        title={pick ? `${humanize(pick)} Leads` : card?.title ?? ""}
        size="xl"
        // The live count (it follows the search) is shown at the top of the list itself.
        description={card && (
          <>{pick ? "Leads with this status" : card.hint}{filtered && <span className="text-brand-600"> · {filterSummary(filters)}</span>}</>
        )}
      >
        {/* key: a fresh list (filters, search, page) each time a popup opens with other filters */}
        {card && (
          <Suspense fallback={<div className="flex justify-center py-10" role="status" aria-label="Loading"><Loader2 className="h-5 w-5 animate-spin text-gold-400" /></div>}>
            <CardListWithPeople key={card.key + pick + JSON.stringify(filters) + (focusLead?.n ?? 0)} card={card.key} filters={pick ? { ...filters, status: pick } : filters} openLeadId={card.key === "qualified" ? focusLead?.id : undefined} />
          </Suspense>
        )}
      </Dialog>

      {/* WhatsApp button (bottom right): opens a panel with every lead and chat */}
      </div>
      {revealed && can("ACCESS_WHATSAPP") && <WhatsAppLauncher />}
    </div>
  );
}
