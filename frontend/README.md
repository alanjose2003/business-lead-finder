# Frontend: Business Lead Finder dashboard

React 19 + TypeScript + Vite + Tailwind CSS + TanStack Query. Hosted on Netlify.
It talks only to the Apps Script web API (see `../apps-script/DashboardAPI.js`).
The original page spec is in [../documentation/lovable-prompt.md](../documentation/lovable-prompt.md).

## Run on your computer

```bash
cd frontend
npm install        # first time only
npm run dev        # opens on http://localhost:5173
```

`frontend/.env.local` (not committed) holds:

```
VITE_API_URL=https://script.google.com/macros/s/.../exec
VITE_GOOGLE_CLIENT_ID=....apps.googleusercontent.com
```

Both are public identifiers, not secrets. Security comes from Google Sign-In, which the backend checks,
plus the `ALLOWED_EMAILS` Script Property. Google Cloud → Google Auth Platform → Clients → your Web client →
**Authorized JavaScript origins** must list `http://localhost:5173`, `http://localhost` and the Netlify URL.

## Check before pushing

```bash
npm run build      # type-checks and builds into dist/
```

## Deploy (Netlify)

`netlify.toml` in the repository root tells Netlify to build this folder (`base = "frontend"`).
Every push to `main` that changes `frontend/` deploys, and each deploy uses 15 of the 300 free monthly credits.
Pushes that change only `apps-script/` are skipped. So test locally first, then push once.

## Layout

| Path | What it is |
|---|---|
| `src/lib/api.ts` | API client: POSTs `{ action, idToken, params }` as `text/plain` (no CORS preflight) |
| `src/lib/auth.tsx` | Google Sign-In (GIS) and session handling |
| `src/lib/queries.ts` | Shared queries (settings, run now) |
| `src/lib/format.ts` | Dates in Asia/Kolkata, CSV download, safe links |
| `src/components/` | Layout (sidebar, top bar, attribution footer) and UI parts |
| `src/pages/` | Overview, Leads, Review, Configs, Executions, Settings, Login |
| `public/_redirects` | Sends every path to `index.html` so page refreshes work |
