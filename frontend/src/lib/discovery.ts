/**
 * The search (discovery) form shared by the Overview Filter popup and the Search Configuration page:
 * its state, the values sent to the saveConfig API action, validation, and the saved-filter form.
 */
import type { CategoryCatalog, SavedDiscovery, SearchConfig } from "./types";
import { EMPTY_CATEGORIES, categoryParams, countSelected, type CategoryValue } from "../components/CategoryPicker";

export const CATEGORY_SUGGESTIONS = [
  "Textile shops", "Clothing stores", "Restaurants", "Bakeries", "Grocery shops",
  "Salons", "Furniture shops", "Electronics shops", "Cafes",
];

/** "" = the place's own boundary */
export const RADIUS_OPTIONS = ["", "1", "2", "5", "10", "25", "50"];
/** Same limits as the backend (CONFIG.MIN_RADIUS_METERS / MAX_RADIUS_METERS). */
export const RADIUS_MIN_KM = 0.5;
export const RADIUS_MAX_KM = 50;

export type FormState = {
  config_id?: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: string; enabled: boolean;
  /** true: free-text business_category (how searches were made before the category list) */
  custom: boolean; categories: CategoryValue; radius_km: string;
};

export type FormErrors = Partial<Record<keyof FormState | "places", string>>;

/** The "All results" choice (CONFIG.ALL_RESULTS in Apps Script): no limit on new businesses. */
export const ALL_RESULTS = 100000;
export const EMPTY_FORM: FormState = {
  business_category: "", target_city: "", target_district: "", target_state: "", country: "India",
  search_keywords: "", max_results: "100", enabled: true, custom: false, categories: EMPTY_CATEGORIES, radius_km: "",
};

/** A search started from the Overview popup is not added to the schedule unless the user switches that on. */
export const EMPTY_DISCOVERY: FormState = { ...EMPTY_FORM, enabled: false };

export function toForm(c: SearchConfig): FormState {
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

export function toParams(f: FormState, catalog?: CategoryCatalog) {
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

/** True when nothing that identifies a search (type of business or place) has been chosen. */
export function isEmptyDiscovery(f: FormState) {
  const what = f.custom ? f.business_category.trim() : f.categories.all || f.categories.subs.length > 0;
  return !what && !f.target_city.trim() && !f.target_district.trim() && !f.target_state.trim();
}

/** The part of the form kept in a saved filter (matches the backend's SavedFilters.cleanDiscovery_):
 *  business type, place (and its map id), radius, maximum results and automation. */
export function toStored(f: FormState, placeId = ""): SavedDiscovery | undefined {
  const what = f.custom ? f.business_category.trim() : f.categories.all || f.categories.subs.length > 0;
  const where = f.target_city.trim() || f.target_district.trim() || f.target_state.trim() || placeId;
  if (!what && !where && !f.radius_km && !f.enabled && f.max_results === EMPTY_FORM.max_results) return undefined;   // nothing set: no search to remember
  return {
    place_id: placeId,
    config_id: f.config_id ?? "", custom: f.custom, business_category: f.business_category.trim(), search_keywords: f.search_keywords.trim(),
    all: f.categories.all, mains: f.categories.mains, subs: f.categories.subs,
    target_city: f.target_city.trim(), target_district: f.target_district.trim(), target_state: f.target_state.trim(),
    country: f.country.trim(), radius_km: f.radius_km, max_results: f.max_results, enabled: f.enabled,
  };
}

export function fromStored(d?: SavedDiscovery): FormState {
  if (!d) return { ...EMPTY_DISCOVERY };
  return {
    ...EMPTY_DISCOVERY,
    config_id: d.config_id || undefined, custom: d.custom, business_category: d.business_category, search_keywords: d.search_keywords,
    categories: { all: d.all, mains: d.mains, subs: d.subs },
    target_city: d.target_city, target_district: d.target_district, target_state: d.target_state,
    country: d.country || "India", radius_km: d.radius_km, max_results: d.max_results || "100", enabled: d.enabled,
  };
}

/**
 * Checks the fields every search needs. `places` is true when the location comes from the map picker
 * (several places), so the typed location is not required. Returns {} when everything is fine.
 */
export function validateDiscovery(f: FormState, catalog: CategoryCatalog | undefined, opts: { customRadius: boolean; places?: number }): FormErrors {
  const next: FormErrors = {};
  if (f.custom) {
    if (!f.business_category.trim()) next.business_category = "Pick a Business category to search for.";
  } else if (countSelected(f.categories, catalog) === 0) {
    next.categories = "Choose All categories, or a main category and at least one type.";
  }
  if (opts.places !== undefined) {
    if (opts.places === 0) next.places = "Find and pick at least one place.";
  } else if (!f.target_city.trim() && !f.target_district.trim() && !f.target_state.trim()) {
    next.target_city = "Find and pick a place on the map.";
  }
  if (f.radius_km.trim()) {   // empty = the place's own boundary
    const km = Number(f.radius_km);
    if (!Number.isFinite(km) || km < RADIUS_MIN_KM || km > RADIUS_MAX_KM) {
      next.radius_km = `Enter a radius from ${RADIUS_MIN_KM} to ${RADIUS_MAX_KM} km.`;
    }
  }
  const max = Number(f.max_results);
  if (max !== ALL_RESULTS && (!Number.isInteger(max) || max < 1 || max > 500)) next.max_results = "Enter a whole number from 1 to 500.";
  return next;
}
