# Lovable prompt: Business Lead Finder dashboard

This was first written as a Lovable prompt. The dashboard is now built by hand in `frontend/`, and this file is its page and API spec.

---

Build a professional, responsive admin dashboard called **"Business Lead Finder"** with React, TypeScript, Vite, Tailwind CSS, shadcn/ui and TanStack Query. It finds small businesses that have no website and manages them as sales leads.

**IMPORTANT RULES**
- The ONLY backend is an existing Google Apps Script web API (described below). Do NOT add Supabase, Lovable Cloud, a database, or any other backend or auth provider.
- Never put any secret in the code. The two values in config.ts are public identifiers.
- Use the code in STEP 1–3 exactly as written (you may add types and small UI helpers around it).
- Every page needs a footer line: `Data © OpenStreetMap contributors · Powered by Geoapify` with links to https://www.openstreetmap.org/copyright and https://www.geoapify.com/ (this attribution is legally required).
- Show all dates in the Asia/Kolkata timezone, format like "15 Dec 2026, 10:30".
- Add a file `public/_redirects` containing exactly: `/*    /index.html   200`

## STEP 1: src/lib/config.ts
```ts
// Public identifiers (not secrets). Netlify environment variables override these.
export const API_URL: string =
  import.meta.env.VITE_API_URL || "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";
export const GOOGLE_CLIENT_ID: string =
  import.meta.env.VITE_GOOGLE_CLIENT_ID || "1066878048732-3ivu6krt8vmiu6r9bq2gpii0mj4j5adk.apps.googleusercontent.com";
```

## STEP 2: src/lib/api.ts (API client, use exactly)
```ts
import { API_URL } from "./config";

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const TOKEN_KEY = "blf_id_token";
let onUnauthenticated: (() => void) | null = null;

export function setUnauthenticatedHandler(fn: () => void) { onUnauthenticated = fn; }

export function saveToken(token: string) { sessionStorage.setItem(TOKEN_KEY, token); }
export function clearToken() { sessionStorage.removeItem(TOKEN_KEY); }

/** Reads the Google ID token payload (display/expiry only; the backend does the real check). */
export function decodeToken(token: string): { email: string; name?: string; picture?: string; exp: number } | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(atob(part).split("").map(c => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2)).join(""));
    return JSON.parse(json);
  } catch { return null; }
}

/** Returns a stored token that is still valid for at least 60 seconds, else null. */
export function getValidToken(): string | null {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  const payload = decodeToken(token);
  if (!payload || payload.exp * 1000 < Date.now() + 60_000) { clearToken(); return null; }
  return token;
}

/**
 * Calls the Apps Script API. Content-Type text/plain avoids a CORS preflight,
 * which Apps Script cannot answer. The response is always HTTP 200 with { ok, data | error }.
 */
export async function api<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const idToken = getValidToken();
  if (!idToken) { onUnauthenticated?.(); throw new ApiError("UNAUTHENTICATED", "Please sign in."); }
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, idToken, params }),
    });
  } catch {
    throw new ApiError("NETWORK", "Cannot reach the server. Check your internet connection.");
  }
  let body: { ok: boolean; data?: T; error?: { code: string; message: string } };
  try { body = await res.json(); } catch { throw new ApiError("BAD_RESPONSE", "The server sent an unexpected response."); }
  if (!body.ok) {
    const code = body.error?.code ?? "SERVER_ERROR";
    if (code === "UNAUTHENTICATED") { clearToken(); onUnauthenticated?.(); }
    throw new ApiError(code, body.error?.message ?? "Something went wrong.");
  }
  return body.data as T;
}
```

## STEP 3: Google Sign-In (src/lib/auth.tsx)
Create an `AuthProvider` React context:
- Load the script `https://accounts.google.com/gsi/client` once (async, defer).
- On load call:
```ts
window.google.accounts.id.initialize({
  client_id: GOOGLE_CLIENT_ID,
  callback: (resp: { credential: string }) => handleCredential(resp.credential),
  auto_select: true,
  cancel_on_tap_outside: false,
});
```
- `handleCredential(token)`: `saveToken(token)`, then call `api("whoami")`. If it succeeds, the user is signed in (store email, name, picture from `decodeToken`). If it fails with code `FORBIDDEN`, clear the token and show "This Google account is not allowed to use this dashboard." If `NOT_CONFIGURED`, show the error message as-is.
- On startup, if `getValidToken()` returns a token, treat the user as signed in (decode it for name/email/picture).
- `setUnauthenticatedHandler` → sign out and redirect to /login with a toast "Your session expired. Please sign in again."
- `signOut()`: `clearToken()`, `window.google?.accounts.id.disableAutoSelect()`, go to /login.
- Login page (/login): centered card, app name, one-line description, and the official Google button rendered with `window.google.accounts.id.renderButton(element, { theme: "outline", size: "large", text: "signin_with", shape: "pill" })`. Show any sign-in error under the button.
- All other routes are protected: redirect to /login if not signed in.
- Declare `window.google` in a `src/types/google.d.ts` file.

## STEP 4: API actions (all via `api(action, params)`)
| action | params | returns `data` |
|---|---|---|
| `whoami` | none | `{ email }` |
| `getOverview` | none | `{ totals: { businesses_checked, total_discovered, qualified_leads, with_website, without_website, review_pending, review_total }, leads_by_priority: {HIGH?,MEDIUM?,LOW?}, leads_by_status: {[status]: n}, executions: { total, success, partial, failed, running }, latest_execution: ExecutionLog \| null, automation: Automation }` |
| `listLeads` | `{ search?, category?, city?, priority?, status?, sortBy?, sortDir?: "asc"\|"desc", page?: number (1-based), pageSize?: number (max 100) }` | `{ items: Lead[], total, page, pageSize, facets: { categories: string[], cities: string[], priorities: string[], lead_statuses: string[], review_statuses: string[] } }` |
| `getLead` | `{ business_id }` | `Lead` |
| `updateLead` | `{ business_id, lead_status?, phone?, email? }` | updated `Lead` (phone gets cleaned and `lead_priority` recalculated by the server) |
| `exportLeadsCsv` | same filters as listLeads (no paging) | `{ filename, rowCount, csv }`: download `csv` as a file with that filename (type `text/csv;charset=utf-8`) |
| `listReview` | same as listLeads plus `review_status?` | same shape as listLeads, items are `ReviewItem[]` |
| `updateReview` | `{ business_id, review_status: "CONFIRMED_NO_WEBSITE"\|"HAS_WEBSITE"\|"DISCARDED"\|"PENDING", website_url? }` | `{ moved_to: "Qualified Leads" \| "", lead?, review? }` |
| `listConfigs` | none | `SearchConfig[]` |
| `searchPlaces` | `{ text (2+ chars), country_code? ("in") }` | `PlaceOption[]`: cities, areas, districts, states from OpenStreetMap (1 Geoapify credit per new text, cached 6 h) |
| `saveConfig` | `{ config_id? (omit to create), place_id? (from searchPlaces: search exactly that place), business_category, target_city?, target_district?, target_state?, country?, search_keywords?, max_results?: number (1–500), enabled: boolean }` | saved `SearchConfig` |
| `deleteConfig` | `{ config_id }` | `{ deleted }` |
| `listExecutions` | `{ limit?: number }` | `ExecutionLog[]` newest first |
| `getSettings` | none | `{ schedule, schedules: string[], daily_credit_budget, batch_size, search_radius_meters, automation: Automation }` |
| `updateSettings` | any of `{ schedule, daily_credit_budget (10–3000), batch_size (5–100), search_radius_meters (1000–50000) }` | same as getSettings |
| `startAutomation` / `stopAutomation` | none | same as getSettings |
| `runNow` | none | `{ queued: true, message }` |

Types (all dates are ISO strings or empty string ""):
```ts
type Lead = { business_id: string; business_name: string; category: string; phone: string; email: string;
  address: string; city: string; district: string; state: string; country: string; website_url: string;
  website_status: string; lead_priority: "HIGH"|"MEDIUM"|"LOW"|""; source: string; source_url: string;
  discovered_at: string; last_updated: string; lead_status: string; find_contact_url: string;
  verification_notes: string; social_links: string; };
type ReviewItem = Omit<Lead, "lead_priority"|"lead_status"> & { review_status: string };
type SearchConfig = { config_id: string; business_category: string; target_city: string; target_district: string;
  target_state: string; country: string; search_keywords: string; max_results: number; enabled: boolean;
  last_executed: string|null; next_execution: string|null; errors: string[] };
type ExecutionLog = { execution_id: string; execution_start: string; execution_end: string; category: string;
  location: string; total_discovered: number; total_processed: number; websites_found: number;
  no_website_found: number; review_required: number; new_leads_inserted: number; duplicates_skipped: number;
  failed_records: number; execution_status: "RUNNING"|"SUCCESS"|"PARTIAL"|"FAILED"; config_id: string; error_message: string };
type Automation = { enabled: boolean; schedule: string; triggers: string[]; credits_used_today: number;
  job_in_progress: { execution_id: string; config_id: string; processed_so_far: number; note: string } | null };
```
Errors: catch `ApiError` and show `error.message` in a toast. Code `BUSY` → toast "The sheet is busy, try again in a moment."

## STEP 5: Layout and pages
Left sidebar (collapsible to a sheet/drawer on mobile) with: Overview, Qualified Leads, Review Required, Search Configuration, Execution History, Automation Settings. Top bar: page title, signed-in user avatar/name with a "Sign out" menu. Clean, professional look: neutral background, white cards, one accent colour (indigo), rounded-xl, subtle shadows. Use skeleton loaders while loading, friendly empty states, and toasts for success/errors. Requests can take 2–6 seconds, so always show loading states and disable buttons while saving.

**1. Overview (/)**
- Stat cards: Businesses checked, Qualified leads, With website, Without website, Review pending, Total discovered.
- Card "Leads by priority": horizontal bars for HIGH / MEDIUM / LOW with counts.
- Card "Leads by status": counts per lead_status.
- Card "Latest run": status badge, category + location, start/end time, counts (processed, new leads, review, websites found, duplicates, failed), error_message if any.
- Card "Run statistics": total / success / partial / failed / running.
- Card "Automation": ON/OFF badge, schedule, credits used today ("X of budget"), job in progress, and a **Run now** button (calls `runNow`, shows the returned message).
- Refresh button at the top. Refetch every 60 seconds.

**2. Qualified Leads (/leads)**
- Toolbar: search box (debounced 400 ms), dropdown filters Category, City (from `facets`), Priority, Lead status; "Clear filters"; **Export CSV** button (uses current filters).
- Table columns: Business name, Category, City, Phone, Priority (coloured badge: HIGH green, MEDIUM amber, LOW grey), Status, Discovered. Sortable by name, discovered date, priority. Server-side pagination (25 per page) with "Showing 1–25 of N".
- On mobile, show cards instead of the table.
- Row click opens a right-side Sheet "Lead details": all fields, verification_notes, social_links as clickable links, and:
  - Button **"Find contact on Google Maps"** → opens `find_contact_url` in a new tab (show this button prominently when phone is empty, with hint "Open Google Maps, then type the phone number below").
  - Link "View on OpenStreetMap" → `source_url`.
  - Editable fields: Phone, Email, Lead status (select from `facets.lead_statuses`). **Save** calls `updateLead`; on success update the row, show the new priority, toast "Saved".

**3. Review Required (/review)**
- Explain at the top: "These businesses could not be verified automatically. Check them and decide."
- Filter by review_status (default PENDING) plus search, category, city.
- Table/cards: Business name, City, website_url (if any), verification_notes (truncate, full text on hover/expand), review_status.
- Actions per row: **Find contact** (find_contact_url), **Open website** (if website_url), **No website → make lead** (`CONFIRMED_NO_WEBSITE`, remove the row from the list, toast "Moved to Qualified Leads"), **Has website** (dialog with optional URL input → `HAS_WEBSITE`), **Discard** (`DISCARDED`).

**4. Search Configuration (/configs)**
- Table: Category, City, District, State, Keywords, Max results, Enabled (switch that saves immediately), Last run, Next run, and any `errors` shown in red.
- "Add search" button and an edit action → dialog form: Business category (text input with suggestions: Textile shops, Clothing stores, Restaurants, Bakeries, Grocery shops, Salons, Furniture shops, Electronics shops, Cafes), City, District, State, Country (default India), Keywords (comma-separated), Max results (1–500, default 100), Enabled. Validate: category required and at least one of city/district/state. Save via `saveConfig`.
- Delete with a confirmation dialog → `deleteConfig`.
- Help text: "Each row is one category in one place. Add as many rows as you like."

**5. Execution History (/executions)**
- Table from `listExecutions({ limit: 100 })`: Started, Ended, Category, Location, Processed, New leads, Review, Websites found, Duplicates, Failed, Status badge (RUNNING blue with spinner, SUCCESS green, PARTIAL amber, FAILED red). Click a row to see error_message. Refetch every 30 seconds while any row is RUNNING.

**6. Automation Settings (/settings)**
- Automation switch: ON calls `startAutomation`, OFF calls `stopAutomation`.
- Schedule select (from `schedules`, show friendly labels: Every hour, Every 6 hours, Every 12 hours, Daily (9 AM), Weekly (Monday 9 AM)).
- Number inputs: Daily credit budget (10–3000), Batch size (5–100), Search radius in metres (1000–50000). **Save** → `updateSettings`.
- **Run now** button.
- Status panel: credits used today, job in progress, active triggers.
- Info box: "Runs on Google's servers, so your computer can be off. Free limits: about 80 businesses per run, roughly 1,500 per day, and 3,000 Geoapify credits per day."
