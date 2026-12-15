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

To change the schedule: edit `SCHEDULE` in **Project Settings → Script Properties**, then click **Start automatic schedule** again.
The old trigger is replaced, never duplicated.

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
| Search Config | One row per category and location. Set `enabled` to TRUE. |
| Execution Logs | One row per job: counts, status and errors |
| Processed Index (hidden) | Every business already checked, so it is never checked twice. Do not edit. |

## Troubleshooting

- **A job is stuck**: in Apps Script, run `resetCurrentJob`. The job is marked FAILED; saved leads are kept.
- **Errors**: open **Apps Script → Executions** and the `error_message` column in Execution Logs.
- **Check a business again**: delete its row from the hidden *Processed Index* sheet (right-click the sheet tabs → *Show sheet*) and from Leads/Review.
