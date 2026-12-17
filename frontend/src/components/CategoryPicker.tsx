import clsx from "clsx";
import { Check, Info, Layers, X } from "lucide-react";
import type { CategoryCatalog, CategoryMain } from "../lib/types";
import { Select, Skeleton } from "./ui";

/** all: every category. Otherwise the main categories added and the subcategories ticked (ids). */
export type CategoryValue = { all: boolean; mains: string[]; subs: string[] };

export const EMPTY_CATEGORIES: CategoryValue = { all: false, mains: [], subs: [] };

/** Number of subcategories the value searches. */
export function countSelected(value: CategoryValue, catalog?: CategoryCatalog) {
  if (!catalog) return 0;
  if (value.all) return catalog.mains.reduce((n, m) => n + m.subs.length, 0);
  return value.subs.length;
}

/** Parameters for the saveConfig API action. */
export function categoryParams(value: CategoryValue, catalog?: CategoryCatalog) {
  if (value.all) return { main_categories: catalog?.all_label ?? "All categories", subcategories: [] as string[] };
  const mains = value.mains.filter(id => catalog?.mains.find(m => m.id === id)?.subs.some(s => value.subs.includes(s.id)));
  return { main_categories: mains, subcategories: value.subs };
}

/**
 * Pick "All categories", or one or more main categories and, inside each,
 * the subcategories to search. Only a main category's own subcategories are shown.
 */
export function CategoryPicker({ catalog, loading, value, onChange, error }: {
  catalog?: CategoryCatalog; loading?: boolean; value: CategoryValue; onChange: (v: CategoryValue) => void; error?: string;
}) {
  if (loading || !catalog) return <Skeleton className="h-24 rounded-card" />;
  const total = catalog.mains.reduce((n, m) => n + m.subs.length, 0);
  const available = catalog.mains.filter(m => !value.mains.includes(m.id));

  const addMain = (id: string) => {
    const main = catalog.mains.find(m => m.id === id);
    if (!main) return;
    onChange({ all: false, mains: [...value.mains, id], subs: [...value.subs, ...main.subs.map(s => s.id).filter(s => !value.subs.includes(s))] });
  };
  const removeMain = (main: CategoryMain) => onChange({
    ...value, mains: value.mains.filter(m => m !== main.id), subs: value.subs.filter(s => !main.subs.some(x => x.id === s)),
  });
  const toggleSub = (id: string) => onChange({
    ...value, subs: value.subs.includes(id) ? value.subs.filter(s => s !== id) : [...value.subs, id],
  });
  const setAllOf = (main: CategoryMain, on: boolean) => {
    const ids = main.subs.map(s => s.id);
    onChange({ ...value, subs: on ? [...value.subs.filter(s => !ids.includes(s)), ...ids] : value.subs.filter(s => !ids.includes(s)) });
  };

  return (
    <div className="space-y-3">
      <label className={clsx(
        "flex cursor-pointer items-center gap-3 rounded-card border p-3 text-sm transition-colors",
        value.all ? "border-brand-300 bg-brand-50" : "border-ink-200 hover:bg-ink-50",
      )}>
        <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
          checked={value.all} onChange={e => onChange(e.target.checked ? { all: true, mains: [], subs: [] } : EMPTY_CATEGORIES)} />
        <Layers className="h-4 w-4 text-brand-500" />
        <span className="font-medium text-ink-800">{catalog.all_label}</span>
        <span className="text-xs text-ink-500">all 10 main categories, {total} types of business</span>
      </label>

      {!value.all && <>
        <Select value="" onChange={e => { if (e.target.value) addMain(e.target.value); }} aria-label="Add a main category" disabled={!available.length}>
          <option value="">{value.mains.length ? "Add another main category…" : "Choose a main category…"}</option>
          {available.map(m => <option key={m.id} value={m.id}>{m.name} ({m.subs.length})</option>)}
        </Select>

        {value.mains.map(id => {
          const main = catalog.mains.find(m => m.id === id);
          if (!main) return null;
          const picked = main.subs.filter(s => value.subs.includes(s.id)).length;
          return (
            <div key={id} className="rounded-card border border-ink-200 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-sm font-medium text-ink-800">
                  {main.name} <span className="font-normal text-ink-500">· {picked} of {main.subs.length}</span>
                </div>
                <div className="flex items-center gap-1 text-xs">
                  <button type="button" className="rounded px-2 py-1 text-brand-600 hover:bg-brand-50" onClick={() => setAllOf(main, picked !== main.subs.length)}>
                    {picked === main.subs.length ? "Clear all" : "Select all"}
                  </button>
                  <button type="button" className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-600" onClick={() => removeMain(main)} aria-label={`Remove ${main.name}`}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {main.subs.map(s => {
                  const on = value.subs.includes(s.id);
                  return (
                    <button key={s.id} type="button" onClick={() => toggleSub(s.id)} aria-pressed={on}
                      title={`OpenStreetMap: ${s.osm_keys.join(", ")}${s.osm_names ? ` (names: ${s.osm_names})` : ""}\nOverture: ${[...s.overture_ids, s.overture_pattern].filter(Boolean).join(", ") || "—"}${s.overture_names ? ` (names: ${s.overture_names})` : ""}`}
                      className={clsx(
                        "inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm ring-1 transition-colors",
                        on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-300 hover:bg-ink-50",
                      )}>
                      {on && <Check className="h-3.5 w-3.5" />}{s.name}
                    </button>
                  );
                })}
              </div>
              {picked === 0 && <p className="mt-2 text-xs text-warning-700">Pick at least one, or remove this main category.</p>}
            </div>
          );
        })}
      </>}

      {error && <p className="text-xs text-danger-600">{error}</p>}
      <p className="flex items-start gap-1.5 text-xs text-ink-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Each type is searched on its own: Overture Maps first, then OpenStreetMap. Hover a type to see exactly what is searched.
      </p>
    </div>
  );
}
