# Desktop app (Electron) and the built-in browser

The website (Netlify) and the desktop app share one dashboard. The desktop app adds the **Browser** page: tabs that show real
websites (Google, WhatsApp Web...). Websites cannot do this themselves, so on the website that page explains it and links the download.

## Run it (development)
- From `frontend`: `npm run desktop` (starts the 5173 dev server if it is not running, then opens the app). First time: `npm run desktop:install`.
- Or double-click `Start Desktop App.bat`.

## Build the Windows installer
```
cd desktop
npm run dist
```
Output: `desktop/release/Business Lead Finder Setup 1.0.0.exe`. The installer is not code-signed, so Windows SmartScreen warns.

Optional "always latest" mode: `$env:BLF_LIVE_URL="https://your-site.netlify.app/"; npm run dist`. The app then opens the hosted site when
online (every website deploy updates it) and uses the copy bundled in the installer when offline.

## Hosting
1. Deploy the website to Netlify as usual (nothing in `desktop/` is part of that build).
2. Upload the installer as a GitHub Release (it is about 100 MB).
3. In Netlify > Site settings > Environment variables add `VITE_DESKTOP_DOWNLOAD_URL` = the release download link, then redeploy.
   The Browser page then shows a **Download the desktop app** button.

## Google sign-in in the desktop app
Google refuses sign-in inside embedded windows, so the app signs in through your normal browser and receives the result at
`http://localhost:53682/callback`. Add that exact address under **Authorized redirect URIs** of the OAuth client in Google Cloud Console (once).
The installed app serves the dashboard on `http://localhost:5173`, which is already an authorized origin.

## WhatsApp Web
Opens in its own tab with its own saved session, so the QR code is scanned once and survives restarts. Only one WhatsApp tab exists.
