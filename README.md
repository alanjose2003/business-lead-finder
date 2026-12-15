# Business Lead Finder

Finds small businesses that have no independent website, verifies their website status,
and stores qualified leads in Google Sheets. It runs on a schedule in Google Apps Script, so
no computer needs to stay on.

## Structure

| Folder | Contents |
|---|---|
| `apps-script/` | Backend (Google Apps Script), synced with [clasp](https://github.com/google/clasp) |
| `frontend/` | Dashboard (React + Vite + Tailwind, hosted on Netlify via `netlify.toml`); see `frontend/README.md` |
| `documentation/` | Setup and deployment notes |

## Data sources and attribution

Business data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
available under the Open Database Licence. Places search powered by [Geoapify](https://www.geoapify.com/).

## Secrets

No secrets are stored in this repository. API keys live in Apps Script
**Project Settings → Script Properties**. Keep this repository **private**: the leads are business data.

## Updating the backend

```bash
cd business-lead-finder
clasp push        # upload apps-script/ to Google
git add -A && git commit -m "describe the change" && git push
```

`clasp push` replaces code only. Triggers, Script Properties and spreadsheet data are not touched.
