import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Info, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import type { PlaceOption, SearchConfig } from "../lib/types";
import { PLACE_TYPE_LABELS, PlacePicker } from "../components/PlacePicker";
import { formatDate } from "../lib/format";
import {
  Button, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, Input, PageHeader, Switch, TableSkeleton, showError,
} from "../components/ui";

const CATEGORY_SUGGESTIONS = [
  "Textile shops", "Clothing stores", "Restaurants", "Bakeries", "Grocery shops",
  "Salons", "Furniture shops", "Electronics shops", "Cafes",
];

type FormState = {
  config_id?: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: string; enabled: boolean;
};

const EMPTY_FORM: FormState = {
  business_category: "", target_city: "", target_district: "", target_state: "", country: "India",
  search_keywords: "", max_results: "100", enabled: true,
};

function toForm(c: SearchConfig): FormState {
  return {
    config_id: c.config_id, business_category: c.business_category, target_city: c.target_city,
    target_district: c.target_district, target_state: c.target_state, country: c.country || "India",
    search_keywords: c.search_keywords, max_results: String(c.max_results || 100), enabled: c.enabled,
  };
}

function toParams(f: FormState) {
  return {
    ...(f.config_id ? { config_id: f.config_id } : {}),
    business_category: f.business_category.trim(), target_city: f.target_city.trim(),
    target_district: f.target_district.trim(), target_state: f.target_state.trim(),
    country: f.country.trim() || "India", search_keywords: f.search_keywords.trim(),
    max_results: Number(f.max_results), enabled: f.enabled,
  };
}

export default function Configs() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<FormState | null>(null);
  const [deleting, setDeleting] = useState<SearchConfig | null>(null);

  const q = useQuery({ queryKey: ["configs"], queryFn: () => api<SearchConfig[]>("listConfigs") });

  const replaceInCache = (saved: SearchConfig) =>
    queryClient.setQueryData<SearchConfig[]>(["configs"], old => {
      if (!old) return [saved];
      return old.some(c => c.config_id === saved.config_id)
        ? old.map(c => (c.config_id === saved.config_id ? saved : c))
        : [...old, saved];
    });

  const toggle = useMutation({
    mutationFn: (c: SearchConfig) => api<SearchConfig>("saveConfig", toParams({ ...toForm(c), enabled: !c.enabled })),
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
        description="Each row is one category in one place. Add as many rows as you like."
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ ...EMPTY_FORM })}>Add search</Button>}
      />

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {q.isPending ? <TableSkeleton rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
          <EmptyState
            title="No searches yet"
            message="Add a search such as “Bakeries in Kochi” and turn it on. The automation will look for matching businesses."
            action={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ ...EMPTY_FORM })}>Add search</Button>}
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
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{c.business_category || "—"}</div>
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
                    </div>
                    <Switch checked={c.enabled} label={`Enable ${c.business_category}`} disabled={toggle.isPending && toggle.variables?.config_id === c.config_id} onChange={() => toggle.mutate(c)} />
                  </div>
                  {c.errors?.length > 0 && <div className="text-xs text-red-600">{c.errors.join("; ")}</div>}
                  <div className="text-xs text-slate-500">Last run {formatDate(c.last_executed)} · Next {c.enabled ? formatDate(c.next_execution) : "—"} · Max {c.max_results}</div>
                  <div className="flex gap-2">
                    <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(toForm(c))}>Edit</Button>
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
        <p>To cover more places, click <b>Add search</b> and pick several places: one row is created for each. Only enabled rows are searched, one row per run, in turn.</p>
      </div>

      {editing && <ConfigDialog initial={editing} onClose={() => setEditing(null)} onSaved={(saved) => { saved.forEach(replaceInCache); setEditing(null); }} />}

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

function ConfigDialog({ initial, onClose, onSaved }: { initial: FormState; onClose: () => void; onSaved: (c: SearchConfig[]) => void }) {
  const isEdit = Boolean(initial.config_id);
  const [form, setForm] = useState<FormState>(initial);
  const [places, setPlaces] = useState<PlaceOption[]>([]);   // add mode: one new row per place
  const [pinnedId, setPinnedId] = useState("");              // edit mode: place picked from the list
  const [errors, setErrors] = useState<Partial<Record<keyof FormState | "places", string>>>({});
  useEffect(() => setForm(initial), [initial]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm(f => ({ ...f, [key]: value }));
  // Typing a location by hand means it is no longer the exact place picked from the list
  const setLocation = <K extends "target_city" | "target_district" | "target_state" | "country">(key: K, value: string) => {
    setPinnedId("");
    set(key, value);
  };

  const onPick = (o: PlaceOption) => {
    setErrors(e => ({ ...e, places: undefined, target_city: undefined }));
    if (isEdit) {
      setForm(f => ({ ...f, target_city: o.target_city, target_district: o.target_district, target_state: o.target_state, country: o.country }));
      setPinnedId(o.place_id);
    } else {
      setPlaces(list => [...list, o]);
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      if (isEdit || places.length === 0) {
        return [await api<SearchConfig>("saveConfig", { ...toParams(form), place_id: pinnedId || undefined })];
      }
      // One row per picked place, one after another (the sheet takes one write at a time)
      const saved: SearchConfig[] = [];
      for (const o of places) {
        try {
          saved.push(await api<SearchConfig>("saveConfig", {
            ...toParams({ ...form, target_city: o.target_city, target_district: o.target_district, target_state: o.target_state, country: o.country }),
            place_id: o.place_id,
          }));
        } catch (err) {
          if (saved.length) onSaved(saved);
          throw err;
        }
      }
      return saved;
    },
    onSuccess: (saved) => {
      toast.success(isEdit ? "Search updated" : saved.length === 1 ? "Search added" : `${saved.length} searches added`);
      onSaved(saved);
    },
    onError: showError,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!form.business_category.trim()) next.business_category = "Business category is required.";
    const manualLocation = form.target_city.trim() || form.target_district.trim() || form.target_state.trim();
    if (!manualLocation && places.length === 0) {
      next.places = "Pick at least one place, or type a city, district or state below.";
    }
    const max = Number(form.max_results);
    if (!Number.isInteger(max) || max < 1 || max > 500) next.max_results = "Enter a whole number from 1 to 500.";
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate();
  };

  const showManual = isEdit || places.length === 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title={isEdit ? "Edit search" : "Add search"}
      size="lg"
      footer={<>
        <Button onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button variant="primary" type="submit" form="config-form" loading={save.isPending}>
          {!isEdit && places.length > 1 ? `Save ${places.length} searches` : "Save"}
        </Button>
      </>}
    >
      <form id="config-form" onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <Field label="Business category" error={errors.business_category} hint="Pick a suggestion or type your own, e.g. “Tailors”.">
            {id => <>
              <Input id={id} list="category-suggestions" value={form.business_category} onChange={e => set("business_category", e.target.value)} placeholder="Textile shops" autoFocus />
              <datalist id="category-suggestions">{CATEGORY_SUGGESTIONS.map(s => <option key={s} value={s} />)}</datalist>
            </>}
          </Field>
        </div>

        <div className="space-y-2 sm:col-span-2">
          <span className="block text-sm font-medium text-slate-700">{isEdit ? "Change place" : "Places"}</span>
          <PlacePicker onPick={onPick} pickedIds={places.map(p => p.place_id)} />
          <p className="text-xs text-slate-500">
            Any place on OpenStreetMap. {isEdit ? "" : "Pick several to add one search per place. "}Each new search text uses 1 Geoapify credit.
          </p>
          {errors.places && <p className="text-xs text-red-600">{errors.places}</p>}
          {!isEdit && places.length > 0 && (
            <ul className="flex flex-wrap gap-2 pt-1">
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
          {isEdit && pinnedId && <p className="text-xs text-emerald-700">Exact place selected from the map.</p>}
        </div>

        {showManual && <>
          {!isEdit && <p className="text-xs font-medium uppercase tracking-wide text-slate-400 sm:col-span-2">Or type the location yourself</p>}
          <Field label="City" error={errors.target_city}>{id => <Input id={id} value={form.target_city} onChange={e => setLocation("target_city", e.target.value)} placeholder="Kochi" />}</Field>
          <Field label="District">{id => <Input id={id} value={form.target_district} onChange={e => setLocation("target_district", e.target.value)} placeholder="Ernakulam" />}</Field>
          <Field label="State">{id => <Input id={id} value={form.target_state} onChange={e => setLocation("target_state", e.target.value)} placeholder="Kerala" />}</Field>
          <Field label="Country">{id => <Input id={id} value={form.country} onChange={e => setLocation("country", e.target.value)} />}</Field>
        </>}

        <div className="sm:col-span-2">
          <Field label="Keywords (optional)" hint="Comma-separated, e.g. tailor, stitching. Only used when the category is not one of the suggestions: then a business name must contain one of these words.">
            {id => <Input id={id} value={form.search_keywords} onChange={e => set("search_keywords", e.target.value)} />}
          </Field>
        </div>
        <Field label="Max results" error={errors.max_results} hint="1–500 businesses per run of this search.">
          {id => <Input id={id} type="number" min={1} max={500} value={form.max_results} onChange={e => set("max_results", e.target.value)} />}
        </Field>
        <div className="flex items-center gap-3 sm:pt-7">
          <Switch checked={form.enabled} onChange={v => set("enabled", v)} label="Enabled" />
          <span className="text-sm text-slate-700">{form.enabled ? "Enabled" : "Disabled"}</span>
        </div>
      </form>
    </Dialog>
  );
}
