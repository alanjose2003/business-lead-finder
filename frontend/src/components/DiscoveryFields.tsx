import type { PlaceOption } from "../lib/types";
import { PlacePicker } from "./PlacePicker";
import { Field, Input } from "./ui";
import { ALL_RESULTS, RADIUS_MAX_KM, RADIUS_MIN_KM, type FormErrors, type FormState } from "../lib/discovery";

/**
 * The search fields in the Overview Filter popup: the place (found on the map), how far, how many.
 * What to search for comes from the popup's Business category filter. State and rules live in lib/discovery.ts.
 */
type Props = {
  form: FormState;
  onChange: (patch: Partial<FormState>) => void;
  errors: FormErrors;
  onClearError: (k: keyof FormErrors) => void;
  customRadius: boolean;
  onCustomRadius: (v: boolean) => void;
  /** place_id of the place picked from the map ("" = none) */
  pinnedId: string;
  onPin: (id: string) => void;
};

/** Which fields to show: the place (top of the popup) or the radius and result limit (bottom). */
export function DiscoveryFields({ part, ...props }: Props & { part: "where" | "limits" }) {
  return part === "where" ? <WhereFields {...props} /> : <LimitFields {...props} />;
}

function WhereFields({ form, onChange, errors, onClearError, pinnedId, onPin }: Props) {
  const picked = (o: PlaceOption) => {
    onChange({ target_city: o.target_city, target_district: o.target_district, target_state: o.target_state, country: o.country });
    onClearError("target_city");
    onPin(o.place_id);
  };
  const parts = [form.target_city, form.target_district, form.target_state].map(x => x.trim()).filter(Boolean);
  // The country alone ("India" by default) is not a chosen place.
  const where = parts.length ? [...parts, form.country.trim()].filter(Boolean).join(", ") : "";

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-[13px] font-semibold text-ink-700">Location</p>
        <PlacePicker onPick={picked} pickedIds={pinnedId ? [pinnedId] : []} />
        {errors.target_city && <p className="text-xs text-danger-600" role="alert">{errors.target_city}</p>}
        {where && <p className="text-xs text-success-700">Selected: <span className="font-medium">{where}</span></p>}
      </div>
    </div>
  );
}

/** A number of new businesses, or all of them. */
export function MaxResultsField({ label, value, error, onChange }: { label: string; value: string; error?: string; onChange: (v: string) => void }) {
  const all = Number(value) === ALL_RESULTS;
  return (
    <div>
      <Field label={label} error={error} hint="New businesses to find (1–500), sorted into leads, websites and reviews. Ones you already have don't count.">
        {id => <Input id={id} type={all ? "text" : "number"} min={1} max={500} disabled={all}
          value={all ? "All results" : value} onChange={e => onChange(e.target.value)} />}
      </Field>
      <label className="mt-2 flex items-center gap-2 text-[13px] text-ink-700">
        <input type="checkbox" className="h-4 w-4" checked={all} onChange={e => onChange(e.target.checked ? String(ALL_RESULTS) : "100")} />
        All results (uses more credits and takes longer)
      </label>
    </div>
  );
}

function LimitFields({ form, onChange, errors, onClearError }: Props) {
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => { onChange({ [k]: v } as Partial<FormState>); onClearError(k); };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Search Radius" error={errors.radius_km} hint="Type a radius (0.5–50 km). Empty = the place's own boundary.">
          {id => (
            <div className="relative">
              <Input id={id} type="number" min={RADIUS_MIN_KM} max={RADIUS_MAX_KM} step={0.5} inputMode="decimal"
                value={form.radius_km} placeholder="Whole place" onChange={e => set("radius_km", e.target.value)} className="pr-10" />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-400">km</span>
            </div>
          )}
        </Field>
        <MaxResultsField label="Maximum Results" value={form.max_results} error={errors.max_results} onChange={v => set("max_results", v)} />
      </div>
    </div>
  );
}
