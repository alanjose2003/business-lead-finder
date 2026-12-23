# WhatsApp inbox (Meta WhatsApp Business Cloud API)

The dashboard has a **WhatsApp** page and a green chat button (bottom right).
People who message your WhatsApp Business number appear there; you reply from
the dashboard. Everything goes through Meta's official Cloud API.

## How it works

WhatsApp now lives in **Apps Script** (`apps-script/WhatsApp.js`): the keys are Script Properties and the chats are
three tabs in the spreadsheet (`WA Conversations`, `WA Messages`, `WA Consent`, created on first use).

```
Customer's WhatsApp ──► Meta ──► POST /api/whatsapp/webhook (small Netlify relay) ──► Apps Script ──► sheet tabs
Dashboard (signed in) ──► /api/gas (waSend …) ──► Apps Script ──► Meta Graph API ──► Customer's WhatsApp
Dashboard ◄── waConversations, waMessages (checked every 8–20 s while open)
```

Why a relay: Apps Script cannot read Meta's `X-Hub-Signature-256` header, and it answers POST requests with a
redirect that Meta does not follow. `frontend/netlify/functions/whatsapp-webhook.mts` holds no keys and stores nothing;
it passes the raw body and the signature on, and Apps Script accepts a message only when the signature (HMAC-SHA256 with
the app secret) matches.

| Action (Apps Script) | Who | What |
|---|---|---|
| `waWebhookVerify` | Meta (via relay) | Subscription check (verify token) |
| `waWebhook` | Meta (via relay) | Incoming messages + sent / delivered / read / failed. Signature required |
| `waStatus` | Dashboard | Which keys are missing (names only) |
| `waConversations`, `waMessages` | Dashboard | Chats, one chat (marks it read: blue ticks) |
| `waTemplates` | Dashboard | Approved message templates |
| `waSend` | Dashboard | Reply (`text`) or template |
| `waConsentGet`, `waConsentSet` | Dashboard | Opt-in / opt-out records |
| `waImport` | Dashboard | One-time import of old chats |

Dashboard actions need the same Google sign-in as the rest of the dashboard and an email in `ALLOWED_EMAILS`.
The keys never reach the browser and are not logged.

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

### 2. Script Properties (Apps Script)

Apps Script → **Project Settings → Script Properties → Add script property**:

| Name | Value |
|---|---|
| `WHATSAPP_ACCESS_TOKEN` | the permanent System User token |
| `WHATSAPP_PHONE_NUMBER_ID` | Phone number ID |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | WhatsApp Business Account ID |
| `WHATSAPP_VERIFY_TOKEN` | your made-up verify token |
| `WHATSAPP_APP_SECRET` | App secret |
| `WHATSAPP_API_VERSION` | optional, default `v27.0` |

Then run `checkWhatsAppSetup` in the editor (it lists any missing name) and deploy a new version.
After the move, the same names can be deleted from Netlify's environment variables.

**Old chats:** if chats were saved before the move, open the WhatsApp page and click **Import old chats** once
(then delete `whatsapp-migrate.mts`).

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

Chats and sending are Apps Script calls, so they work on `npm run dev` too. Only Meta's incoming webhook needs the
deployed site (Meta cannot reach your computer).

## Inbox, lead links, templates and status (added later)

- **WhatsApp Chat** (Business Information popup, and the green button by a lead's name) opens `/whatsapp?lead=<id>`: the lead's
  conversation inside the Inbox, or the start-a-chat view when there is none. The popup also shows **WhatsApp Activity**.
- **Linking:** a new incoming chat is linked to a lead only when exactly one lead has that number. Otherwise use **Link to lead**
  in the chat (search by name or phone; Change / Unlink there too). Chat history is never changed by linking.
- **WhatsApp Templates** page: local drafts (free text with `{{business_name}}`, `{{category}}`, `{{location}}`, `{{contact_person}}`,
  `{{phone_number}}`, `{{your_name}}`) plus the Meta templates with their approval status. Drafts are not Meta templates.
- **Scheduler page → WhatsApp API Configuration:** connection, phone number, webhook status and a Test connection button. Keys are never shown.
- Optional Script Properties: `WHATSAPP_GRAPH_API_VERSION` (or the older `WHATSAPP_API_VERSION`), `WHATSAPP_ADMINS`
  (comma-separated emails allowed to test the connection; empty = every allowed user).
- Sheet tabs (created on first use): `WA Conversations`, `WA Messages`, `WA Contacts`, `WA Templates`, `WA Consent`.
  The JSON column is the source of truth; the readable columns next to it are kept in step.
- Not built: sending attachments (incoming media shows as a labelled message).
