/**
 * WhatsApp.js
 * ---------------------------------------------------------------
 * WhatsApp Business (Meta Cloud API) for the dashboard. Everything lives in Apps Script:
 *
 * Keys (Project Settings > Script Properties, never sent to the browser or logged):
 *   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_BUSINESS_ACCOUNT_ID,
 *   WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_API_VERSION (optional, default v27.0)
 *
 * Storage (three tabs in the spreadsheet, created on first use):
 *   WA Conversations   one row per chat:      key | json
 *   WA Messages        one row per message:   conversation key | message id | time | json
 *   WA Consent         one row per number:    wa id | json (opt-in / opt-out history)
 * Messages are unique by WhatsApp message id, so Meta's webhook retries add nothing twice.
 *
 * Dashboard actions (Google sign-in, same as every other action): waStatus, waConversations,
 * waMessages, waSend, waTemplates, waConsentGet, waConsentSet, waImport.
 *
 * Meta's webhook cannot call Apps Script directly (Apps Script cannot read Meta's signature header and
 * answers POST with a redirect), so a small Netlify relay passes the raw body and the signature on. Two
 * public actions receive it: waWebhookVerify (Meta's subscription check) and waWebhook. waWebhook trusts
 * nothing but the signature: the HMAC-SHA256 of the raw body made with WHATSAPP_APP_SECRET must match.
 */

const WA_WINDOW_MS = 24 * 60 * 60 * 1000;
const WA_SHEETS = Object.freeze({
  CONVERSATIONS: 'WA Conversations',
  MESSAGES: 'WA Messages',
  CONSENT: 'WA Consent',
  CONTACTS: 'WA Contacts',
  TEMPLATES: 'WA Templates',
});
// Column headers. The JSON column is the source of truth; the other columns are a readable copy kept in step with it.
const WA_HEADERS = Object.freeze({
  'WA Conversations': ['conversation', 'json', 'conversation_id', 'lead_id', 'contact_id', 'phone_number', 'last_message', 'last_message_date', 'unread_count', 'conversation_status'],
  'WA Messages': ['conversation', 'message_id', 'timestamp', 'json', 'lead_id', 'direction', 'message_type', 'message_content', 'delivery_status', 'internal_id'],
  'WA Consent': ['wa_id', 'json'],
  'WA Contacts': ['contact_id', 'contact_name', 'phone_number', 'lead_id', 'created_date'],
  'WA Templates': ['template_id', 'template_name', 'category', 'message_content', 'description', 'template_source', 'created_date', 'updated_date'],
});
const WA_TEMPLATE_CATEGORIES = ['Business Introduction', 'Website Development', 'Follow-up', 'Promotion', 'Custom'];
const WA_CONSENT_METHODS = [
  'Customer messaged us on WhatsApp and asked to be contacted',
  'Website or online form with WhatsApp opt-in',
  'In person or phone call (customer agreed verbally)',
  'Written or signed form',
  'Other',
];
const WA_OPT_OUT_WORDS = ['stop', 'unsubscribe', 'stop all', 'opt out', 'optout', 'cancel'];
const WA_OPT_IN_WORDS = ['start', 'subscribe', 'opt in', 'optin', 'unstop'];
const WA_STATUS_RANK = { pending: 0, sent: 1, delivered: 2, read: 3, played: 3, failed: 4 };
const WA_MAX_BODY = 1024 * 1024;
const WA_CACHE_SECONDS = 300;

/** Run from the editor: logs which WhatsApp keys are still missing (names only, never values). */
function checkWhatsAppSetup() {
  const missing = WhatsApp.missingConfig();
  Logger.log(missing.length ? 'Missing Script Properties: ' + missing.join(', ') : 'All WhatsApp keys are set.');
}

/**
 * Run from the editor: sends the lead template below to Meta for approval (Meta usually answers within minutes
 * to a day; check WhatsApp Manager > Message templates). Edit the text first if you want different wording.
 * {{1}} is filled with the lead's business name when you start a chat from a lead, {{2}} is yours to type.
 * The access token needs the whatsapp_business_management permission. Running it twice for a name that exists
 * is refused by Meta.
 */
function createLeadWhatsAppTemplate() {
  WhatsApp.requireConfig_();
  const def = {
    name: 'lead_introduction',
    language: 'en',
    category: 'MARKETING',
    text: 'Hello {{1}}, this is {{2}}. We help local businesses get a website and reach more customers. Would you like to hear how we can help? Reply STOP at any time to opt out.',
    examples: ['Kochi Tailors', 'Creztio'],
  };
  try {
    const out = WhatsApp.createTemplate_(def);
    Logger.log('Submitted "' + def.name + '" (' + out.status + '). Approval shows in WhatsApp Manager > Message templates.');
  } catch (err) {
    Logger.log('Template not created: ' + err.message);
  }
}

const WhatsApp = {
  headersChecked_: {},

  /* ------------------------- config ------------------------- */

  prop_(name) { return Util.str(PropertiesService.getScriptProperties().getProperty(name)).trim(); },

  missingConfig() {
    return ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_BUSINESS_ACCOUNT_ID', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET']
      .filter(function (n) { return !WhatsApp.prop_(n); });
  },

  requireConfig_() {
    const missing = WhatsApp.missingConfig();
    if (missing.length) throw apiError_('NOT_CONFIGURED', 'WhatsApp is not set up yet. Missing: ' + missing.join(', '));
  },

  /* ------------------------- small helpers ------------------------- */

  phoneDigits_(value) {
    const digits = Util.str(value).replace(/\D/g, '').replace(/^00/, '');
    return digits.length >= 8 && digits.length <= 15 ? digits : '';
  },

  consentKeyword_(text) {
    const t = Util.str(text).trim().toLowerCase().replace(/[.!]+$/, '');
    if (WA_OPT_OUT_WORDS.indexOf(t) !== -1) return 'opted_out';
    if (WA_OPT_IN_WORDS.indexOf(t) !== -1) return 'opted_in';
    return null;
  },

  safeEqual_(a, b) {
    a = Util.str(a); b = Util.str(b);
    let diff = a.length === b.length ? 0 : 1;
    for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ b.charCodeAt(i);
    return diff === 0;
  },

  /** At most `perMinute` calls a minute for one key (per user, per kind of action). */
  rateLimit_(key, perMinute) {
    const cache = CacheService.getScriptCache();
    const k = 'wa_rl_' + Auth.sha256_(key).slice(0, 24) + '_' + Math.floor(Date.now() / 60000);
    const n = Number(cache.get(k) || 0) + 1;
    cache.put(k, String(n), 90);
    return n <= perMinute;
  },

  /** Runs fn while holding the lock, so a webhook and a reply arriving together never overwrite each other. */
  locked_(fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw apiError_('BUSY', 'WhatsApp storage is busy. Please try again in a moment.');
    try { return fn(); } finally { lock.releaseLock(); }
  },

  /* ------------------------- storage ------------------------- */

  sheet_(name) {
    const ss = SheetsManager.getSpreadsheet();
    let sheet = ss.getSheetByName(name);
    const headers = WA_HEADERS[name];
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    } else if (!WhatsApp.headersChecked_[name]) {
      // A tab made by an earlier version: add the readable columns after the existing ones
      if (sheet.getLastColumn() < headers.length) sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    }
    WhatsApp.headersChecked_[name] = true;
    return sheet;
  },

  /** All rows of a tab below the header, as arrays (keeps text as text). */
  rows_(name) {
    const sheet = WhatsApp.sheet_(name);
    const last = sheet.getLastRow();
    if (last < 2) return [];
    return sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues();
  },

  cacheGet_(key) {
    try { const v = CacheService.getScriptCache().get(key); return v ? JSON.parse(v) : null; } catch (err) { return null; }
  },
  cachePut_(key, value) {
    try { const s = JSON.stringify(value); if (s.length < 90000) CacheService.getScriptCache().put(key, s, WA_CACHE_SECONDS); } catch (err) { /* too big or busy: just not cached */ }
  },
  cacheDrop_(keys) {
    try { CacheService.getScriptCache().removeAll(keys); } catch (err) { /* ignore */ }
  },
  threadCacheKey_(key) { return 'wat_' + Auth.sha256_(key).slice(0, 32); },

  getConversations_() {
    const cached = WhatsApp.cacheGet_('wa_convs');
    if (cached) return cached;
    const all = {};
    WhatsApp.rows_(WA_SHEETS.CONVERSATIONS).forEach(function (r) {
      try { all[String(r[0])] = JSON.parse(String(r[1])); } catch (err) { /* skip a damaged row */ }
    });
    WhatsApp.cachePut_('wa_convs', all);
    return all;
  },

  /** Creates or changes one conversation. `change(c)` edits it in place. Call inside locked_. */
  upsertConversation_(key, change, base) {
    const sheet = WhatsApp.sheet_(WA_SHEETS.CONVERSATIONS);
    const keys = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    const at = keys.indexOf(key);
    let c;
    if (at !== -1) {
      try { c = JSON.parse(String(sheet.getRange(at + 2, 2).getValue())); } catch (err) { c = null; }
    }
    if (!c) c = Object.assign({ key: key, waId: '', userId: '', name: '', lastText: '', lastDirection: 'in', lastMessageAt: 0, lastInboundAt: 0, unread: 0 }, base || {});
    change(c);
    const json = JSON.stringify(c);
    const last = c.lastMessageAt ? Utilities.formatDate(new Date(c.lastMessageAt), CONFIG.TIMEZONE, CONFIG.DATE_FORMAT) : '';
    const view = [key, c.leadId || '', c.waId ? 'WAC-' + c.waId : '', c.waId || '', c.lastText || '', last, c.unread || 0,
      Date.now() - (c.lastInboundAt || 0) < WA_WINDOW_MS ? 'Open' : 'Closed'];
    if (at !== -1) {
      sheet.getRange(at + 2, 2, 1, 1).setValue(json);
      sheet.getRange(at + 2, 3, 1, view.length).setValues([view]);
    } else {
      sheet.appendRow([key, json].concat(view));
    }
    WhatsApp.cacheDrop_(['wa_convs']);
    return c;
  },

  getThread_(key) {
    const ck = WhatsApp.threadCacheKey_(key);
    const cached = WhatsApp.cacheGet_(ck);
    if (cached) return cached;
    const messages = [];
    WhatsApp.rows_(WA_SHEETS.MESSAGES).forEach(function (r) {
      if (String(r[0]) !== key) return;
      try { const m = JSON.parse(String(r[3])); if (!m.pending) messages.push(m); } catch (err) { /* skip a damaged row */ }
    });
    messages.sort(function (a, b) { return a.timestamp - b.timestamp; });
    WhatsApp.cachePut_(ck, messages);
    return messages;
  },

  /** Row number (1-based) of a stored message id in the Messages tab, or -1. */
  messageRow_(sheet, id) {
    const last = sheet.getLastRow();
    if (last < 2) return -1;
    const ids = sheet.getRange(2, 2, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
    return -1;
  },

  /** Adds messages not stored yet (by id). Returns the ones that were new. Call inside locked_. */
  messageRowValues_(key, m, leadId) {
    return [key, m.id, m.timestamp, JSON.stringify(m), leadId || '', m.direction, m.type, String(m.text || '').slice(0, 500), m.status || '', 'WAM-' + String(m.id).slice(-12)];
  },

  addMessages_(key, incoming) {
    const sheet = WhatsApp.sheet_(WA_SHEETS.MESSAGES);
    const leadId = (WhatsApp.getConversations_()[key] || {}).leadId || '';
    const added = [];
    incoming.forEach(function (m) {
      if (!m.id) return;
      const row = WhatsApp.messageRow_(sheet, m.id);
      if (row !== -1) {
        let stored = null;
        try { stored = JSON.parse(String(sheet.getRange(row, 4).getValue())); } catch (err) { stored = null; }
        if (!stored || !stored.pending) return; // already have it
        // A delivery status arrived before the message was stored: apply it now
        if (m.direction === 'out') { m.status = stored.status; if (stored.error) m.error = stored.error; }
        sheet.getRange(row, 1, 1, 10).setValues([WhatsApp.messageRowValues_(key, m, leadId)]);
      } else {
        sheet.appendRow(WhatsApp.messageRowValues_(key, m, leadId));
      }
      added.push(m);
    });
    if (added.length) WhatsApp.cacheDrop_([WhatsApp.threadCacheKey_(key)]);
    return added;
  },

  /** Applies a delivery status; never moves a message back (statuses can arrive out of order). */
  applyStatus_(key, id, status, ts, error) {
    const sheet = WhatsApp.sheet_(WA_SHEETS.MESSAGES);
    const row = WhatsApp.messageRow_(sheet, id);
    if (row === -1) {
      sheet.appendRow([key, id, ts, JSON.stringify({ pending: true, status: status, error: error || '', timestamp: ts })]);
      return;
    }
    let m;
    try { m = JSON.parse(String(sheet.getRange(row, 4).getValue())); } catch (err) { return; }
    if (WA_STATUS_RANK[status] <= WA_STATUS_RANK[m.status || 'pending']) return;
    m.status = status;
    if (error) m.error = error;
    sheet.getRange(row, 4).setValue(JSON.stringify(m));
    sheet.getRange(row, 9).setValue(status);
    WhatsApp.cacheDrop_([WhatsApp.threadCacheKey_(key)]);
  },

  getConsents_() {
    const all = {};
    WhatsApp.rows_(WA_SHEETS.CONSENT).forEach(function (r) {
      try { all[String(r[0])] = JSON.parse(String(r[1])); } catch (err) { /* skip */ }
    });
    return all;
  },

  /** Records an opt-in or opt-out for a number (keeps the last 50 events). Call inside locked_. */
  recordConsent_(waId, event) {
    const sheet = WhatsApp.sheet_(WA_SHEETS.CONSENT);
    const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    const at = ids.indexOf(waId);
    let previous = null;
    if (at !== -1) { try { previous = JSON.parse(String(sheet.getRange(at + 2, 2).getValue())); } catch (err) { previous = null; } }
    const history = ((previous && previous.history) || []).concat([event]).slice(-50);
    const saved = Object.assign({ waId: waId }, event, { history: history });
    if (at !== -1) sheet.getRange(at + 2, 2).setValue(JSON.stringify(saved));
    else sheet.appendRow([waId, JSON.stringify(saved)]);
    return saved;
  },

  /* ------------------------- Meta Cloud API ------------------------- */

  graph_(method, path, body) {
    const version = WhatsApp.prop_('WHATSAPP_GRAPH_API_VERSION') || WhatsApp.prop_('WHATSAPP_API_VERSION') || 'v27.0';
    const res = UrlFetchApp.fetch('https://graph.facebook.com/' + encodeURIComponent(version) + '/' + path, {
      method: method,
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + WhatsApp.prop_('WHATSAPP_ACCESS_TOKEN') },
      payload: body === undefined ? undefined : JSON.stringify(body),
      muteHttpExceptions: true,
    });
    let data = {};
    try { data = JSON.parse(res.getContentText()); } catch (err) { data = {}; }
    if (res.getResponseCode() >= 300 || data.error) {
      const e = data.error || {};
      const code = Number(e.code) || res.getResponseCode();
      const text = 'WhatsApp: ' + Http.redact(String((e.error_data && e.error_data.details) || e.message || 'API error ' + res.getResponseCode())) + ' (' + code + ')';
      const out = apiError_(code === 131047 ? 'WINDOW_CLOSED' : (code === 130429 || code === 131056) ? 'RATE_LIMITED' : 'WHATSAPP_ERROR', text);
      out.metaCode = code;
      throw out;
    }
    return data;
  },

  sendMessage_(to, payload) {
    const body = { messaging_product: 'whatsapp', recipient_type: 'individual', to: to };
    if (payload.type === 'text') {
      body.type = 'text';
      body.text = { preview_url: false, body: payload.text };
    } else {
      body.type = 'template';
      body.template = { name: payload.name, language: { code: payload.language } };
      if (payload.params.length) body.template.components = [{ type: 'body', parameters: payload.params.map(function (t) { return { type: 'text', text: t }; }) }];
    }
    const data = WhatsApp.graph_('POST', encodeURIComponent(WhatsApp.prop_('WHATSAPP_PHONE_NUMBER_ID')) + '/messages', body);
    return { id: Util.str(data.messages && data.messages[0] && data.messages[0].id), waId: Util.str(data.contacts && data.contacts[0] && data.contacts[0].wa_id) };
  },

  markAsRead_(messageId) {
    WhatsApp.graph_('POST', encodeURIComponent(WhatsApp.prop_('WHATSAPP_PHONE_NUMBER_ID')) + '/messages',
      { messaging_product: 'whatsapp', status: 'read', message_id: messageId });
  },

  approvedTemplates_() {
    const cached = WhatsApp.cacheGet_('wa_tpl');
    if (cached) return cached;
    const data = WhatsApp.graph_('GET', encodeURIComponent(WhatsApp.prop_('WHATSAPP_BUSINESS_ACCOUNT_ID')) +
      '/message_templates?fields=name,status,language,category,components&limit=100');
    const list = (data.data || []).filter(function (t) { return t.status === 'APPROVED'; }).map(function (t) {
      const bodyPart = (t.components || []).filter(function (c) { return c.type === 'BODY'; })[0];
      const body = Util.str(bodyPart && bodyPart.text);
      const found = {};
      (body.match(/\{\{\s*\d+\s*\}\}/g) || []).forEach(function (m) { found[m.replace(/\s/g, '')] = true; });
      return { name: Util.str(t.name), language: Util.str(t.language), category: Util.str(t.category), body: body, params: Object.keys(found).length };
    });
    WhatsApp.cachePut_('wa_tpl', list);
    return list;
  },

  /** Submits a text template (body only) to Meta for approval. */
  createTemplate_(def) {
    const data = WhatsApp.graph_('POST', encodeURIComponent(WhatsApp.prop_('WHATSAPP_BUSINESS_ACCOUNT_ID')) + '/message_templates', {
      name: def.name, language: def.language, category: def.category,
      components: [def.examples.length ? { type: 'BODY', text: def.text, example: { body_text: [def.examples] } } : { type: 'BODY', text: def.text }],
    });
    WhatsApp.cacheDrop_(['wa_tpl']);
    return { id: Util.str(data.id), status: Util.str(data.status) || 'PENDING' };
  },

  /**
   * waCreateTemplate: { name, language, category, text, examples[] }. Submits a text template to Meta for approval
   * (Meta's rules checked first so a mistake is explained here, not as a vague rejection later).
   */
  createFromRequest(p, email) {
    WhatsApp.requireConfig_();
    if (!WhatsApp.rateLimit_('tpl:' + email, 10)) throw apiError_('RATE_LIMITED', 'Too many template requests. Wait a minute.');
    const name = Util.str(p.name).toLowerCase();
    if (!/^[a-z0-9_]{1,100}$/.test(name)) throw apiError_('INVALID_INPUT', 'Name: lowercase letters, numbers and underscores only, e.g. lead_introduction.');
    const language = Util.str(p.language) || 'en';
    if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) throw apiError_('INVALID_INPUT', 'Choose a language.');
    const category = Util.str(p.category).toUpperCase();
    if (['MARKETING', 'UTILITY'].indexOf(category) === -1) throw apiError_('INVALID_INPUT', 'Category must be Marketing or Utility.');
    const text = Util.str(p.text).replace(/\r\n?/g, '\n').replace(/\{\{\s*(\d+)\s*\}\}/g, '{{$1}}').trim();
    if (!text) throw apiError_('INVALID_INPUT', 'Write the message.');
    if (text.length > 1024) throw apiError_('INVALID_INPUT', 'The message can be at most 1,024 characters.');
    const found = (text.match(/\{\{\d+\}\}/g) || []).map(function (m) { return Number(m.slice(2, -2)); });
    const distinct = found.filter(function (n, i) { return found.indexOf(n) === i; }).sort(function (a, b) { return a - b; });
    if (distinct.some(function (n, i) { return n !== i + 1; })) throw apiError_('INVALID_INPUT', 'Number the values {{1}}, {{2}}, {{3}} in order, without gaps.');
    if (/^\{\{\d+\}\}/.test(text) || /\{\{\d+\}\}$/.test(text)) throw apiError_('INVALID_INPUT', 'Meta does not accept a message that starts or ends with a value. Add some words before and after it.');
    const examples = (Array.isArray(p.examples) ? p.examples : []).map(function (x) { return Util.str(x).slice(0, 200); });
    if (examples.length !== distinct.length || examples.some(function (x) { return !x; })) {
      throw apiError_('INVALID_INPUT', 'Give an example for each of the ' + distinct.length + ' value(s); Meta needs them to approve the template.');
    }
    const out = WhatsApp.createTemplate_({ name: name, language: language, category: category, text: text, examples: examples });
    return { name: name, language: language, status: out.status };
  },

  /** waTemplateStatuses: every template with its approval status (pending, rejected, approved). */
  templateStatuses() {
    WhatsApp.requireConfig_();
    const data = WhatsApp.graph_('GET', encodeURIComponent(WhatsApp.prop_('WHATSAPP_BUSINESS_ACCOUNT_ID')) +
      '/message_templates?fields=name,status,language,category,rejected_reason&limit=100');
    return (data.data || []).map(function (t) {
      return { name: Util.str(t.name), language: Util.str(t.language), category: Util.str(t.category), status: Util.str(t.status), reason: Util.str(t.rejected_reason) };
    });
  },

  /* ------------------------- leads: matching and linking ------------------------- */

  /** WhatsApp ids (digits with country code) of the numbers in a lead's phone cell. Indian 10-digit mobiles get 91. */
  waIdsOfPhone_(phone, country) {
    const india = !Util.str(country) || /india/i.test(Util.str(country));
    const out = [];
    Util.str(phone).split(/[,;|\/\n]+/).forEach(function (piece) {
      const raw = piece.trim();
      const d = raw.replace(/\D/g, '');
      let id = '';
      if (raw.charAt(0) === '+' && d.length >= 8 && d.length <= 15) id = d;
      else if (india && /^[6-9]\d{9}$/.test(d)) id = '91' + d;
      else if (india && /^91[6-9]\d{9}$/.test(d)) id = d;
      if (id && out.indexOf(id) === -1) out.push(id);
    });
    return out;
  },

  leadSummary_(r) {
    return { id: Util.str(r.business_id), name: Util.str(r.business_name), phone: Util.str(r.phone),
      category: Util.firstNonEmpty(r.subcategory, r.main_category, r.category), status: Util.str(r.lead_status),
      city: Util.str(r.city), country: Util.str(r.country) };
  },

  leadById_(id, ctx) {
    const key = Util.str(id);
    if (!key) return null;
    // ctx given (a dashboard request): only a lead this account owns can be found. No ctx = the webhook / import, which has no account.
    const r = Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS)).filter(function (x) { return Util.str(x.business_id) === key; })[0];
    return r ? WhatsApp.leadSummary_(r) : null;
  },

  /** Every lead that has this WhatsApp number (after normalising). */
  leadsForWaId_(waId, ctx) {
    return Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS))
      .filter(function (r) { return WhatsApp.waIdsOfPhone_(r.phone, r.country).indexOf(waId) !== -1; })
      .map(WhatsApp.leadSummary_);
  },

  /** Copies the lead's identity onto a conversation (the lead's own record is never changed). */
  applyLead_(c, lead) {
    c.leadId = lead.id; c.leadName = lead.name; c.leadCategory = lead.category; c.leadStatus = lead.status;
  },

  /** One row per WhatsApp number (contact_id is WAC-<number>, so a number never gets two rows). */
  upsertContact_(waId, name, leadId) {
    if (!waId) return;
    const sheet = WhatsApp.sheet_(WA_SHEETS.CONTACTS);
    const id = 'WAC-' + waId;
    const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    const at = ids.indexOf(id);
    if (at === -1) {
      sheet.appendRow([id, name || '', waId, leadId || '', Utilities.formatDate(new Date(), CONFIG.TIMEZONE, CONFIG.DATE_FORMAT)]);
      return;
    }
    const row = at + 2;
    if (name && !String(sheet.getRange(row, 2).getValue())) sheet.getRange(row, 2).setValue(name);
    sheet.getRange(row, 4).setValue(leadId || '');
  },

  /** waLeadSearch: { q } finds leads by name or phone for the Link to lead dialog (10 at most). */
  searchLeads(p, ctx) {
    const q = Util.str(p.q).toLowerCase();
    const digits = q.replace(/\D/g, '');
    if (q.length < 2) return [];
    return Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS)).filter(function (r) {
      return Util.str(r.business_name).toLowerCase().indexOf(q) !== -1 ||
        (digits.length >= 4 && Util.str(r.phone).replace(/\D/g, '').indexOf(digits) !== -1);
    }).slice(0, 10).map(WhatsApp.leadSummary_);
  },

  /** waLeadsForNumber: { waId } the leads that have this number (several = the user chooses). */
  leadsForNumber(p, ctx) {
    const waId = WhatsApp.phoneDigits_(p.waId);
    return waId ? WhatsApp.leadsForWaId_(waId, ctx) : [];
  },

  /** waLinkLead: { conversation, leadId } links a conversation to a lead; leadId '' removes the link. History is kept. */
  linkLead(p, ctx) {
    const key = Util.str(p.conversation);
    if (!WhatsApp.getConversations_()[key]) throw apiError_('NOT_FOUND', 'Conversation not found.');
    const leadId = Util.str(p.leadId);
    let lead = null;
    if (leadId) {
      lead = WhatsApp.leadById_(leadId, ctx);
      if (!lead) throw apiError_('NOT_FOUND', 'That lead was not found.');
    }
    const updated = WhatsApp.locked_(function () {
      return WhatsApp.upsertConversation_(key, function (c) {
        if (lead) WhatsApp.applyLead_(c, lead);
        else { delete c.leadId; delete c.leadName; delete c.leadCategory; delete c.leadStatus; }
        c.autoLinkTried = true; // after a manual change the number is not matched automatically again
      }, {});
    });
    if (updated.waId) WhatsApp.locked_(function () { WhatsApp.upsertContact_(updated.waId, updated.name, updated.leadId); });
    return WhatsApp.withWindow_(updated, Date.now());
  },

  /** waLeadActivity: { leadId } the lead's WhatsApp conversation as stored (nothing is written to the lead). */
  leadActivity(p, ctx) {
    const leadId = Util.str(p.leadId);
    if (!leadId) throw apiError_('INVALID_INPUT', 'leadId is required.');
    if (ctx && !ctx.isAdmin && !WhatsApp.leadById_(leadId, ctx)) return { linked: false }; // not this account's lead
    const all = WhatsApp.getConversations_();
    const key = Object.keys(all).filter(function (k) { return all[k].leadId === leadId; })
      .sort(function (a, b) { return all[b].lastMessageAt - all[a].lastMessageAt; })[0];
    if (!key) return { linked: false };
    const c = all[key];
    const thread = WhatsApp.getThread_(key);
    const lastOf = function (dir) { return thread.slice().reverse().filter(function (m) { return m.direction === dir; })[0] || null; };
    const inn = lastOf('in'), out = lastOf('out');
    const brief = function (m) { return m ? { text: String(m.text || '').slice(0, 140), at: m.timestamp, status: m.status || '' } : null; };
    return { linked: true, key: key, status: Date.now() - c.lastInboundAt < WA_WINDOW_MS ? 'Open' : 'Closed', unread: c.unread || 0,
      lastContactedAt: out ? out.timestamp : 0, lastMessageAt: c.lastMessageAt, lastIncoming: brief(inn), lastOutgoing: brief(out), hasFailed: Boolean(c.hasFailed) };
  },

  /* ------------------------- settings: connection status ------------------------- */

  /** waConfigStatus: what is set up (names and times only, never a value). */
  configStatus() {
    const missing = WhatsApp.missingConfig();
    const raw = WhatsApp.prop_('WA_LAST_TEST');
    let last = null;
    try { last = raw ? JSON.parse(raw) : null; } catch (err) { last = null; }
    const num = function (n) { return Number(WhatsApp.prop_(n)) || 0; };
    const verifiedAt = num('WA_WEBHOOK_VERIFIED_AT'), receivedAt = num('WA_LAST_WEBHOOK_AT');
    return {
      configured: missing.length === 0, missing: missing,
      connection: missing.length ? 'not_configured' : !last ? 'untested' : last.ok ? 'connected' : 'failed',
      phone: last && last.phone || '', verifiedName: last && last.verifiedName || '',
      lastTestAt: last ? last.at : 0, lastError: last && !last.ok ? last.error : '',
      webhookVerifiedAt: verifiedAt, lastWebhookAt: receivedAt,
      webhook: receivedAt ? 'receiving' : verifiedAt ? 'verified' : 'not_verified',
    };
  },

  /** waTestConnection: asks Meta for the number's name with the stored token. Needs WHATSAPP_ADMINS to include you, when that property is set. */
  testConnection(p, email) {
    const admins = Util.str(WhatsApp.prop_('WHATSAPP_ADMINS')).toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (admins.length && admins.indexOf(Util.str(email).toLowerCase()) === -1) throw apiError_('FORBIDDEN', 'Only a WhatsApp administrator can test the connection.');
    if (!WhatsApp.rateLimit_('wa-test:' + email, 6)) throw apiError_('RATE_LIMITED', 'Wait a minute before testing again.');
    WhatsApp.requireConfig_();
    let result;
    try {
      const d = WhatsApp.graph_('GET', encodeURIComponent(WhatsApp.prop_('WHATSAPP_PHONE_NUMBER_ID')) + '?fields=display_phone_number,verified_name');
      result = { ok: true, at: Date.now(), phone: Util.str(d.display_phone_number), verifiedName: Util.str(d.verified_name) };
    } catch (err) {
      result = { ok: false, at: Date.now(), error: Http.redact(String(err.message)).slice(0, 200) };
    }
    PropertiesService.getScriptProperties().setProperty('WA_LAST_TEST', JSON.stringify(result));
    return WhatsApp.configStatus();
  },

  /* ------------------------- local template drafts ------------------------- */

  /** waLocalTemplates: drafts saved here. They are not Meta templates and need no approval (free text, inside the 24-hour window). */
  localTemplates() {
    return WhatsApp.rows_(WA_SHEETS.TEMPLATES).filter(function (r) { return r[0]; }).map(function (r) {
      return { id: String(r[0]), name: String(r[1]), category: String(r[2]), content: String(r[3]), description: String(r[4]), source: String(r[5]), created: String(r[6]), updated: String(r[7]) };
    });
  },

  /** waSaveLocalTemplate: { id?, name, category, content, description } creates or edits a draft. */
  saveLocalTemplate(p, email) {
    const name = Util.str(p.name).slice(0, 100);
    const content = Util.str(p.content).replace(/\r\n?/g, '\n').trim();
    if (!name) throw apiError_('INVALID_INPUT', 'Give the template a name.');
    if (!content) throw apiError_('INVALID_INPUT', 'Write the message.');
    if (content.length > 4096) throw apiError_('INVALID_INPUT', 'A message can be at most 4,096 characters.');
    const category = WA_TEMPLATE_CATEGORIES.indexOf(Util.str(p.category)) !== -1 ? Util.str(p.category) : 'Custom';
    const description = Util.str(p.description).slice(0, 300);
    const now = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, CONFIG.DATE_FORMAT);
    return WhatsApp.locked_(function () {
      const sheet = WhatsApp.sheet_(WA_SHEETS.TEMPLATES);
      const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      const id = Util.str(p.id);
      if (id) {
        const at = ids.indexOf(id);
        if (at === -1) throw apiError_('NOT_FOUND', 'Template not found.');
        sheet.getRange(at + 2, 2, 1, 4).setValues([[name, category, content, description]]);
        sheet.getRange(at + 2, 8).setValue(now);
        return { id: id, name: name, category: category, content: content, description: description, source: 'Local', updated: now };
      }
      const nid = Util.id('wat');
      sheet.appendRow([nid, name, category, content, description, 'Local', now, now]);
      return { id: nid, name: name, category: category, content: content, description: description, source: 'Local', created: now, updated: now };
    });
  },

  deleteLocalTemplate(p) {
    const id = Util.str(p.id);
    return WhatsApp.locked_(function () {
      const sheet = WhatsApp.sheet_(WA_SHEETS.TEMPLATES);
      const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      const at = ids.indexOf(id);
      if (at === -1) throw apiError_('NOT_FOUND', 'Template not found.');
      sheet.deleteRow(at + 2);
      return { deleted: true };
    });
  },

  render_(body, params) {
    return body.replace(/\{\{\s*(\d+)\s*\}\}/g, function (_, n) { return params[Number(n) - 1] !== undefined ? params[Number(n) - 1] : ''; });
  },

  /* ------------------------- dashboard actions ------------------------- */

  withWindow_(c, now) {
    return Object.assign({}, c, { windowOpen: now - c.lastInboundAt < WA_WINDOW_MS, windowEndsAt: c.lastInboundAt ? c.lastInboundAt + WA_WINDOW_MS : 0 });
  },

  /** waStatus: whether WhatsApp is set up (names of missing keys only, never values). */
  status() {
    const missing = WhatsApp.missingConfig();
    const imported = WhatsApp.prop_('WA_IMPORTED') === '1';
    return { configured: missing.length === 0, missing: missing, webhookPath: '/api/whatsapp/webhook',
      canImport: !imported && Object.keys(WhatsApp.getConversations_()).length === 0 };
  },

  conversations() {
    const now = Date.now();
    const all = WhatsApp.getConversations_();
    return Object.keys(all).map(function (k) { return all[k]; })
      .sort(function (a, b) { return b.lastMessageAt - a.lastMessageAt; })
      .map(function (c) { return WhatsApp.withWindow_(c, now); });
  },

  /** params: conversation, markRead, limit */
  messages(p) {
    const key = Util.str(p.conversation);
    const markRead = p.markRead === true || Util.str(p.markRead) === '1' || Util.str(p.markRead).toLowerCase() === 'true';
    const limit = Math.min(Math.max(Number(p.limit) || 200, 1), 2000);
    const conversation = WhatsApp.getConversations_()[key];
    if (!conversation) throw apiError_('NOT_FOUND', 'Conversation not found.');
    const thread = WhatsApp.getThread_(key);
    let current = conversation;
    if (markRead) {
      const lastIn = thread.slice().reverse().filter(function (m) { return m.direction === 'in'; })[0];
      const needsRead = lastIn && conversation.lastReadSent !== lastIn.id && WhatsApp.missingConfig().length === 0;
      if (conversation.unread > 0 || needsRead) {
        let readOk = false;
        if (needsRead) {
          try { WhatsApp.markAsRead_(lastIn.id); readOk = true; } catch (err) { console.warn('mark as read failed: ' + Http.redact(err.message)); }
        }
        current = WhatsApp.locked_(function () {
          return WhatsApp.upsertConversation_(key, function (c) { c.unread = 0; c.hasFailed = false; if (readOk) c.lastReadSent = lastIn.id; }, {});
        });
      }
    }
    return { conversation: WhatsApp.withWindow_(current, Date.now()), messages: thread.slice(-limit) };
  },

  templates() {
    WhatsApp.requireConfig_();
    return WhatsApp.approvedTemplates_();
  },

  consentGet(p) {
    const ids = Util.str(Array.isArray(p.waIds) ? p.waIds.join(',') : p.waIds).split(',').map(WhatsApp.phoneDigits_).filter(Boolean).slice(0, 200);
    const all = WhatsApp.getConsents_();
    const found = {};
    ids.forEach(function (id) { if (all[id]) found[id] = all[id]; });
    return { records: found, methods: WA_CONSENT_METHODS };
  },

  consentSet(p, email) {
    if (!WhatsApp.rateLimit_('consent:' + email, 30)) throw apiError_('RATE_LIMITED', 'Too many changes. Wait a minute.');
    const waId = WhatsApp.phoneDigits_(p.waId);
    if (!waId) throw apiError_('INVALID_INPUT', 'Enter the number with country code, e.g. 919847012345.');
    const status = p.status;
    if (status !== 'opted_in' && status !== 'opted_out') throw apiError_('INVALID_INPUT', 'status must be opted_in or opted_out.');
    const note = Util.str(p.note).trim().slice(0, 500);
    let method = Util.str(p.method).trim();
    if (status === 'opted_in') {
      if (WA_CONSENT_METHODS.indexOf(method) === -1) throw apiError_('INVALID_INPUT', 'Choose how this person agreed.');
      if (method === 'Other' && !note) throw apiError_('INVALID_INPUT', 'Describe how this person agreed.');
      if (p.confirm !== true) throw apiError_('INVALID_INPUT', 'Confirm that this person really agreed to receive WhatsApp messages.');
    } else {
      method = method || 'Recorded by a dashboard user';
    }
    return WhatsApp.locked_(function () {
      return WhatsApp.recordConsent_(waId, { status: status, method: method.slice(0, 200), note: note, by: email, at: Date.now() });
    });
  },

  /**
   * waSend: { to, text } inside the 24-hour window, or { to, template: { name, language, params[] } } for an
   * approved template to a number with a recorded opt-in. Optional lead: { id, name }.
   * Nothing is sent to a number that opted out (unless they wrote again and this is a reply to that message).
   */
  send(p, email) {
    WhatsApp.requireConfig_();
    if (!WhatsApp.rateLimit_('send:' + email, 20)) throw apiError_('RATE_LIMITED', 'At most 20 messages a minute.');
    const key = Util.str(p.to);
    const existing = WhatsApp.getConversations_()[key];
    const to = (existing && existing.waId) || WhatsApp.phoneDigits_(key);
    if (!to) {
      throw apiError_('INVALID_INPUT', existing
        ? 'This customer uses a WhatsApp username without a phone number; replying to them is not supported yet.'
        : 'Enter the number with country code, e.g. 919847012345.');
    }
    const convKey = existing ? key : to;
    const now = Date.now();
    const inWindow = Boolean(existing && now - existing.lastInboundAt < WA_WINDOW_MS);
    const consent = WhatsApp.getConsents_()[to];
    const wroteAgain = Boolean(existing && consent && existing.lastInboundAt > consent.at && inWindow);
    if (consent && consent.status === 'opted_out' && !(wroteAgain && typeof p.text === 'string')) {
      throw apiError_('OPTED_OUT', 'This person opted out of WhatsApp messages' + (consent.by === 'customer' ? ' (they sent STOP)' : '') +
        '. Nothing can be sent until they write to you again or opt in.');
    }

    let payload, storedText;
    if (typeof p.text === 'string') {
      const text = p.text.trim();
      if (!text) throw apiError_('INVALID_INPUT', 'Type a message.');
      if (text.length > 4096) throw apiError_('INVALID_INPUT', 'A message can be at most 4,096 characters.');
      if (!inWindow) throw apiError_('WINDOW_CLOSED', "More than 24 hours have passed since this customer's last message. Send an approved template instead.");
      payload = { type: 'text', text: text };
      storedText = text;
    } else if (p.template && typeof p.template.name === 'string') {
      if ((!consent || consent.status !== 'opted_in') && !(existing && existing.consentAt)) {
        throw apiError_('CONSENT_REQUIRED', "Record this person's opt-in first: WhatsApp only allows templates to people who agreed to receive them.");
      }
      const params = (Array.isArray(p.template.params) ? p.template.params : []).map(function (x) { return Util.str(x).slice(0, 1000); });
      const template = WhatsApp.approvedTemplates_().filter(function (t) { return t.name === p.template.name && t.language === Util.str(p.template.language); })[0];
      if (!template) throw apiError_('INVALID_INPUT', 'That template is not approved (or not in that language).');
      if (params.length !== template.params || params.some(function (x) { return !x.trim(); })) {
        throw apiError_('INVALID_INPUT', 'Fill in all ' + template.params + ' template value(s).');
      }
      payload = { type: 'template', name: template.name, language: template.language, params: params };
      storedText = WhatsApp.render_(template.body, params);
    } else {
      throw apiError_('INVALID_INPUT', 'Send either text or a template.');
    }

    const sent = WhatsApp.sendMessage_(to, payload);
    if (!sent.id) throw apiError_('WHATSAPP_ERROR', 'WhatsApp did not return a message id.');
    const msg = { id: sent.id, direction: 'out', type: payload.type, text: storedText, timestamp: now, status: 'pending', sentBy: email };
    const lead = p.lead && typeof p.lead === 'object' ? p.lead : null;
    WhatsApp.locked_(function () {
      WhatsApp.addMessages_(convKey, [msg]);
      WhatsApp.upsertConversation_(convKey, function (c) {
        if (!c.waId) c.waId = sent.waId || to;
        c.lastText = storedText; c.lastDirection = 'out'; c.lastMessageAt = now;
        // Starting a chat from a lead links it, but an existing link is never replaced silently (use Link to lead)
        if (lead && !c.leadId && typeof lead.id === 'string' && lead.id.trim()) {
          const found = WhatsApp.leadById_(lead.id.trim());
          if (found) WhatsApp.applyLead_(c, found);
        }
      }, { waId: sent.waId || to });
      WhatsApp.upsertContact_(sent.waId || to, '', (WhatsApp.getConversations_()[convKey] || {}).leadId);
    });
    return { message: msg, conversation: convKey };
  },

  /* ------------------------- Meta's webhook (public, signature-checked) ------------------------- */

  /** waWebhookVerify: Meta's subscription check. Returns the challenge, or throws FORBIDDEN. */
  webhookVerify(p) {
    const expected = WhatsApp.prop_('WHATSAPP_VERIFY_TOKEN');
    if (expected && Util.str(p.mode) === 'subscribe' && WhatsApp.safeEqual_(p.token, expected)) {
      PropertiesService.getScriptProperties().setProperty('WA_WEBHOOK_VERIFIED_AT', String(Date.now()));
      return Util.str(p.challenge);
    }
    throw apiError_('FORBIDDEN', 'Forbidden');
  },

  validSignature_(rawBody, header) {
    const secret = WhatsApp.prop_('WHATSAPP_APP_SECRET');
    const given = Util.str(header);
    if (!secret || given.indexOf('sha256=') !== 0) return false;
    const mac = Utilities.computeHmacSha256Signature(rawBody, secret);
    const expected = mac.map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
    return WhatsApp.safeEqual_(given.slice(7).toLowerCase(), expected);
  },

  /** waWebhook: params body (the raw text Meta sent) and signature (its X-Hub-Signature-256 header). */
  webhook(p) {
    const raw = Util.str(p.body);
    if (raw.length > WA_MAX_BODY) throw apiError_('INVALID_INPUT', 'Too large');
    if (!WhatsApp.validSignature_(raw, p.signature)) throw apiError_('BAD_SIGNATURE', 'Invalid signature');
    let payload;
    try { payload = JSON.parse(raw); } catch (err) { throw apiError_('INVALID_INPUT', 'Bad JSON'); }
    if (!payload || payload.object !== 'whatsapp_business_account') return 'Ignored';
    const ownNumberId = WhatsApp.prop_('WHATSAPP_PHONE_NUMBER_ID');
    WhatsApp.locked_(function () {
      (payload.entry || []).forEach(function (entry) {
        (entry.changes || []).forEach(function (change) {
          if (change.field !== 'messages') return;
          const value = change.value || {};
          if (ownNumberId && value.metadata && value.metadata.phone_number_id && value.metadata.phone_number_id !== ownNumberId) return;
          WhatsApp.handleMessages_(value);
          WhatsApp.handleStatuses_(value);
        });
      });
    });
    PropertiesService.getScriptProperties().setProperty('WA_LAST_WEBHOOK_AT', String(Date.now()));
    return 'OK';
  },

  keyOf_(waId, userId) { return waId ? waId : userId ? 'u:' + userId : ''; },

  handleMessages_(value) {
    const contacts = value.contacts || [];
    (value.messages || []).forEach(function (m) {
      const waId = WhatsApp.phoneDigits_(m.from);
      const userId = Util.str(m.from_user_id);
      const key = WhatsApp.keyOf_(waId, userId);
      if (!key || !m.id) return;
      const contact = contacts.filter(function (c) { return (c.wa_id && c.wa_id === m.from) || (userId && c.user_id === userId); })[0] || contacts[0] || {};
      const msg = { id: Util.str(m.id), direction: 'in', type: Util.str(m.type) || 'unknown', text: WhatsApp.describe_(m), timestamp: Number(m.timestamp) * 1000 || Date.now() };
      if (!WhatsApp.addMessages_(key, [msg]).length) return; // a retry of a message we already have
      const keyword = waId && msg.type === 'text' ? WhatsApp.consentKeyword_(msg.text) : null;
      if (keyword) {
        WhatsApp.recordConsent_(waId, {
          status: keyword, by: 'customer', at: msg.timestamp, note: 'Customer sent "' + msg.text.trim().slice(0, 30) + '"',
          method: keyword === 'opted_out' ? 'Customer asked to stop (WhatsApp message)' : 'Customer asked to start again (WhatsApp message)',
        });
      }
      const known = WhatsApp.getConversations_()[key];
      // Link to a lead only when exactly one lead has this number; several leads (or none): left for a manual link
      const autoLead = waId && !(known && (known.leadId || known.autoLinkTried)) ? WhatsApp.leadsForWaId_(waId) : null;
      WhatsApp.upsertConversation_(key, function (c) {
        c.name = Util.str(contact.profile && contact.profile.name) || c.name || '';
        if (waId) c.waId = waId;
        if (userId) c.userId = userId;
        if (autoLead) { c.autoLinkTried = true; if (autoLead.length === 1) WhatsApp.applyLead_(c, autoLead[0]); }
        if (msg.timestamp >= c.lastMessageAt) { c.lastText = msg.text; c.lastDirection = 'in'; c.lastMessageAt = msg.timestamp; }
        c.lastInboundAt = Math.max(c.lastInboundAt, msg.timestamp);
        c.unread += 1;
      }, { waId: waId, userId: userId });
      if (waId) WhatsApp.upsertContact_(waId, Util.str(contact.profile && contact.profile.name), (WhatsApp.getConversations_()[key] || {}).leadId);
    });
  },

  handleStatuses_(value) {
    (value.statuses || []).forEach(function (s) {
      if (!s.id || ['sent', 'delivered', 'read', 'played', 'failed'].indexOf(s.status) === -1) return;
      const key = WhatsApp.keyOf_(WhatsApp.phoneDigits_(s.recipient_id), Util.str(s.recipient_user_id));
      if (!key) return;
      const err = s.status === 'failed' && s.errors && s.errors[0] ? (s.errors[0].title || 'Not delivered') + ' (' + s.errors[0].code + ')' : '';
      WhatsApp.applyStatus_(key, Util.str(s.id), s.status, Number(s.timestamp) * 1000 || Date.now(), err);
      if (s.status === 'failed' && WhatsApp.getConversations_()[key]) WhatsApp.upsertConversation_(key, function (c) { c.hasFailed = true; }, {});
    });
  },

  /** Text for the chat bubble. Media is not downloaded: only its kind is shown. */
  describe_(m) {
    const t = m.type;
    if (t === 'text') return Util.str(m.text && m.text.body);
    if (t === 'button') return Util.str(m.button && m.button.text) || '[button]';
    if (t === 'interactive') return Util.str((m.interactive && m.interactive.button_reply && m.interactive.button_reply.title) || (m.interactive && m.interactive.list_reply && m.interactive.list_reply.title)) || '[interactive reply]';
    if (t === 'location') return ('[location] ' + Util.str(m.location && m.location.name) + ' ' + Util.str(m.location && m.location.latitude) + ',' + Util.str(m.location && m.location.longitude)).trim();
    if (t === 'reaction') return '[reaction] ' + Util.str(m.reaction && m.reaction.emoji);
    if (['image', 'video', 'audio', 'document', 'sticker'].indexOf(t) !== -1) {
      return '[' + t + ']' + (m[t] && m[t].caption ? ' ' + m[t].caption : '') + ' (open WhatsApp Manager to view)';
    }
    return '[' + (t || 'unsupported') + ' message]';
  },

  /* ------------------------- one-time import from the old Netlify storage ------------------------- */

  /**
   * waImport: { conversations, threads: { key: messages[] }, consent, done }. Adds what is not stored yet and
   * never overwrites a newer record. `done: true` (last call) marks the import finished.
   */
  importOld(p) {
    const incomingConvs = p.conversations && typeof p.conversations === 'object' ? p.conversations : {};
    const threads = p.threads && typeof p.threads === 'object' ? p.threads : {};
    const consent = p.consent && typeof p.consent === 'object' ? p.consent : {};
    const out = { conversations: 0, messages: 0, consent: 0 };
    WhatsApp.locked_(function () {
      const have = WhatsApp.getConversations_();
      Object.keys(incomingConvs).forEach(function (key) {
        if (have[key]) return;
        const c = incomingConvs[key];
        if (!c || typeof c !== 'object') return;
        WhatsApp.upsertConversation_(key, function (target) { Object.keys(c).forEach(function (f) { target[f] = c[f]; }); }, { key: key });
        out.conversations++;
      });
      Object.keys(threads).forEach(function (key) {
        const msgs = (Array.isArray(threads[key]) ? threads[key] : []).filter(function (m) { return m && m.id; });
        out.messages += WhatsApp.addMessages_(key, msgs).length;
      });
      const haveConsent = WhatsApp.getConsents_();
      Object.keys(consent).forEach(function (id) {
        if (haveConsent[id] || !consent[id]) return;
        const sheet = WhatsApp.sheet_(WA_SHEETS.CONSENT);
        sheet.appendRow([id, JSON.stringify(consent[id])]);
        out.consent++;
      });
      if (p.done === true) PropertiesService.getScriptProperties().setProperty('WA_IMPORTED', '1');
    });
    return out;
  },
};
