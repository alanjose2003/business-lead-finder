# Social Media Discovery – Setup & Deployment Guide

## Architecture
- **Frontend (`frontend/`)**: React + Vite UI (`/social` page and Lead drawer integration). Calls `/api/gas` (Apps Script) for stored profiles/tasks and `/api/social-discovery/*` (Netlify/Vite proxy) for live Playwright jobs.
- **Apps Script (`apps-script/`)**: `SocialMedia.js`, `Config.js`, `DashboardAPI.js`, `Scheduler.js` manage `Social_Media_Profiles` and `Social_Discovery_Tasks` in Google Sheets.
- **Playwright Worker (`social-discovery-worker/`)**: Standalone Node.js service running Chromium for website inspection and DuckDuckGo public search discovery.

## 1. Local Development
1. Install worker dependencies and Chromium:
   ```bash
   cd social-discovery-worker
   npm install
   npx playwright install chromium
   ```
2. Copy `social-discovery-worker/.env.example` to `social-discovery-worker/.env` and set `WORKER_API_SECRET` (plus `GOOGLE_SHEETS_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON` if you want the worker to also write directly to Sheets).
3. In `frontend/.env.local`, set `WORKER_API_SECRET` to the same secret (used only by Vite's dev server proxy, never bundled into the browser).
4. Start the worker (`npm run dev` in `social-discovery-worker/`) and the frontend (`npm run dev` in `frontend/`).

## 2. Production Deployment (Independent of Netlify)
Deploy `social-discovery-worker/` using the provided `Dockerfile` (based on `mcr.microsoft.com/playwright:v1.51.1-noble`) to:
- **AWS ECS (Fargate) / AWS App Runner / EC2**
- **Railway**, **Render**, or **Fly.io** (persistent Node + Docker service)

Set on the worker host:
- `PORT=3001`
- `WORKER_API_SECRET=<strong-random-secret>`
- `ALLOWED_ORIGINS=https://super-cranachan-f92ba8.netlify.app`
- `GOOGLE_SHEETS_ID=<your-spreadsheet-id>` (optional if relying on dashboard sync)
- `GOOGLE_SERVICE_ACCOUNT_JSON=<service-account-json>` (optional)

Set on **Netlify** (Site configuration → Environment variables):
- `SOCIAL_WORKER_URL=https://your-worker-domain`
- `WORKER_API_SECRET=<same-strong-random-secret>`

Set in **Apps Script** (Project Settings → Script Properties, only if using automatic background discovery):
- `SOCIAL_WORKER_URL=https://your-worker-domain`
- `SOCIAL_WORKER_SECRET=<same-strong-random-secret>`

## Browserless (Playwright) stage, serverless mode

When `SOCIAL_WORKER_URL` is not set, `/api/social-discovery/*` runs discovery inside the Netlify function
(`frontend/netlify/functions/social-discovery-status.mts`). If `BROWSERLESS_TOKEN` is also set, each business goes through:

1. **Stage 1** (`social-serverless.mts`): website + contact page + DuckDuckGo HTML search, and, at the same time,
2. **Stage 2** (`social-browserless.mts`): Playwright on Browserless renders the website (home + one contact/about page, honouring `robots.txt`)
   and searches DuckDuckGo only for platforms that were not searched in Stage 1 and are not already Verified.
3. **Merge**: both stages' raw candidates go through the same scoring and de-duplication (`finalizeProfiles`), strongest score wins.

Without the token, or if Browserless cannot be reached, Stage 1 results are returned with a warning in the task's `error_message`.

Netlify environment variables (server-side only, never `VITE_`-prefixed):
- `BROWSERLESS_TOKEN`: Browserless API token. Never logged; removed from every error message.
- `SOCIAL_DISCOVERY_BUDGET_MS` (optional, default 40000, range 8000–52000): total time per request. Netlify stops synchronous functions after 60 s,
  so a bulk request returns the finished businesses and lists the rest in `skipped`.

**Packaging:** verified with Netlify's own function bundler (`@netlify/zip-it-and-ship-it`, `nft` mode): `playwright-core` is shipped next to the function
and connects to Browserless, so no `netlify.toml` change is needed. It is also loaded lazily: if it ever cannot load, only the browser stage is skipped
(warning "playwright-core could not be loaded") and the rest of discovery keeps working.

**Search provider:** DuckDuckGo's HTML endpoint currently answers automated requests with a bot challenge (HTTP 202). The code stops when that happens
(it never tries to get around it), so businesses without a website are only discovered when the search provider responds.

## Automatic discovery (background)

When **Automatic social discovery** is ON (Settings, or the switch on the Social Discovery page), every business the Scheduler saves is queued in
`Social_Discovery_Tasks` (duplicates are skipped) and Apps Script pings the Netlify background function `social-discovery-background`. Business discovery
never waits for it. The function pulls tasks from Apps Script (`socialWorkerClaim`), discovers profiles (Browserless + the existing website/search engine),
and reports each result (`socialWorkerComplete`). Task states: Queued, Processing, Completed, Failed, Cancelled. A task is retried up to 3 times; one that
stays in Processing for 20 minutes is put back in the queue. If a search provider rate-limits, the run stops politely, the task goes back to the queue and
is tried again on the next wake (after the next discovery run). Turning the switch OFF only stops new businesses being queued; existing results and tasks are kept.
Already-queued tasks are not processed while it is OFF.

One-time setup (nothing is deployed for you):
1. Pick a long random secret (24+ characters). Put the same value in **Apps Script > Script Properties** as `SOCIAL_WORKER_SECRET` and in **Netlify > Environment variables** as `WORKER_API_SECRET`.
2. Apps Script Script Property `SOCIAL_WORKER_URL` = your site address, e.g. `https://your-site.netlify.app` (no path).
3. Netlify variables: `WORKER_API_SECRET`, `BROWSERLESS_TOKEN`, and `APPS_SCRIPT_URL` (or `VITE_API_URL`). Leave Netlify's own `SOCIAL_WORKER_URL` **unset**
   (when set, the dashboard's manual discovery is forwarded to an external worker instead).
4. Deploy Apps Script (new version) and Netlify, then switch Automatic social discovery ON.

The worker secret can only call the two worker actions; it cannot read leads or change settings. Google sign-in still protects every dashboard action.
