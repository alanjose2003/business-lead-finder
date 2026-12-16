# Operating the Business Lead Finder backend

## Daily limits

| Limit | Free Gmail account | What the system does |
|---|---|---|
| Time per run | 6 minutes | Stops at about 4.5 minutes, saves progress, continues 1 minute later |
| Trigger time per day | 90 minutes | Work pauses when Google stops it and resumes on the next trigger |
| Web requests per day | 20,000 | About 3–6 per business for the website checks |
| Geoapify credits per day | 3,000 (free plan) | Stops at 2,500 (`DAILY_CREDIT_BUDGET`), resumes after 5:30 AM IST |

Realistic throughput is about 80 businesses per run and up to roughly 1,500 per day.
Google can change these quotas at any time, so the system never promises continuous running.

## Menu: Lead Finder

| Item | What it does |
|---|---|
| ▶ Run now | Runs one batch immediately, even if automation is off or nothing is due |
| ⏱ Start automatic schedule | Creates the trigger (`SCHEDULE` property: HOURLY, EVERY_6_HOURS, EVERY_12_HOURS, DAILY, WEEKLY) |
| ⏹ Stop automatic schedule | Removes the triggers. Unfinished work is kept. |
| ℹ Show automation status | Triggers, job in progress, credits used today |
| ☎ Convert phone numbers to the new format | Rewrites phones already in Qualified Leads and Review Required (mobile 9082937498, landline 04842345678, several joined with ", ") and recalculates priority. Unreadable numbers are left as they are. Safe to run again. |
| 7. Test Overture Maps | Read-only check of the Overture connection: query size (free dry run) and one small query near a known place. Changes no sheet. |
| 🔎 Fill missing contacts from Overture Maps | Fills empty phone / email cells of existing rows (one query per town). A Qualified Lead still marked NEW for which Overture lists a real website moves to Review Required. Never overwrites a value. Safe to run again. |
| 8. Test categories | Live, read-only test of the 10 main categories on the place of the first enabled Search Config: each subcategory searched once in Overture and OpenStreetMap. Stops before 6 minutes; run again to continue. See [categories.md](categories.md). |

To change the schedule: edit `SCHEDULE` in **Project Settings → Script Properties**, then click **Start automatic schedule** again.
The old trigger is replaced, never duplicated.

## Overture Maps (extra phone / email / website source)

Overture Maps is used two ways during every run:

1. **Second source of businesses.** After the OpenStreetMap search of a
   Search Config finishes, the same category and area are searched in
   Overture (up to `max_results` more businesses, one BigQuery query).
   Businesses that already list a real website are skipped (counted as
   websites found). A shop that both sources list (similar name within
   100 m) is checked only once. These rows have source "Overture Maps".
2. **Filling gaps.** OpenStreetMap businesses that miss a phone, email or
   website are looked up in Overture (one query per page, matched by name
   within 150 m). It never replaces OpenStreetMap values. The source column
   then says "OpenStreetMap (Geoapify) + Overture Maps" and the notes say
   what was filled.

`OVERTURE_DISCOVERY` = `false` keeps only use 2.

Data: © Overture Maps Foundation, read from the free BigQuery public table
`bigquery-public-data.overture_maps.place`.

Setup (once):
1. Google Cloud Console → pick your project (the one with the sign-in client)
   → copy its **Project ID** from the dashboard.
2. Open https://console.cloud.google.com/bigquery once with that project
   selected. Without billing it runs as the free **BigQuery sandbox**
   (no card, 1 TiB of queries a month).
3. Apps Script → Project Settings → Script Properties → add
   `OVERTURE_PROJECT_ID` = that Project ID.
4. In the editor run `testOverture` and allow the new BigQuery permission.

Limits (Script Properties, optional): `OVERTURE_MAX_GB_PER_QUERY` (default 100, compared with the worst-case estimate; real use is far lower because the table is sorted by location),
`OVERTURE_MONTHLY_GB` (default 900). A query is sized first with a free dry run
and skipped if it would pass either limit; the run carries on without it.
`OVERTURE_ENABLED` = `false` turns Overture off.

Foursquare is not used: its API terms forbid storing phone / email / website
on free and pay-as-you-go plans.

## Updating code without losing anything

```
cd "$HOME\OneDrive\Desktop\business-lead-finder"
clasp push
git add -A
git commit -m "what changed"
git push
```

- `clasp push` replaces **code only**. Triggers, Script Properties (including the API key) and all spreadsheet data stay as they are.
- If a change adds new sheet columns, run **Lead Finder → 1. Run setup** once. Setup adds missing columns at the end and never deletes data.
- Do not rename `runScheduled` or `runContinuation`: the triggers call these names.
- If a change goes wrong, go back with `git checkout <previous-commit> -- apps-script` and `clasp push`.

## Dashboard API (web app)

- Deployed as **Execute as: Me** and **Who has access: Anyone**. The URL is public, so every data request must carry a Google ID token. `ALLOWED_EMAILS` decides who gets in.
- Script Properties needed: `GOOGLE_CLIENT_ID` (from Google Cloud, not secret) and `ALLOWED_EMAILS` (comma-separated).
- **Updating the API code:** `clasp push` alone does NOT change the live web app. Then go to
  **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**.
  The URL stays the same, so Netlify needs no change. Never use "New deployment" for updates: that creates a new URL.

## Sheets

| Sheet | Purpose |
|---|---|
| Qualified Leads | NO_WEBSITE_FOUND businesses. Type a phone number (from the `find_contact_url` link) to update `lead_priority` automatically. |
| Review Required | NOT_VERIFIED businesses, with `verification_notes` explaining why |
| Search Config | One row per search: business types (`main_categories`, `subcategories`, or a typed `business_category`), location, optional `radius_meters`. Set `enabled` to TRUE. See [categories.md](categories.md). |
| Execution Logs | One row per job: counts, status and errors |
| Processed Index (hidden) | Every business already checked, so it is never checked twice. Do not edit. |

## Troubleshooting

- **A job is stuck**: in Apps Script, run `resetCurrentJob`. The job is marked FAILED; saved leads are kept.
- **Errors**: open **Apps Script → Executions** and the `error_message` column in Execution Logs.
- **Check a business again**: delete its row from the hidden *Processed Index* sheet (right-click the sheet tabs → *Show sheet*) and from Leads/Review.
