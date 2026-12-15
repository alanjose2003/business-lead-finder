# WhatsApp inbox (Meta WhatsApp Business Cloud API)

The dashboard has a **WhatsApp** page and a green chat button (bottom right).
People who message your WhatsApp Business number appear there; you reply from
the dashboard. Everything goes through Meta's official Cloud API.

## How it works

```
Customer's WhatsApp ──► Meta ──► POST /api/whatsapp/webhook ──► Netlify Blobs (store "whatsapp")
Dashboard (signed in) ──► /api/whatsapp/send ──► Meta Graph API ──► Customer's WhatsApp
Dashboard ◄── /api/whatsapp/conversations, /messages (checked every 5–15 s while open)
```

| Endpoint | Who | What |
|---|---|---|
| `GET /api/whatsapp/webhook` | Meta | Subscription check (`hub.verify_token`) |
| `POST /api/whatsapp/webhook` | Meta | Incoming messages + sent / delivered / read / failed. Signature (`X-Hub-Signature-256`, App Secret) required |
| `GET /api/whatsapp/status` | Dashboard | Which settings are missing (names only) |
| `GET /api/whatsapp/conversations` | Dashboard | All chats, newest first |
| `GET /api/whatsapp/messages?conversation=…&markRead=1` | Dashboard | One chat; marks it read (customer sees blue ticks) |
| `GET /api/whatsapp/templates` | Dashboard | Approved message templates |
| `POST /api/whatsapp/send` | Dashboard | Reply (`text`) or template (`template` + `consent`) |

Code: `frontend/netlify/functions/whatsapp-*.mts`, shared code in
`frontend/netlify/lib/whatsapp.mts`, interface in `frontend/src/components/whatsapp/`.

Dashboard endpoints need the same Google sign-in as the rest of the dashboard
and an email in `ALLOWED_EMAILS`. Secrets stay in Netlify; the browser never sees them.

## WhatsApp rules the code enforces

- **24-hour window:** free-form replies only within 24 hours of the customer's
  last message. After that, only an **approved template**.
- **Opt-in:** a template to a new number (or the first template in a chat) needs
  the user to tick "This person agreed to receive WhatsApp messages from my
  business". Do **not** message cold leads: WhatsApp's Business Messaging
  Policy requires opt-in. For leads, the Leads page has a **WhatsApp** link
  that opens a chat in your **own** WhatsApp app instead.
- At most 20 sends per user per minute.

Stored per message: WhatsApp message id (no duplicates), direction, type, text,
time, delivery status, error reason, and which dashboard user sent it. Per chat:
phone number (wa_id) or WhatsApp user id, profile name, last message, unread
count, 24-hour window. Photos, voice notes and files are **not** downloaded;
the chat shows "[image]" etc. (open WhatsApp Manager to view them).

People who use a WhatsApp **username** may arrive without a phone number. Their
messages are shown, but replying to them is not supported yet.

## Costs

- Meta charges per **delivered** message (Meta's WhatsApp pricing page, checked 15 Dec 2026):
  - **Replies** within the 24-hour window ("service" messages): the first
    **1,000 per month per business number are free**; from the 1,001st, Meta
    charges per message (since 1 Oct 2026). Without a payment method, Meta stops
    delivering replies once the free 1,000 are used.
  - **Templates** (marketing, utility, authentication): charged per message,
    by category and country. Marketing costs the most.
  - Exact India prices: Meta's rate card (INR) linked from the pricing page.
    Prices exclude 18% GST.
  - Add a payment method in WhatsApp Manager before going past the free tier
    or sending templates.
- Netlify: functions use credits (compute 10 credits/GB-hour, 2 credits per
  10,000 requests). An open chat window checks for new messages every 5 s:
  roughly 0.5 credits per hour. Nothing is checked while the tab is hidden.

## Setup

### 1. Meta app and number (developers.facebook.com)

1. **My Apps → Create app** → use case **"Connect with customers through
   WhatsApp"** → connect (or create) your Meta Business portfolio.
2. **WhatsApp → API Setup**. Note the **Phone number ID** and the **WhatsApp
   Business Account ID**. Meta gives a free test number; to use your own,
   click **Add phone number** (a number not active in the WhatsApp app), set the
   display name and verify it by SMS. Use that number's Phone number ID.
3. **Permanent access token:** business.facebook.com → **Settings → Users →
   System users → Add** (Admin) → **Assign assets**: your app and your WhatsApp
   account (full control) → **Generate token** → choose the app, expiry
   **Never**, permissions `whatsapp_business_messaging` and
   `whatsapp_business_management` → copy the token.
   (The temporary token on the API Setup page expires after 24 hours: fine for a first test only.)
4. **App secret:** App dashboard → **App settings → Basic → App secret → Show**.
5. **Verify token:** make up a long random text, e.g. from a password manager.
   You will paste it in Netlify and in Meta.

### 2. Netlify environment variables

Netlify → your site → **Site configuration → Environment variables → Add a
variable**. Tick **"Contains secret values"** for the token and app secret.

| Name | Value |
|---|---|
| `WHATSAPP_ACCESS_TOKEN` | the permanent System User token |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WhatsApp Business Account ID |
| `WHATSAPP_VERIFY_TOKEN` | your made-up verify token |
| `WHATSAPP_APP_SECRET` | App secret |
| `WHATSAPP_API_VERSION` | optional, default `v27.0` |
| `GOOGLE_CLIENT_ID` | same as `VITE_GOOGLE_CLIENT_ID` |
| `ALLOWED_EMAILS` | same as the Apps Script property, comma-separated |

Then **Deploys → Trigger deploy → Deploy site** (variables apply on the next deploy).

### 3. Webhook (after the deploy)

Meta App dashboard → **WhatsApp → Configuration → Webhook → Edit**:
- Callback URL: `https://YOUR-SITE.netlify.app/api/whatsapp/webhook`
- Verify token: the same made-up text
- **Verify and save**, then under **Webhook fields** subscribe to **messages**.

If real messages do not arrive, publish the app (App dashboard → **Publish** /
Live mode; Meta asks for a privacy policy URL).

### 4. Templates (only for messaging outside the 24-hour window)

WhatsApp Manager → **Message templates → Create template** (category Utility
for service messages), with `{{1}}`-style values. Wait for **Approved**; it then
appears in the dashboard's template list.

### 5. Test

1. From your personal phone, send a WhatsApp message to the business number.
2. Within a few seconds it appears in the dashboard (green button or WhatsApp page).
3. Reply from the dashboard; your phone receives it. Ticks: clock (sending),
   ✓ sent, ✓✓ delivered, blue ✓✓ read.

## Local testing

`npm run dev` runs only the interface; the WhatsApp functions are not available
there (the green button is hidden). To run functions and storage locally:

```
cd frontend
npx -p netlify-cli netlify login
npx -p netlify-cli netlify link   # pick your site
npx -p netlify-cli netlify dev    # opens http://localhost:8888
```

Add `http://localhost:8888` to Google Cloud → Clients → Authorized JavaScript origins
so sign-in works there. Netlify Dev uses a local, empty storage and your site's environment variables.
Meta cannot reach your computer, so incoming messages only arrive on the deployed site.
