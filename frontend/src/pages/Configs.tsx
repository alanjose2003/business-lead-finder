import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import clsx from "clsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, FlaskConical, Info, Keyboard, ListChecks, MapPin, Pencil, Plus, RotateCcw, Search, Trash2, Type, X } from "lucide-react";
import { api } from "../lib/api";
import type { CategoryCatalog, CategoryTestResult, PlaceOption, SearchConfig } from "../lib/types";
import { PLACE_TYPE_LABELS, PlacePicker } from "../components/PlacePicker";
import { CategoryPicker, EMPTY_CATEGORIES, categoryParams, countSelected, type CategoryValue } from "../components/CategoryPicker";
import { formatDate, formatNumber } from "../lib/format";
import { useCategories } from "../lib/queries";
import {
  Badge, Button, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Select, Switch, TableSkeleton, showError,
} from "../components/ui";

const CATEGORY_SUGGESTIONS = [
  "Textile shops", "Clothing stores", "Restaurants", "Bakeries", "Grocery shops",
  "Salons", "Furniture shops", "Electronics shops", "Cafes",
];

/** "" = the place's own boundary */
const RADIUS_OPTIONS = ["", "1", "2", "5", "10", "25", "50"];
/** Same limits as the backend (CONFIG.MIN_RADIUS_METERS / MAX_RADIUS_METERS). */
const RADIUS_MIN_KM = 0.5;
const RADIUS_MAX_KM = 50;

type FormState = {
  config_id?: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: string; enabled: boolean;
  /** true: free-text business_category (how searches were made before the category list) */
  custom: boolean; categories: CategoryValue; radius_km: string;
};

const EMPTY_FORM: FormState = {
  business_category: "", target_city: "", target_district: "", target_state: "", country: "India",
  search_keywords: "", max_results: "100", enabled: true, custom: false, categories: EMPTY_CATEGORIES, radius_km: "",
};

function toForm(c: SearchConfig): FormState {
  const fromList = (c.subcategories?.length ?? 0) > 0;
  const km = c.radius_meters ? String(c.radius_meters / 1000) : "";
  return {
    config_id: c.config_id, business_category: fromList ? "" : c.business_category, target_city: c.target_city,
    target_district: c.target_district, target_state: c.target_state, country: c.country || "India",
    search_keywords: c.search_keywords, max_results: String(c.max_results || 100), enabled: c.enabled,
    custom: !fromList && Boolean(c.business_category),
    categories: fromList ? { all: c.all_categories, mains: c.all_categories ? [] : c.main_categories, subs: c.all_categories ? [] : c.subcategories } : EMPTY_CATEGORIES,
    radius_km: km,
  };
}

function toParams(f: FormState, catalog?: CategoryCatalog) {
  const cats = f.custom ? { main_categories: "", subcategories: [] as string[] } : categoryParams(f.categories, catalog);
  return {
    ...(f.config_id ? { config_id: f.config_id } : {}),
    business_category: f.custom ? f.business_category.trim() : "",
    ...cats,
    target_city: f.target_city.trim(),
    target_district: f.target_district.trim(), target_state: f.target_state.trim(),
    country: f.country.trim() || "India", search_keywords: f.search_keywords.trim(),
    max_results: Number(f.max_results), enabled: f.enabled,
    radius_meters: f.radius_km ? Math.round(Number(f.radius_km) * 1000) : 0,
  };
}

export default function Configs() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<FormState | null>(null);
  const [deleting, setDeleting] = useState<SearchConfig | null>(null);
  const [testing, setTesting] = useState<SearchConfig | null>(null);
  const catalog = useCategories();

  const q = useQuery({ queryKey: ["configs"], queryFn: () => api<SearchConfig[]>("listConfigs") });

  const replaceInCache = (saved: SearchConfig) =>
    queryClient.setQueryData<SearchConfig[]>(["configs"], old => {
      if (!old) return [saved];
      return old.some(c => c.config_id === saved.config_id)
        ? old.map(c => (c.config_id === saved.config_id ? saved : c))
        : [...old, saved];
    });

  const toggle = useMutation({
    mutationFn: (c: SearchConfig) => api<SearchConfig>("saveConfig", toParams({ ...toForm(c), enabled: !c.enabled }, catalog.data)),
    onSuccess: (saved) => { replaceInCache(saved); toast.success(saved.enabled ? "Search enabled" : "Search disabled"); },
    onError: showError,
  });

  const remove = useMutation({
    mutationFn: (c: SearchConfig) => api<{ deleted: string }>("deleteConfig", { config_id: c.config_id }),
    onSuccess: (r) => {
      queryClient.setQueryData<SearchConfig[]>(["configs"], old => old?.filter(c => c.config_id !== r.deleted));
      setDeleting(null);
      toast.success("Search deleted");
    },
    onError: showError,
  });

  const where = (c: SearchConfig) => [c.target_city, c.target_district, c.target_state].filter(Boolean).join(", ");

  return (
    <>
      <PageHeader
        title="Search Configuration"
        description="Each row searches one place for the business types you choose. Add as many rows as you like."
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ ...EMPTY_FORM })}>New search</Button>}
      />

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {q.isPending ? <TableSkeleton rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
          <EmptyState
            title="No searches yet"
            message="Choose business types such as “Food & Beverage → Bakeries” and a place such as Kochi. The automation looks for matching businesses."
            action={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ ...EMPTY_FORM })}>New search</Button>}
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">City</th>
                    <th className="px-4 py-3 font-medium">District</th>
                    <th className="px-4 py-3 font-medium">State</th>
                    <th className="px-4 py-3 font-medium">Keywords</th>
                    <th className="px-4 py-3 text-right font-medium">Max</th>
                    <th className="px-4 py-3 font-medium">Enabled</th>
                    <th className="px-4 py-3 font-medium">Last run</th>
                    <th className="px-4 py-3 font-medium">Next run</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {q.data.map(c => (
                    <tr key={c.config_id} className="align-top">
                      <td className="max-w-72 px-4 py-3">
                        <div className="font-medium text-slate-900">{c.business_category || "—"}</div>
                        <ConfigTags c={c} />
                        {c.errors?.length > 0 && (
                          <div className="mt-1 flex items-start gap-1 text-xs text-red-600"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{c.errors.join("; ")}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{c.target_city || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{c.target_district || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{c.target_state || "—"}</td>
                      <td className="max-w-40 truncate px-4 py-3 text-slate-600" title={c.search_keywords}>{c.search_keywords || "—"}</td>
                      <td className="px-4 py-3 text-right text-slate-600">{c.max_results}</td>
                      <td className="px-4 py-3">
                        <Switch checked={c.enabled} label={`Enable ${c.business_category}`} disabled={toggle.isPending && toggle.variables?.config_id === c.config_id} onChange={() => toggle.mutate(c)} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDate(c.last_executed)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">{c.enabled ? formatDate(c.next_execution) : "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <Button size="sm" variant="ghost" aria-label="Test categories" title="Test categories here (live, saves nothing)" icon={<FlaskConical className="h-4 w-4" />} onClick={() => setTesting(c)} />
                        <Button size="sm" variant="ghost" aria-label="Edit" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(toForm(c))} />
                        <Button size="sm" variant="ghost" aria-label="Delete" icon={<Trash2 className="h-4 w-4 text-red-500" />} onClick={() => setDeleting(c)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-slate-100 lg:hidden">
              {q.data.map(c => (
                <li key={c.config_id} className="space-y-2 px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-slate-900">{c.business_category}</div>
                      <div className="text-xs text-slate-500">{where(c) || "—"}</div>
                      <ConfigTags c={c} />
                    </div>
                    <Switch checked={c.enabled} label={`Enable ${c.business_category}`} disabled={toggle.isPending && toggle.variables?.config_id === c.config_id} onChange={() => toggle.mutate(c)} />
                  </div>
                  {c.errors?.length > 0 && <div className="text-xs text-red-600">{c.errors.join("; ")}</div>}
                  <div className="text-xs text-slate-500">Last run {formatDate(c.last_executed)} · Next {c.enabled ? formatDate(c.next_execution) : "—"} · Max {c.max_results}</div>
                  <div className="flex gap-2">
                    <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(toForm(c))}>Edit</Button>
                    <Button size="sm" icon={<FlaskConical className="h-3.5 w-3.5" />} onClick={() => setTesting(c)}>Test</Button>
                    <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5 text-red-500" />} onClick={() => setDeleting(c)}>Delete</Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <div className="mt-4 flex gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" />
        <p>To cover more places, click <b>New search</b> and pick several places: one row is created for each. Only enabled rows are searched, one row per run, in turn. Use <FlaskConical className="inline h-3.5 w-3.5" /> to test each main category live in a row's place before a full run.</p>
      </div>

      {editing && <ConfigDialog initial={editing} catalog={catalog.data} catalogLoading={catalog.isPending} onClose={() => setEditing(null)} onSaved={(saved) => { saved.forEach(replaceInCache); setEditing(null); }} />}
      {testing && <TestDialog config={testing} catalog={catalog.data} onClose={() => setTesting(null)} />}

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting)}
        loading={remove.isPending}
        danger
        title="Delete this search?"
        confirmLabel="Delete"
        message={<>“{deleting?.business_category}{deleting && where(deleting) ? ` in ${where(deleting)}` : ""}” will stop being searched. Leads already found are kept.</>}
      />
    </>
  );
}

/** Small tags under a search's category: how many types, radius. */
function ConfigTags({ c }: { c: SearchConfig }) {
  const n = c.subcategories?.length ?? 0;
  if (!n && !c.radius_meters) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {n > 0 && <Badge tone="indigo">{c.all_categories ? "All categories" : `${n} type${n === 1 ? "" : "s"}`}</Badge>}
      {c.radius_meters > 0 && <Badge tone="slate">{c.radius_meters / 1000} km radius</Badge>}
    </div>
  );
}

/** One numbered block of the search form. */
function Section({ n, title, hint, children, action }: { n: number; title: string; hint?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-semibold text-white">{n}</span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Two-option switch shown as tabs. */
function Segmented<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: ReactNode }[]; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full rounded-lg bg-slate-100 p-1 sm:w-auto">
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition sm:flex-none",
            value === o.value ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900",
          )}
        >
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  );
}

function ConfigDialog({ initial, catalog, catalogLoading, onClose, onSaved }: {
  initial: FormState; catalog?: CategoryCatalog; catalogLoading: boolean; onClose: () => void; onSaved: (c: SearchConfig[]) => void;
}) {
  const isEdit = Boolean(initial.config_id);
  const [form, setForm] = useState<FormState>(initial);
  const [places, setPlaces] = useState<PlaceOption[]>([]);   // add mode, map: one new row per place
  const [pinnedId, setPinnedId] = useState("");              // place picked from the map for the typed fields
  // "type": the location typed in the fields below; "map": places picked from the map (new searches)
  const [locMode, setLocMode] = useState<"type" | "map">("type");
  const [customRadius, setCustomRadius] = useState(Boolean(initial.radius_km) && !RADIUS_OPTIONS.includes(initial.radius_km));
  const [errors, setErrors] = useState<Partial<Record<keyof FormState | "places", string>>>({});
  useEffect(() => setForm(initial), [initial]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: undefined }));
  };
  // Typing a location by hand means it is no longer the exact place picked from the map
  const setLocation = <K extends "target_city" | "target_district" | "target_state" | "country">(key: K, value: string) => {
    setPinnedId("");
    set(key, value);
  };

  const onPick = (o: PlaceOption) => {
    setErrors(e => ({ ...e, places: undefined, target_city: undefined }));
    if (isEdit) {
      // Editing: the picked place fills the location fields (shown again for checking)
      setForm(f => ({ ...f, target_city: o.target_city, target_district: o.target_district, target_state: o.target_state, country: o.country }));
      setPinnedId(o.place_id);
      setLocMode("type");
    } else {
      setPlaces(list => [...list, o]);
    }
  };

  /** Clears the category, place and radius choices (not the saved search). */
  const clearFilters = () => {
    setForm(f => ({ ...f, custom: false, business_category: "", categories: EMPTY_CATEGORIES, radius_km: "", search_keywords: "",
      ...(isEdit ? {} : { target_city: "", target_district: "", target_state: "", country: "India" }) }));
    if (!isEdit) setPlaces([]);
    setPinnedId("");
    setCustomRadius(false);
    setErrors({});
  };

  const useMap = !isEdit && locMode === "map";

  const save = useMutation({
    mutationFn: async ({ searchNow }: { searchNow: boolean }) => {
      let saved: SearchConfig[] = [];
      if (!useMap) {
        saved = [await api<SearchConfig>("saveConfig", { ...toParams(form, catalog), place_id: pinnedId || undefined })];
      } else {
        // One row per picked place, one after another (the sheet takes one write at a time)
        for (const o of places) {
          try {
            saved.push(await api<SearchConfig>("saveConfig", {
              ...toParams({ ...form, target_city: o.target_city, target_district: o.target_district, target_state: o.target_state, country: o.country }, catalog),
              place_id: o.place_id,
            }));
          } catch (err) {
            if (saved.length) onSaved(saved);
            throw err;
          }
        }
      }
      let queued = "";
      if (searchNow) queued = (await api<{ queued: boolean; message: string }>("runNow")).message;
      return { saved, queued };
    },
    onSuccess: ({ saved, queued }) => {
      toast.success(isEdit ? "Search updated" : saved.length === 1 ? "Search added" : `${saved.length} searches added`);
      if (queued) toast.success(queued);
      onSaved(saved);
    },
    onError: showError,
  });

  const submit = (searchNow: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    const next: typeof errors = {};
    if (form.custom) {
      if (!form.business_category.trim()) next.business_category = "Type a business category, or switch to the category list.";
    } else if (countSelected(form.categories, catalog) === 0) {
      next.categories = "Choose All categories, or a main category and at least one type.";
    }
    if (useMap) {
      if (places.length === 0) next.places = "Find and pick at least one place, or switch to Type a location.";
    } else if (!form.target_city.trim() && !form.target_district.trim() && !form.target_state.trim()) {
      next.target_city = "Enter a location, e.g. Kochi.";
    }
    if (customRadius) {
      const km = Number(form.radius_km);
      if (!form.radius_km || !Number.isFinite(km) || km < RADIUS_MIN_KM || km > RADIUS_MAX_KM) {
        next.radius_km = `Enter a radius from ${RADIUS_MIN_KM} to ${RADIUS_MAX_KM} km.`;
      }
    }
    const max = Number(form.max_results);
    if (!Number.isInteger(max) || max < 1 || max > 500) next.max_results = "Enter a whole number from 1 to 500.";
    if (form.enabled === false && searchNow) next.enabled = "Turn the search on to run it now.";
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate({ searchNow });
  };

  const selected = countSelected(form.categories, catalog);
  const busy = save.isPending;
  const typedWhere = [form.target_city, form.target_district, form.target_state].map(x => x.trim()).filter(Boolean).join(", ");
  const count = useMap ? places.length : 1;

  return (
    <Dialog
      open
      onClose={onClose}
      title={isEdit ? "Edit search" : "New search"}
      description={isEdit ? undefined : "Choose what to look for and where. Businesses without a website become leads."}
      size="lg"
      footer={<>
        <Button variant="ghost" onClick={clearFilters} disabled={busy} icon={<RotateCcw className="h-4 w-4" />} aria-label="Reset" title="Reset the form">
          <span className="hidden sm:inline">Reset</span>
        </Button>
        <span className="flex-1" />
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => submit(false)()} loading={busy && !save.variables?.searchNow} disabled={busy}>
          {count > 1 ? `Save ${count}` : "Save"}
        </Button>
        <Button variant="primary" type="submit" form="config-form" icon={<Search className="h-4 w-4" />} loading={busy && save.variables?.searchNow} disabled={busy}>
          {busy && save.variables?.searchNow ? "Starting…" : "Start search"}
        </Button>
      </>}
    >
      <form id="config-form" onSubmit={submit(true)} className="space-y-4" noValidate>
        <Section
          n={1}
          title="Search details"
          hint={form.custom ? "Your own words, searched the way searches worked before the category list." : "Pick business types from the category list."}
        >
          <div className="space-y-3">
            <Segmented
              label="Search type"
              value={form.custom ? "custom" : "list"}
              onChange={v => { set("custom", v === "custom"); setErrors(e => ({ ...e, categories: undefined, business_category: undefined })); }}
              options={[
                { value: "list", label: `Category list${!form.custom && selected > 0 ? ` · ${selected}` : ""}`, icon: <ListChecks className="h-4 w-4" /> },
                { value: "custom", label: "Own category", icon: <Type className="h-4 w-4" /> },
              ]}
            />
            {form.custom ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Business category" error={errors.business_category} hint="e.g. “Tailors”.">
                  {id => <>
                    <Input id={id} list="category-suggestions" value={form.business_category} onChange={e => set("business_category", e.target.value)} placeholder="Textile shops" />
                    <datalist id="category-suggestions">{CATEGORY_SUGGESTIONS.map(s => <option key={s} value={s} />)}</datalist>
                  </>}
                </Field>
                <Field label="Keywords (optional)" hint="Comma-separated. For a category not in the suggestions, a business name must contain one.">
                  {id => <Input id={id} value={form.search_keywords} onChange={e => set("search_keywords", e.target.value)} placeholder="tailor, stitching" />}
                </Field>
              </div>
            ) : (
              <CategoryPicker catalog={catalog} loading={catalogLoading} value={form.categories} onChange={v => set("categories", v)} error={errors.categories} />
            )}
          </div>
        </Section>

        <Section
          n={2}
          title="Location"
          hint={useMap ? "Search OpenStreetMap and pick one or more places: one search is added for each." : "Type a city, area or locality. District and state help find the right place."}
          action={!isEdit && (
            <Segmented
              label="Location input"
              value={locMode}
              onChange={v => { setLocMode(v); setErrors(e => ({ ...e, places: undefined, target_city: undefined })); }}
              options={[
                { value: "type", label: "Type", icon: <Keyboard className="h-4 w-4" /> },
                { value: "map", label: "Find on map", icon: <MapPin className="h-4 w-4" /> },
              ]}
            />
          )}
        >
          {useMap ? (
            <div className="space-y-2">
              <PlacePicker onPick={onPick} pickedIds={places.map(p => p.place_id)} />
              <p className="text-xs text-slate-500">Any city, district or region on OpenStreetMap. Each new search text uses 1 Geoapify credit.</p>
              {errors.places && <p className="text-xs text-red-600">{errors.places}</p>}
              {places.length > 0 && (
                <ul className="flex flex-wrap gap-2 pt-1" aria-label="Picked places">
                  {places.map(o => (
                    <li key={o.place_id} className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 py-1 pl-3 pr-1 text-sm text-indigo-800 ring-1 ring-indigo-200">
                      <MapPin className="h-3.5 w-3.5" />
                      <span title={o.label}>{o.name}</span>
                      <span className="text-xs text-indigo-500">· {PLACE_TYPE_LABELS[o.type]}</span>
                      <button type="button" onClick={() => setPlaces(list => list.filter(p => p.place_id !== o.place_id))}
                        className="rounded-full p-0.5 hover:bg-indigo-100" aria-label={`Remove ${o.name}`}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <Field label="Location" error={errors.target_city} hint="City, area or locality, e.g. Kochi, Thiruvananthapuram, Kozhikode, Bengaluru or Chennai.">
                {id => <Input id={id} value={form.target_city} onChange={e => setLocation("target_city", e.target.value)} placeholder="Kochi" autoComplete="off" />}
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="District (optional)">{id => <Input id={id} value={form.target_district} onChange={e => setLocation("target_district", e.target.value)} placeholder="Ernakulam" />}</Field>
                <Field label="State / region (optional)">{id => <Input id={id} value={form.target_state} onChange={e => setLocation("target_state", e.target.value)} placeholder="Kerala" />}</Field>
                <Field label="Country">{id => <Input id={id} value={form.country} onChange={e => setLocation("country", e.target.value)} />}</Field>
              </div>
              {isEdit && (
                <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <summary className="cursor-pointer text-xs font-medium text-indigo-600">Find the place on the map instead</summary>
                  <div className="pt-2"><PlacePicker onPick={onPick} pickedIds={[]} /></div>
                </details>
              )}
              {pinnedId
                ? <p className="text-xs text-emerald-700">Exact place selected from the map.</p>
                : typedWhere && <p className="text-xs text-slate-500">Will search: <span className="font-medium text-slate-700">{typedWhere}{form.country.trim() ? `, ${form.country.trim()}` : ""}</span></p>}
            </div>
          )}
        </Section>

        <Section n={3} title="Search configuration" hint="Used for every place and every business type in this search.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Radius" error={errors.radius_km} hint="Whole place = the place's own boundary. A radius searches a circle around its centre.">
              {id => (
                <div className="flex gap-2">
                  <div className={customRadius ? "w-32 shrink-0" : "w-full"}>
                  <Select
                    id={id}
                    value={customRadius ? "custom" : form.radius_km}
                    onChange={e => {
                      if (e.target.value === "custom") { setCustomRadius(true); set("radius_km", ""); }
                      else { setCustomRadius(false); set("radius_km", e.target.value); }
                    }}
                  >
                    {RADIUS_OPTIONS.map(r => <option key={r} value={r}>{r ? `${r} km` : "Whole place"}</option>)}
                    <option value="custom">Custom…</option>
                  </Select>
                  </div>
                  {customRadius && (
                    <div className="relative min-w-0 flex-1">
                      <Input
                        type="number" min={RADIUS_MIN_KM} max={RADIUS_MAX_KM} step={0.5} inputMode="decimal"
                        aria-label="Custom radius in km" value={form.radius_km} placeholder="e.g. 15"
                        onChange={e => set("radius_km", e.target.value)} className="pr-10"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-400">km</span>
                    </div>
                  )}
                </div>
              )}
            </Field>
            <Field label="Max results" error={errors.max_results} hint="1–500 businesses per business type and source (own category: per run).">
              {id => <Input id={id} type="number" min={1} max={500} value={form.max_results} onChange={e => set("max_results", e.target.value)} />}
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
            <Switch checked={form.enabled} onChange={v => set("enabled", v)} label="Enabled" />
            <span className="text-sm text-slate-700">{form.enabled ? "Enabled: also searched by the automation" : "Disabled"}</span>
            {errors.enabled && <span className="text-xs text-red-600">{errors.enabled}</span>}
          </div>
        </Section>
      </form>
    </Dialog>
  );
}

/**
 * Live test of one main category in a saved search's place. Every type is
 * searched once in each source; nothing is saved. Shows the real counts.
 */
function TestDialog({ config, catalog, onClose }: { config: SearchConfig; catalog?: CategoryCatalog; onClose: () => void }) {
  const [main, setMain] = useState(catalog?.mains[0]?.id ?? "");
  const test = useMutation({
    mutationFn: () => api<CategoryTestResult>("testCategory", { config_id: config.config_id, main_category: main }),
    onError: showError,
  });
  const r = test.data;
  const where = [config.target_city, config.target_district, config.target_state].filter(Boolean).join(", ");

  return (
    <Dialog open onClose={onClose} title="Test categories" size="lg" footer={<Button onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Searches every type of one main category in <b>{where || "this search's place"}</b>
          {config.radius_meters ? ` (${config.radius_meters / 1000} km radius)` : ""}: Overture Maps and OpenStreetMap, real data, nothing is saved.
          Uses about 1 Geoapify credit and 10 MB of BigQuery per type. Can take a minute.
        </p>
        <div className="flex flex-wrap gap-2">
          <Select value={main} onChange={e => setMain(e.target.value)} aria-label="Main category" className="w-auto flex-1">
            {catalog?.mains.map(m => <option key={m.id} value={m.id}>{m.name} ({m.subs.length} types)</option>)}
          </Select>
          <Button variant="primary" icon={<FlaskConical className="h-4 w-4" />} loading={test.isPending} disabled={!main} onClick={() => test.mutate()}>Run test</Button>
        </div>

        {r && (
          <div className="space-y-2">
            <div className="text-xs text-slate-500">
              {r.name} in {r.location} · {r.seconds} s · Geoapify credits used today: {formatNumber(r.credits_used_today)}
              {r.overture_gb_this_month !== null && ` · BigQuery this month: ${r.overture_gb_this_month} GB`}
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Type</th>
                    <th className="px-3 py-2 font-medium">Overture Maps</th>
                    <th className="px-3 py-2 font-medium">OpenStreetMap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {r.results.map(x => (
                    <tr key={x.sub}>
                      <td className="px-3 py-2 font-medium text-slate-800">{x.name}</td>
                      {x.skipped ? <td colSpan={2} className="px-3 py-2 text-amber-700">{x.skipped}</td> : <>
                        <td className="px-3 py-2"><SourceCell s={x.overture} kind="overture" /></td>
                        <td className="px-3 py-2"><SourceCell s={x.osm} kind="osm" /></td>
                      </>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Found = places of this type in the area (first 20). Possible leads = no website listed; a full run still checks each one.
              0 found is a real result: that source has no such places here.
            </p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function SourceCell({ s, kind }: { s?: CategoryTestResult["results"][number]["overture"]; kind: "overture" | "osm" }) {
  if (!s) return <span className="text-slate-400">—</span>;
  if (!s.ok) return <span className="text-red-600">{s.error}</span>;
  return (
    <div className="space-y-0.5">
      <div className="text-slate-700">
        {s.rows} found · {kind === "overture" ? `${s.with_website} with website · ${s.candidates} possible leads` : `${s.candidates} kept`}
        {kind === "overture" && s.mb !== undefined && <span className="text-xs text-slate-400"> · {s.mb} MB</span>}
      </div>
      {s.samples.length > 0 && <div className="text-xs text-slate-500">e.g. {s.samples.slice(0, 3).map(x => x.name).join(" · ")}</div>}
    </div>
  );
}
