/**
 * DashboardAPI.js
 * ---------------------------------------------------------------
 * The secure web API that the Netlify dashboard calls.
 *
 * Deployed as an Apps Script Web App ("Execute as: Me", "Who has access:
 * Anyone"). The URL is public, so EVERY data request must carry a sign-in
 * token: one made by Passwords.js (email and password), or a Google ID token
 * from an older copy of the dashboard. The account must be approved (Users.js).
 *
 * Request  (POST, Content-Type: text/plain to avoid a CORS preflight):
 *   { "action": "listLeads", "idToken": "<sign-in token>", "params": { ... } }
 * Response (always HTTP 200; check "ok"):
 *   { "ok": true,  "data": { ... } }
 *   { "ok": false, "error": { "code": "UNAUTHENTICATED", "message": "..." } }
 *
 * Error codes: BAD_REQUEST, UNKNOWN_ACTION, UNAUTHENTICATED, FORBIDDEN,
 * NOT_CONFIGURED, NOT_FOUND, INVALID_INPUT, BUSY, SERVER_ERROR
 */

const API_VERSION = '1.1';

/** Health check only: no data, no login needed. */
function doGet() {
  return DashboardAPI.json_({
    ok: true,
    data: { service: CONFIG.APP_NAME, version: API_VERSION, message: 'API is running. Data requests need POST with a sign-in token.' },
  });
}

function doPost(e) {
  return DashboardAPI.json_(DashboardAPI.handle(e));
}

function apiError_(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/* ------------------------------------------------------------------ */
/* Auth: verifies the Google ID token and the email allowlist          */
/* ------------------------------------------------------------------ */
const Auth = {
  ISSUERS: ['accounts.google.com', 'https://accounts.google.com'],

  /** Returns { email } or throws an error with code UNAUTHENTICATED / FORBIDDEN / NOT_CONFIGURED. */
  verify(idToken) {
    const token = Util.str(idToken);
    if (!token || token.split('.').length !== 3) throw apiError_('UNAUTHENTICATED', 'Please sign in.');

    const own = Passwords.verify_(token);
    if (own) return own;

    const clientId = Settings.get(CONFIG.PROPS.GOOGLE_CLIENT_ID);
    if (!clientId) {
      throw apiError_('NOT_CONFIGURED', 'Backend not configured: set GOOGLE_CLIENT_ID in Script Properties.');
    }

    // Cache verified tokens briefly so each click does not call Google again
    const cache = CacheService.getScriptCache();
    const cacheKey = 'tok_' + Auth.sha256_(token);
    const cached = cache.get(cacheKey);
    let info = cached ? JSON.parse(cached) : null;

    if (!info) {
      const response = UrlFetchApp.fetch(
        'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
        { muteHttpExceptions: true });
      if (response.getResponseCode() !== 200) {
        throw apiError_('UNAUTHENTICATED', 'Your sign-in has expired or is invalid. Please sign in again.');
      }
      info = JSON.parse(response.getContentText());
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (info.aud !== clientId) throw apiError_('UNAUTHENTICATED', 'This sign-in was made for a different app.');
    if (Auth.ISSUERS.indexOf(info.iss) === -1) throw apiError_('UNAUTHENTICATED', 'Sign-in was not issued by Google.');
    if (String(info.email_verified) !== 'true') throw apiError_('UNAUTHENTICATED', 'Google email is not verified.');
    if (!(Number(info.exp) > nowSec)) throw apiError_('UNAUTHENTICATED', 'Your sign-in has expired. Please sign in again.');

    const email = String(info.email || '').toLowerCase();
    if (!email) throw apiError_('UNAUTHENTICATED', 'Google did not return an email address.');
    // Whether this account may use the dashboard, and as what, is decided by Users.resolve() (Users.js).

    if (!cached) {
      const ttl = Math.min(Number(info.exp) - nowSec, 600);
      if (ttl > 30) {
        cache.put(cacheKey, JSON.stringify({
          aud: info.aud, iss: info.iss, email: info.email, email_verified: info.email_verified, exp: info.exp, sub: info.sub, name: info.name,
        }), ttl);
      }
    }
    return { email: email, sub: Util.str(info.sub), name: Util.str(info.name) };
  },

  sha256_(text) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
      .map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
  },
};

/* ------------------------------------------------------------------ */
/* DashboardAPI: routing and actions                                   */
/* ------------------------------------------------------------------ */
const DashboardAPI = {
  handle(e) {
    let request;
    try {
      request = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    } catch (err) {
      return DashboardAPI.fail_('BAD_REQUEST', 'Request body must be JSON.');
    }
    const action = Util.str(request.action);
    if (!Object.prototype.hasOwnProperty.call(DashboardAPI.ACTIONS, action)) {
      return DashboardAPI.fail_('UNKNOWN_ACTION', 'Unknown action "' + action.slice(0, 40) + '".');
    }

    // Read once per request. Nothing is carried over from another request.
    Settings.memo_ = {};
    Companies.memo_ = null; Companies.live_ = false;
    Users.memo_ = null; Users.names_ = null;
    let user, ctx;
    try {
      if (DashboardAPI.PUBLIC_ACTIONS.indexOf(action) !== -1) {
        user = { email: '' };
        ctx = Users.noAccess_('');
      } else {
        // 1. The token proves who it is. 2. The Users sheet says what that account is. 3. The action's permission is checked.
        user = Auth.verify(request.idToken);
        // company_id is only a request to open that workspace; Companies.attach_ checks it against the stored memberships.
        // act_as (a user_id) is the parent working in that user's panel. Parent and support requests always stay the parent's own.
        const actAs = PARENT_ACTIONS.indexOf(action) === -1 && DashboardAPI.SUPPORT_ACTIONS.indexOf(action) === -1 ? Util.str(request.act_as) : '';
        ctx = Users.resolve(user, request.company_id || (request.params && request.params.company_id), actAs);
        Users.authorize(action, ctx);
        Tenant.set(ctx.tenantFilter);   // from here on only that company's rows can be read
        Tenant.hide_ = ctx.ghost ? ctx.email : '';
        UserFiles.reader_ = ctx.tenancy && !ctx.isAdmin ? ctx.email : ''; // a company user's request opens only their own file
      }
      // Webhook calls have no account: they belong to the company that owns that feature.
      if (!user.email) {
        if (Companies.enabled()) Tenant.set(Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID)) || NO_COMPANY);
      }
    } catch (err) {
      Settings.memo_ = null;
      Tenant.clear();
      UserFiles.reader_ = '';
      return DashboardAPI.fail_(err.code || 'UNAUTHENTICATED', err.message);
    }

    try {
      SheetsManager.memo_ = DashboardAPI.ONE_READ_ACTIONS.indexOf(action) !== -1 ? {} : null;
      const started = Date.now();
      // Before the change: old values, and names of what is deleted. Lead and review edits word it from the rows they
      // read anyway (ctx.note), so those sheets are read once.
      const note = DashboardAPI.NOTES_INSIDE.indexOf(action) === -1 ? DashboardAPI.describe_(action, request.params || {}, ctx) : '';
      const data = DashboardAPI.dispatch(action, request.params || {}, ctx.email || user.email, ctx);   // ctx.email: the user acted for, if any
      DashboardAPI.logActivity_(action, request.params || {}, ctx, note || (ctx && ctx.note) || '');
      console.log(action + ' took ' + (Date.now() - started) + ' ms');
      return { ok: true, data: data };
    } catch (err) {
      if (!err.code) console.error(action + ' failed: ' + (err.stack || err.message));
      return DashboardAPI.fail_(err.code || 'SERVER_ERROR', Http.redact(err.message));
    } finally {
      SheetsManager.memo_ = null;
      Settings.memo_ = null;
      Tenant.clear();
      UserFiles.reader_ = '';
    }
  },

  NOTES_INSIDE: ['updateLead', 'deleteLeads', 'updateReview'],

  SUPPORT_ACTIONS: ['listSupportMessages', 'sendSupportMessage', 'markSupportRead'],

  /** Parent figures that only read, and count company after company from the same sheets. */
  ONE_READ_ACTIONS: ['getParentOverview', 'getParentPerformance', 'getCompanyDetail'],

  /** Records meaningful company changes (user and company changes log themselves). Only once a company is in use. */
  ACTIVITY: {
    updateLead: ['LEAD_UPDATED', 'Updated a lead', 'business_id'], deleteLeads: ['LEADS_DELETED', 'Deleted leads', 'business_ids'],
    updateReview: ['REVIEW_UPDATED', 'Reviewed a business', 'business_id'],
    deleteBusinesses: ['BUSINESSES_DELETED', 'Deleted businesses', 'business_ids'],
    saveConfig: ['SEARCH_SAVED', 'Saved a search', 'config_id'], deleteConfig: ['SEARCH_DELETED', 'Deleted a search', 'config_id'],
    runNow: ['SEARCH_STARTED', 'Started a lead search', 'config_id'], stopRun: ['SEARCH_STOPPED', 'Stopped a lead search', ''],
    updateFollowUp: ['FOLLOW_UP_CHANGED', 'Changed a follow-up', 'follow_up_id'],
    createFollowUp: ['FOLLOW_UP_CREATED', 'Scheduled a follow-up', 'lead_id'], rescheduleFollowUp: ['FOLLOW_UP_RESCHEDULED', 'Moved a follow-up', 'follow_up_id'],
    completeFollowUp: ['FOLLOW_UP_COMPLETED', 'Completed a follow-up', 'follow_up_id'], cancelFollowUp: ['FOLLOW_UP_CANCELLED', 'Cancelled a follow-up', 'follow_up_id'],
  },

  /**
   * What an action is about to do, in words ("Updated Sam's Bakery: status NEW → CONTACTED"). Empty when it cannot
   * be told, so the plain text of ACTIVITY is used. Never fails the action.
   */
  describe_(action, p, ctx, known) {
    if (!DashboardAPI.ACTIVITY[action] || !ctx || !ctx.companyId) return '';
    try {
      const text = Util.str;
      const find = function (sheet, key, id) { return SheetsManager.readObjects(sheet).filter(function (r) { return text(r[key]) === text(id); })[0] || {}; };
      const quoted = function (name) { return name ? '"' + text(name) + '"' : 'a business'; };
      const lead = function (id) { return find(CONFIG.SHEETS.LEADS, 'business_id', id); };
      const search = function (c) { return (text(c.business_category) || text(c.subcategories) || text(c.main_categories) || 'businesses') + (text(c.target_city) ? ' in ' + text(c.target_city) : ''); };

      if (action === 'updateLead') {
        const old = known || lead(p.business_id), done = [];
        if (p.lead_status !== undefined && text(p.lead_status) !== text(old.lead_status)) done.push('status ' + (text(old.lead_status) || 'none') + ' → ' + text(p.lead_status));
        if (p.follow_up_date !== undefined && text(p.follow_up_date) !== FollowUps.dateOnly(old.follow_up_date)) done.push(text(p.follow_up_date) ? 'follow-up set for ' + text(p.follow_up_date) : 'follow-up removed');
        if (p.remarks !== undefined && text(p.remarks) !== text(old.remarks)) done.push(text(p.remarks) ? 'remark: ' + text(p.remarks).slice(0, 80) : 'remark cleared');
        ['phone', 'email'].forEach(function (k) { if (p[k] !== undefined && text(p[k]) !== text(old[k])) done.push(k + ' changed to ' + (text(p[k]) || 'blank')); });
        if (p.alert_enabled !== undefined && Util.bool(p.alert_enabled) !== Util.bool(old.alert_enabled)) done.push('email reminder turned ' + (Util.bool(p.alert_enabled) ? 'on' : 'off'));
        if (text(p.add_social_link)) done.push('social link added');
        return 'Updated lead ' + quoted(old.business_name) + (done.length ? ': ' + done.join(', ') : ' (no values changed)');
      }
      if (action === 'deleteLeads') {
        const ids = (Array.isArray(p.business_ids) ? p.business_ids : []).map(text);
        const names = (known || SheetsManager.readObjects(CONFIG.SHEETS.LEADS).filter(function (r) { return ids.indexOf(text(r.business_id)) !== -1; })).map(function (r) { return text(r.business_name); });
        return 'Deleted ' + names.length + (names.length === 1 ? ' lead: ' : ' leads: ') + names.slice(0, 3).join(', ') + (names.length > 3 ? ' and ' + (names.length - 3) + ' more' : '');
      }
      if (action === 'deleteBusinesses') {
        const count = [].concat(p.business_ids || []).length;
        return 'Deleted ' + count + (count === 1 ? ' business' : ' businesses') + ' from Review Required / With Websites';
      }
      if (action === 'updateReview') {
        const result = { CONFIRMED_NO_WEBSITE: 'confirmed it has no website and moved it to leads', HAS_WEBSITE: 'marked it as having a website', DISCARDED: 'discarded it', PENDING: 'put it back to pending' };
        return 'Reviewed ' + quoted((known || find(CONFIG.SHEETS.REVIEW, 'business_id', p.business_id)).business_name) + ': ' + (result[text(p.review_status)] || text(p.review_status));
      }
      if (action === 'saveConfig') {
        const label = search(Object.assign({}, p, { subcategories: [].concat(p.subcategories || []).join(', '), main_categories: [].concat(p.main_categories || []).join(', ') }));
        return (text(p.config_id) ? 'Changed the search for ' : 'Added a search for ') + label + (Util.bool(p.enabled) ? ' (switched on)' : ' (switched off)');
      }
      if (action === 'deleteConfig') return 'Deleted the search for ' + search(find(CONFIG.SHEETS.SEARCH_CONFIG, 'config_id', p.config_id));
      if (action === 'runNow') return text(p.config_id) ? 'Started a lead search for ' + search(find(CONFIG.SHEETS.SEARCH_CONFIG, 'config_id', p.config_id)) : 'Started a lead search for all switched-on searches';
      if (action === 'stopRun') return 'Stopped the running lead search';
      if (action === 'createFollowUp') return 'Scheduled a follow-up with ' + quoted(lead(p.business_id).business_name) + ' for ' + text(p.follow_up_date);

      FollowUpLog.ensureSheet_();
      const record = FollowUpLog.rows_().filter(function (r) { return text(r.follow_up_id) === text(p.follow_up_id); })[0] || {};
      const who = 'the follow-up with ' + quoted(record.business_name);
      if (action === 'completeFollowUp') return 'Completed ' + who;
      if (action === 'cancelFollowUp') return 'Cancelled ' + who;
      if (action === 'rescheduleFollowUp') return 'Moved ' + who + ' from ' + FollowUps.dateOnly(record.follow_up_date) + ' to ' + text(p.follow_up_date);
      return 'Changed ' + who + (text(p.follow_up_date) ? ': date ' + text(p.follow_up_date) : '') + (text(p.remark) ? ': remark: ' + text(p.remark).slice(0, 80) : '');
    } catch (err) {
      console.warn('Activity description skipped: ' + err.message);
      return '';
    }
  },

  logActivity_(action, params, ctx, note) {
    const a = DashboardAPI.ACTIVITY[action];
    if (!a || !ctx || !ctx.companyId) return;
    const id = params[a[2]];
    Companies.log_(ctx, a[0], note || a[1], Array.isArray(id) ? id.length + ' items' : id);
  },

  /** No sign-in needed. WhatsApp's webhook checks its own secret (verify token / body signature); signing in is protected in Passwords.js. */
  PUBLIC_ACTIONS: ['waWebhookVerify', 'waWebhook', 'login', 'requestPasswordCode', 'setPassword'],

  /** Runs an action without HTTP or login. Used by handle() and by testDashboardAPI(). */
  dispatch(action, params, email, ctx) {
    // A call without a context is internal (editor tests): treated as an administrator. handle() always passes one.
    return DashboardAPI.ACTIONS[action](params || {}, email || '', ctx || Users.adminCtx_(email));
  },

  ACTIONS: {
    login: function (p) { return Passwords.login(p); },
    requestPasswordCode: function (p) { return Passwords.requestPasswordCode(p); },
    setPassword: function (p) { return Passwords.setPassword(p); },
    whoami: function (p, email) { return { email: email }; },
    getCurrentUser: function (p, email, ctx) { return Users.getCurrentUser(p, email, ctx); },
    getSessionContext: function (p, email, ctx) { return Companies.getSessionContext(p, ctx); },
    listSupportMessages: function (p, email, ctx) { return Support.listSupportMessages(p, ctx); },
    sendSupportMessage: function (p, email, ctx) { return Support.sendSupportMessage(p, ctx); },
    markSupportRead: function (p, email, ctx) { return Support.markSupportRead(p, ctx); },
    getParentOverview: function (p, email, ctx) { return ParentDashboard.getParentOverview(p, ctx); },
    getParentPerformance: function (p, email, ctx) { return ParentDashboard.getParentPerformance(p, ctx); },
    getCompanyDetail: function (p, email, ctx) { return ParentDashboard.getCompanyDetail(p, ctx); },
    listActivities: function (p, email, ctx) { return ParentDashboard.listActivities(p, ctx); },
    listCompanies: function (p, email, ctx) { return Companies.listCompanies(p, ctx); },
    getCompany: function (p, email, ctx) { return Companies.getCompany(p, ctx); },
    createCompany: function (p, email, ctx) { return Companies.createCompany(p, ctx); },
    updateCompany: function (p, email, ctx) { return Companies.updateCompany(p, ctx); },
    updateCompanyStatus: function (p, email, ctx) { return Companies.updateCompanyStatus(p, ctx); },
    listUsers: function (p, email, ctx) { return Users.listUsers(p, ctx); },
    createUser: function (p, email, ctx) { return Users.createUser(p, ctx); },
    updateUser: function (p, email, ctx) { return Users.updateUser(p, ctx); },
    changeUserRole: function (p, email, ctx) { return Users.changeUserRole(p, ctx); },
    updateUserPermissions: function (p, email, ctx) { return Users.updateUserPermissions(p, ctx); },
    deactivateUser: function (p, email, ctx) { return Users.deactivateUser(p, ctx); },
    activateUser: function (p, email, ctx) { return Users.activateUser(p, ctx); },
    assignOwner: function (p, email, ctx) { return Users.assignOwner(p, ctx); },
    getAdminSummary: function (p, email, ctx) { return Users.getAdminSummary(p, ctx); },
    getTeamActivityFeed: function (p, email, ctx) { return TeamActivity.getTeamActivityFeed(p, ctx); },
    getDailyLeadGeneration: function (p, email, ctx) { return TeamActivity.getDailyLeadGeneration(p, email, ctx); },
    getAdminTeamActivity: function (p, email, ctx) { return TeamActivity.getAdminTeamActivity(p, ctx); },
    getUserDiscoveryDetails: function (p, email, ctx) { return TeamActivity.getUserDiscoveryDetails(p, ctx); },
    getUserActivityDetails: function (p, email, ctx) { return TeamActivity.getUserActivityDetails(p, ctx); },
    getLeadDiscoveryAnalytics: function (p, email, ctx) { return TeamActivity.getLeadDiscoveryAnalytics(p, ctx); },
    getUserDiscoveryAnalytics: function (p, email, ctx) { return TeamActivity.getUserDiscoveryAnalytics(p, ctx); },
    getLeadDiscoveryTrend: function (p, email, ctx) { return TeamActivity.getLeadDiscoveryTrend(p, ctx); },
    getTeamContributionAnalytics: function (p, email, ctx) { return TeamActivity.getTeamContributionAnalytics(p, ctx); },
    getLeadQualityAnalytics: function (p, email, ctx) { return TeamActivity.getLeadQualityAnalytics(p, ctx); },
    getTeamLeaderboard: function (p, email, ctx) { return TeamActivity.getTeamLeaderboard(p, ctx); },
    getDiscoveryFollowUpComparison: function (p, email, ctx) { return TeamActivity.getDiscoveryFollowUpComparison(p, ctx); },
    getAdminFollowUpOverview: function (p, email, ctx) { return TeamActivity.getAdminFollowUpOverview(p, ctx); },
    listAdminFollowUps: function (p, email, ctx) { return TeamActivity.listAdminFollowUps(p, ctx); },
    getMissedFollowUps: function (p, email, ctx) { return TeamActivity.getMissedFollowUps(p, ctx); },
    getUserFollowUpPerformance: function (p, email, ctx) { return TeamActivity.getUserFollowUpPerformance(p, ctx); },
    getAdminFollowUpAlerts: function (p, email, ctx) { return TeamActivity.getAdminFollowUpAlerts(p, ctx); },
    createFollowUp: function (p, email, ctx) { return TeamActivity.createFollowUp(p, email, ctx); },
    updateFollowUp: function (p, email, ctx) { return TeamActivity.updateFollowUp(p, email, ctx); },
    rescheduleFollowUp: function (p, email, ctx) { return TeamActivity.rescheduleFollowUp(p, email, ctx); },
    cancelFollowUp: function (p, email, ctx) { return TeamActivity.cancelFollowUp(p, email, ctx); },
    completeFollowUp: function (p, email, ctx) { return TeamActivity.completeFollowUp(p, email, ctx); },
    getOverview: function (p, email, ctx) { return DashboardAPI.getOverview_(p, ctx); },
    listLeads: function (p, email, ctx) { return DashboardAPI.listRows_(CONFIG.SHEETS.LEADS, p, ctx); },
    getLead: function (p, email, ctx) { return DashboardAPI.getRow_(CONFIG.SHEETS.LEADS, p.business_id, false, ctx); },
    updateLead: function (p, email, ctx) { return DashboardAPI.updateLead_(p, email, ctx); },
    deleteLeads: function (p, email, ctx) { return DashboardAPI.deleteLeads_(p, email, ctx); },
    waStatus: function () { return WhatsApp.status(); },
    waConversations: function () { return WhatsApp.conversations(); },
    waMessages: function (p) { return WhatsApp.messages(p); },
    waSend: function (p, email) { return WhatsApp.send(p, email); },
    waTemplates: function () { return WhatsApp.templates(); },
    waCreateTemplate: function (p, email) { return WhatsApp.createFromRequest(p, email); },
    waTemplateStatuses: function () { return WhatsApp.templateStatuses(); },
    waLeadSearch: function (p, email, ctx) { return WhatsApp.searchLeads(p, ctx); },
    waLeadsForNumber: function (p, email, ctx) { return WhatsApp.leadsForNumber(p, ctx); },
    waLinkLead: function (p, email, ctx) { return WhatsApp.linkLead(p, ctx); },
    waLeadActivity: function (p, email, ctx) { return WhatsApp.leadActivity(p, ctx); },
    waConfigStatus: function () { return WhatsApp.configStatus(); },
    waTestConnection: function (p, email) { return WhatsApp.testConnection(p, email); },
    waLocalTemplates: function () { return WhatsApp.localTemplates(); },
    waSaveLocalTemplate: function (p, email) { return WhatsApp.saveLocalTemplate(p, email); },
    waDeleteLocalTemplate: function (p) { return WhatsApp.deleteLocalTemplate(p); },
    waConsentGet: function (p) { return WhatsApp.consentGet(p); },
    waConsentSet: function (p, email) { return WhatsApp.consentSet(p, email); },
    waImport: function (p) { return WhatsApp.importOld(p); },
    waWebhookVerify: function (p) { return WhatsApp.webhookVerify(p); },
    waWebhook: function (p) { return WhatsApp.webhook(p); },
    listFollowUps: function (p, email) { FollowUps.keepAlive_(); return FollowUps.listDue(email); },
    setFollowUpNotification: function (p, email) { return FollowUps.setNotification(p, email); },
    getNotificationSettings: function (p, email) { return FollowUps.getSettings(email); },
    updateNotificationSettings: function (p, email) { return FollowUps.updateSettings(p, email); },
    exportLeadsCsv: function (p, email, ctx) { return DashboardAPI.exportCsv_(p, ctx); },
    listReview: function (p, email, ctx) { return DashboardAPI.listRows_(CONFIG.SHEETS.REVIEW, p, ctx); },
    listWebsites: function (p, email, ctx) { return DashboardAPI.listWebsites_(p, ctx); },
    updateReview: function (p, email, ctx) { return DashboardAPI.updateReview_(p, email, ctx); },
    deleteBusinesses: function (p, email, ctx) { return DashboardAPI.deleteBusinesses_(p, email, ctx); },
    listConfigs: function (p, email, ctx) { return DashboardAPI.listConfigs_(ctx); },
    searchPlaces: function (p) { return DashboardAPI.searchPlaces_(p); },
    saveConfig: function (p, email, ctx) { return DashboardAPI.saveConfig_(p, ctx); },
    deleteConfig: function (p, email, ctx) { return DashboardAPI.deleteConfig_(p, ctx); },
    listExecutions: function (p, email, ctx) { return DashboardAPI.listExecutions_(p, ctx); },
    clearExecutions: function (p, email) { return DashboardAPI.clearExecutions_(email); },
    getSettings: function (p, email, ctx) { return DashboardAPI.getSettings_(ctx); },
    updateSettings: function (p) { return DashboardAPI.updateSettings_(p); },
    startAutomation: function () { Scheduler.install(); return DashboardAPI.getSettings_(); },
    stopAutomation: function () { Scheduler.stop(); return DashboardAPI.getSettings_(); },
    runNow: function (p, email, ctx) { return DashboardAPI.queueRun_(p, ctx); },
    stopRun: function (p, email, ctx) {
      const view = DashboardAPI.assertCanStop_(ctx);
      return Runner.requestStop(email, view);
    },
    listCategories: function () { return { all_label: Categories.ALL, mains: Categories.publicCatalog() }; },

    listMyLeadStatuses: function (p, email) { return DashboardAPI.listMyLeadStatuses_(email); },
    addMyLeadStatus: function (p, email) { return DashboardAPI.addMyLeadStatus_(p, email); },
    deleteMyLeadStatus: function (p, email, ctx) { return DashboardAPI.deleteMyLeadStatus_(p, email, ctx); },
    testCategory: function (p, email, ctx) { return DashboardAPI.testCategory_(p, ctx); },

    listSavedFilters: function (p, email) { return SavedFilters.list(email); },
    saveSavedFilter: function (p, email) { return SavedFilters.save(p, email); },
    deleteSavedFilter: function (p, email) { return SavedFilters.remove(p, email); },

  },

  /* ------------------------- overview ------------------------- */

  /**
   * Overview filters, all optional. Filtering only changes what is counted
   * and listed; the sheets are never changed.
   *   main_category, subcategory, city   - leads, review items and businesses with websites
   *   status                - lead status: Qualified Leads only (other records have none)
   *   website               - 'with' | 'without'
   *   group                 - 'qualified' | 'review' | 'website': only that group is counted
   */
  overviewFilters_(p) {
    p = p || {};
    const pick = function (v, allowed) { v = Util.str(v); return allowed.indexOf(v) !== -1 ? v : ''; };
    return {
      main_category: Util.str(p.main_category),
      subcategory: Util.str(p.subcategory),
      city: Util.str(p.city),
      status: Util.str(p.status),
      priority: pick(Util.str(p.priority).toUpperCase(), ['HIGH', 'MEDIUM', 'LOW']),
      website: pick(p.website, ['with', 'without']),
      group: pick(p.group, ['qualified', 'review', 'website']),
      discovered_by: Util.str(p.discovered_by).toLowerCase().slice(0, 120), // an email, or __none__ for leads found before attribution
    };
  },

  getOverview_(params, ctx) {
    const S = CONFIG.WEBSITE_STATUS;
    const f = DashboardAPI.overviewFilters_(params);
    // A user sees only what belongs to them: their leads and review items, the businesses and runs of their own searches.
    const myConfigs = Users.ownedConfigIds_(ctx); // null = administrator (everything)
    const allLeads = Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS)).map(DashboardAPI.withCategory_);
    const allReviews = Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.REVIEW)).map(DashboardAPI.withCategory_);
    const index = SheetsManager.readObjects(CONFIG.SHEETS.INDEX)
      .filter(function (r) { return !myConfigs || myConfigs[Util.str(r.config_id)]; });
    const logs = Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LOGS));
    const allWebsites = DashboardAPI.websiteRows_(index, allReviews);

    // The three Overview cards, each with the same filters as its popup list.
    const shared = { main_category: f.main_category, subcategory: f.subcategory, city: f.city, website: f.website, discovered_by: f.discovered_by };
    const inGroup = function (g) { return !f.group || f.group === g; };
    const leads = inGroup('qualified')
      ? DashboardAPI.filter_(allLeads, Object.assign({ status: f.status, priority: f.priority }, shared)) : [];
    const pendingReviews = inGroup('review')
      ? DashboardAPI.filter_(allReviews, Object.assign({ review_status: 'PENDING' }, shared)) : [];
    const websites = inGroup('website') ? DashboardAPI.filter_(allWebsites, shared) : [];

    const countBy = function (rows, field) {
      return rows.reduce(function (acc, r) {
        const key = Util.str(r[field]) || '(blank)';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});
    };
    const distinct = function (rows, field) {
      return rows.map(function (r) { return Util.str(r[field]); })
        .filter(function (v, i, arr) { return v && arr.indexOf(v) === i; });
    };
    const statusCounts = countBy(logs, 'execution_status');
    // A run that was cut off (Apps Script timeout, crash) leaves its log row RUNNING for ever.
    // Only a paused job that can still continue, or a run that started in the last 15 minutes, is running.
    const pausedIds = Runner.jobs_().map(function (j) { return Util.str(j.executionId); });
    const liveSince = Date.now() - 15 * 60 * 1000;
    const runningNow = logs.filter(function (l) {
      if (Util.str(l.execution_status) !== CONFIG.EXECUTION_STATUS.RUNNING) return false;
      const started = Util.date(l.execution_start);
      return pausedIds.indexOf(Util.str(l.execution_id)) !== -1 || Boolean(started && started.getTime() >= liveSince);
    }).length;
    const latest = logs.slice().sort(function (a, b) {
      return (Util.date(b.execution_start) || 0) - (Util.date(a.execution_start) || 0);
    })[0] || null;

    return {
      totals: {
        // Not filtered: these describe the runs, not the records.
        businesses_checked: index.length,
        total_discovered: logs.reduce(function (sum, l) { return sum + (Number(l.total_discovered) || 0); }, 0),
        without_website: index.filter(function (r) { return r.website_status === S.NONE; }).length,
        review_total: allReviews.length,
        // The three cards (filtered).
        qualified_leads: leads.length,
        review_pending: pendingReviews.length,
        with_website: websites.length,
      },
      // Open follow-ups of the leads that pass the Overview filter.
      follow_ups: DashboardAPI.openFollowUps_(leads),
      // Values for the Overview filter (from all records, so they do not shrink when filtering).
      filter_options: {
        cities: distinct(allLeads.concat(allReviews, allWebsites), 'city').sort(),
        lead_statuses: CONFIG.LEAD_STATUSES.concat(distinct(allLeads, 'lead_status')
          .filter(function (v) { return CONFIG.LEAD_STATUSES.indexOf(v) === -1; }).sort()),
        // Only priorities that some lead actually has, highest first.
        priorities: ['HIGH', 'MEDIUM', 'LOW'].filter(function (v) {
          return allLeads.some(function (r) { return Util.str(r.lead_priority).toUpperCase() === v; });
        }),
      },
      leads_by_priority: countBy(leads, 'lead_priority'),
      leads_by_status: countBy(leads, 'lead_status'),
      executions: {
        total: logs.length,
        success: statusCounts.SUCCESS || 0,
        partial: statusCounts.PARTIAL || 0,
        failed: statusCounts.FAILED || 0,
        running: runningNow,
      },
      latest_execution: latest ? DashboardAPI.clean_(latest) : null,
      automation: DashboardAPI.automationSummary_(ctx),
      reports: DashboardAPI.reports_(leads),
    };
  },

  /** Leads with a follow-up date that is not finished, oldest first. missed = the date has passed. */
  openFollowUps_(leads) {
    const today = FollowUps.today_();
    const items = leads.map(function (r) { return { r: r, date: FollowUps.dateOnly(r.follow_up_date) }; })
      .filter(function (x) { return x.date && !/^DONE/.test(Util.str(x.r.notification_status)); })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .map(function (x) {
        return {
          business_id: Util.str(x.r.business_id), business_name: Util.str(x.r.business_name),
          category: Util.firstNonEmpty(x.r.subcategory, x.r.main_category, x.r.category), phone: Util.str(x.r.phone),
          follow_up_date: x.date, remarks: Util.str(x.r.remarks),
        };
      });
    return { today: today, items: items };
  },

  /**
   * Businesses found to have a website (Processed Index, WEBSITE_FOUND).
   * The index keeps only name, website and search: category and location come
   * from the review copy of the business when there is one, else from the
   * search config that found it. Phone and email are only known from a review copy.
   */
  websiteRows_(index, reviews, ctx) {
    const FOUND = CONFIG.WEBSITE_STATUS.FOUND;
    const reviewById = {};
    (reviews || []).forEach(function (r) { reviewById[Util.str(r.business_id)] = r; });
    const configs = {};
    ConfigurationManager.getAllConfigs().forEach(function (c) { configs[c.configId] = c; });
    const myConfigs = Users.ownedConfigIds_(ctx);
    if (myConfigs) index = index.filter(function (r) { return myConfigs[Util.str(r.config_id)]; });
    const mainName = {};
    CATEGORY_CATALOG.forEach(function (m) { mainName[m.id] = m.name; });

    return index.filter(function (r) { return Util.str(r.website_status) === FOUND; }).map(function (r) {
      const id = Util.str(r.business_id);
      const rev = reviewById[id] || null;
      const cfg = configs[Util.str(r.config_id)] || null;
      // A search for one main category tells us the category; "All" or several do not.
      const cfgMain = cfg && !cfg.allCategories && cfg.mainCategories.length === 1
        ? (mainName[cfg.mainCategories[0]] || '') : '';
      return {
        business_id: id,
        business_name: Util.firstNonEmpty(r.business_name, rev && rev.business_name),
        website_url: Util.firstNonEmpty(r.website_url, rev && rev.website_url),
        website_status: FOUND,
        // A reviewed item first, then what was saved with the website, then the search that found it.
        main_category: Util.firstNonEmpty(rev && rev.main_category, r.main_category, cfgMain),
        subcategory: Util.firstNonEmpty(rev && rev.subcategory, r.subcategory),
        category: Util.firstNonEmpty(rev && rev.category, r.category, cfg && cfg.category),
        phone: Util.firstNonEmpty(rev && rev.phone, r.phone),
        email: Util.firstNonEmpty(rev && rev.email, r.email),
        city: Util.firstNonEmpty(rev && rev.city, r.city, cfg && cfg.city, cfg && cfg.district),
        state: Util.firstNonEmpty(rev && rev.state, r.state, cfg && cfg.state),
        search_location: cfg ? cfg.locationLabel : '',
        review_status: rev ? Util.str(rev.review_status) : '',
        config_id: Util.str(r.config_id),
        discovered_at: r.checked_at, // when the website was found (sort key)
      };
    });
  },

  /** params: search, main_category, city, website, sortBy, sortDir, page, pageSize */
  listWebsites_(params, ctx) {
    const rows = DashboardAPI.websiteRows_(
      SheetsManager.readObjects(CONFIG.SHEETS.INDEX),
      Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.REVIEW)).map(DashboardAPI.withCategory_), ctx);
    return DashboardAPI.page_(rows.map(DashboardAPI.clean_), params);
  },

  /**
   * Lead counts for the dashboard. Leads made before the category list have
   * no main_category / subcategory: theirs are worked out from the old
   * "category" text, for display only (the sheet is not changed).
   */
  reports_(leads) {
    const S = CONFIG.WEBSITE_STATUS;
    const rows = leads.map(DashboardAPI.withCategory_);
    const top = function (counts, limit) {
      return Object.keys(counts).map(function (k) { return { name: k, count: counts[k] }; })
        .sort(function (a, b) { return b.count - a.count || (a.name > b.name ? 1 : -1); })
        .slice(0, limit || 100);
    };
    const byMain = {}, bySub = {}, byLocation = {};
    let noWebsite = 0, phone = 0, email = 0;
    rows.forEach(function (r) {
      const main = r.main_category || '(not categorised)';
      byMain[main] = (byMain[main] || 0) + 1;
      if (r.subcategory) {
        const k = main + '\u0000' + r.subcategory;
        bySub[k] = (bySub[k] || 0) + 1;
      }
      const loc = Util.str(r.search_location) || [r.city, r.state].map(Util.str).filter(Boolean).join(', ') || '(no location)';
      byLocation[loc] = (byLocation[loc] || 0) + 1;
      if (Util.str(r.website_status) === S.NONE) noWebsite++;
      if (BusinessDataProcessor.normalizePhone(r.phone, r.country).valid) phone++;
      if (BusinessDataProcessor.normalizeEmail(r.email).valid) email++;
    });
    return {
      total_leads: rows.length,
      without_website: noWebsite,
      with_valid_phone: phone,
      with_public_email: email,
      by_main_category: top(byMain),
      by_subcategory: top(bySub).map(function (x) {
        const parts = x.name.split('\u0000');
        return { main_category: parts[0], name: parts[1], count: x.count };
      }),
      by_location: top(byLocation, 25),
    };
  },

  /** Adds main_category / subcategory guessed from "category" when they are empty (not saved). */
  withCategory_(row) {
    if (Util.str(row.main_category)) return row;
    const guess = Categories.classifyText(row.category);
    if (!guess.main) return row;
    return Object.assign({}, row, { main_category: guess.main, subcategory: Util.str(row.subcategory) || guess.sub });
  },
  /* ------------------------- custom lead statuses ------------------------- */
  // Status options are private to each user; statuses assigned to leads stay shared.

  /**
   * Makes sure the custom status sheet can be used.
   * create=false: returns false when the sheet (or its header row) is missing.
   * create=true: creates the sheet or adds missing headers. Never deletes data.
   */
  customStatusSheet_(create) {
    const name = CONFIG.SHEETS.CUSTOM_STATUSES;
    const ss = SheetsManager.getSpreadsheet();
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastColumn() > 0) {
      if (create) SheetsManager.addMissingColumns(name);
      return true;
    }
    if (!create) return false;
    SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]);
    return true;
  },

  /** Checks a status name and returns it in the stored form (FOLLOW UP -> FOLLOW_UP). */
  normalizeStatus_(value) {
    const raw = Util.str(value).trim();
    if (!raw) throw apiError_('INVALID_INPUT', 'Please enter a status name.');
    if (!/^[A-Za-z0-9 _-]+$/.test(raw)) {
      throw apiError_('INVALID_INPUT', 'Use only letters, numbers, spaces, hyphens and underscores.');
    }
    const status = raw.toUpperCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    if (!status) throw apiError_('INVALID_INPUT', 'Please enter a status name.');
    if (status.length > 40) throw apiError_('INVALID_INPUT', 'Status name cannot exceed 40 characters.');
    return status;
  },

  userEmail_(email) {
    const userEmail = Util.str(email).toLowerCase();
    if (!userEmail) throw apiError_('UNAUTHENTICATED', 'Please sign in.');
    return userEmail;
  },

  /** Rows of the custom status sheet that belong to the signed-in user. */
  myStatusRows_(userEmail) {
    if (!DashboardAPI.customStatusSheet_(false)) return [];
    return SheetsManager.readObjects(CONFIG.SHEETS.CUSTOM_STATUSES).filter(function (row) {
      return Util.str(row.user_email).toLowerCase() === userEmail;
    });
  },

  /** Returns only the custom statuses belonging to the signed-in user. */
  listMyLeadStatuses_(email) {
    const userEmail = DashboardAPI.userEmail_(email);
    return DashboardAPI.myStatusRows_(userEmail)
      .map(function (row) { return Util.str(row.status); })
      .filter(function (status, index, arr) { return status && arr.indexOf(status) === index; })
      .sort();
  },

  /** Adds a custom status for the signed-in user. */
  addMyLeadStatus_(p, email) {
    const userEmail = DashboardAPI.userEmail_(email);
    const status = DashboardAPI.normalizeStatus_(p.status);
    if (CONFIG.LEAD_STATUSES.indexOf(status) !== -1) {
      throw apiError_('INVALID_INPUT', '"' + status + '" is already a default status.');
    }

    return DashboardAPI.withLock_(function () {
      if (DashboardAPI.listMyLeadStatuses_(userEmail).indexOf(status) !== -1) {
        throw apiError_('INVALID_INPUT', 'You have already added "' + status + '".');
      }
      DashboardAPI.customStatusSheet_(true);
      SheetsManager.appendObjects(CONFIG.SHEETS.CUSTOM_STATUSES, [{
        user_email: userEmail,
        status: status,
        created_at: new Date(),
      }]);
      return { status: status, statuses: DashboardAPI.listMyLeadStatuses_(userEmail) };
    });
  },

  /**
   * Deletes one of the signed-in user's custom statuses.
   * Refused while any lead is assigned that status, so no assignment becomes invalid.
   */
  deleteMyLeadStatus_(p, email, ctx) {
    const userEmail = DashboardAPI.userEmail_(email);
    const status = DashboardAPI.normalizeStatus_(p.status);

    return DashboardAPI.withLock_(function () {
      const rows = DashboardAPI.myStatusRows_(userEmail)
        .filter(function (row) { return Util.str(row.status) === status; });
      if (!rows.length) throw apiError_('NOT_FOUND', 'You do not have a custom status "' + status + '".');

      // Only the leads this user owns count (a status name is private to them, but another user's leads must not block it or reveal a count).
      const inUse = Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS))
        .filter(function (r) { return Util.str(r.lead_status) === status; }).length;
      if (inUse) {
        throw apiError_('IN_USE', '"' + status + '" is assigned to ' + inUse + ' lead' + (inUse === 1 ? '' : 's') +
          '. Change ' + (inUse === 1 ? 'that lead' : 'those leads') + ' to another status before deleting it.');
      }

      // Delete from the bottom up so row numbers stay correct.
      rows.map(function (row) { return row._row; })
        .sort(function (a, b) { return b - a; })
        .forEach(function (rowNumber) { SheetsManager.deleteRow(CONFIG.SHEETS.CUSTOM_STATUSES, rowNumber); });

      return { status: status, statuses: DashboardAPI.listMyLeadStatuses_(userEmail) };
    });
  },
  /* ------------------------- leads and review ------------------------- */

  /**
   * params: search, category, city, priority, status, review_status,
   *         sortBy, sortDir ('asc'|'desc'), page (1-based), pageSize (max 100)
   */
  listRows_(sheetName, params, ctx) {
    const all = Users.scope(ctx, SheetsManager.readObjects(sheetName)).map(DashboardAPI.clean_).map(DashboardAPI.withCategory_);
    return DashboardAPI.page_(all, params);
  },

  /** Filters, sorts and pages rows already read (see listRows_ for params). */
  page_(all, params) {
    const filtered = DashboardAPI.filter_(all, params);

    const sortBy = Util.str(params.sortBy) || 'discovered_at';
    const dir = params.sortDir === 'asc' ? 1 : -1;
    // Priority sorts by rank (HIGH > MEDIUM > LOW), not alphabetically
    const PRIORITY_RANK = { HIGH: 3, MEDIUM: 2, LOW: 1 };
    const value = sortBy === 'lead_priority'
      ? function (r) { return PRIORITY_RANK[r.lead_priority] || ''; }
      : function (r) { return r[sortBy]; };
    filtered.sort(function (a, b) {
      const x = value(a), y = value(b);
      if (x === y) return 0;
      if (x === '' || x === undefined) return 1;
      if (y === '' || y === undefined) return -1;
      return (x > y ? 1 : -1) * dir;
    });

    const pageSize = Math.min(Math.max(Util.int(params.pageSize, 25), 1), 100);
    const page = Math.max(Util.int(params.page, 1), 1);
    const distinct = function (field) {
      return all.map(function (r) { return Util.str(r[field]); })
        .filter(function (v, i, arr) { return v && arr.indexOf(v) === i; })
        .sort();
    };

    return {
      items: filtered.slice((page - 1) * pageSize, page * pageSize),
      total: filtered.length,
      page: page,
      pageSize: pageSize,
      facets: {
        categories: distinct('category'),
        cities: distinct('city'),
        main_categories: distinct('main_category'),
        subcategories: distinct('subcategory'),
        priorities: ['HIGH', 'MEDIUM', 'LOW'],
        lead_statuses: CONFIG.LEAD_STATUSES,
        // Every status currently on a lead (shared, includes other users' custom statuses).
        assigned_lead_statuses: distinct('lead_status'),
        review_statuses: CONFIG.REVIEW_STATUSES,
      },
    };
  },

  filter_(rows, p) {
    const search = Util.str(p.search).toLowerCase();
    const eq = function (a, b) { return Util.str(a).toLowerCase() === Util.str(b).toLowerCase(); };
    const inSearchedPlace = function (label, place) {
      return Util.str(label).split(',').some(function (part) { return eq(part.trim(), place); });
    };
    return rows.filter(function (r) {
      if (p.category && !eq(r.category, p.category)) return false;
      if (p.main_category && !eq(r.main_category, p.main_category)) return false;
      if (p.subcategory && !eq(r.subcategory, p.subcategory)) return false;
      // Location: the lead's own city, or the place it was searched in ("Kochi, Kerala, India" matches Kochi, Kerala and India).
      if (p.city && !eq(r.city, p.city) && !inSearchedPlace(r.search_location, p.city)) return false;
      if (p.priority && !eq(r.lead_priority, p.priority)) return false;
      if (p.status && !eq(r.lead_status, p.status)) return false;
      if (p.review_status && !eq(r.review_status, p.review_status)) return false;
      if (p.website === 'with' && !DashboardAPI.hasWebsite_(r)) return false;
      if (p.website === 'without' && DashboardAPI.hasWebsite_(r)) return false;
      if (p.discovered_by) {
        const by = Util.str(r.discovered_by_email).toLowerCase();
        if (p.discovered_by === '__none__' ? by : by !== Util.str(p.discovered_by).toLowerCase()) return false;
      }
      if (search) {
        const haystack = [r.business_name, r.phone, r.email, r.address, r.city, r.category, r.business_id,
        r.main_category, r.subcategory, r.search_location, r.website_url]
          .join(' ').toLowerCase();
        if (haystack.indexOf(search) === -1) return false;
      }
      return true;
    });
  },

  hasWebsite_(r) {
    return Util.str(r.website_status) === CONFIG.WEBSITE_STATUS.FOUND || Util.str(r.website_url) !== '';
  },

  /** One row by business_id. raw=true keeps real Date objects (for writing back). */
  getRow_(sheetName, businessId, raw, ctx) {
    const id = Util.str(businessId);
    if (!id) throw apiError_('INVALID_INPUT', 'business_id is required.');
    const row = SheetsManager.readObjects(sheetName).find(function (r) { return Util.str(r.business_id) === id; });
    // Another user's lead looks exactly like one that does not exist.
    if (!row || !Users.owns(ctx, row)) throw apiError_('NOT_FOUND', 'Business not found: ' + id);
    return raw ? row : DashboardAPI.clean_(row);
  },

  /** params: business_id, and any of lead_status, phone, email, remarks, follow_up_date, alert_enabled */
  updateLead_(p, email, ctx) {
    const id = Util.str(p.business_id);

    if (!id) {
      throw apiError_('INVALID_INPUT', 'business_id is required.');
    }

    return DashboardAPI.withLock_(function () {
      const sheet = CONFIG.SHEETS.LEADS;
      const current = DashboardAPI.getRow_(sheet, id, true, ctx);
      if (ctx) ctx.note = DashboardAPI.describe_('updateLead', p, ctx, current);

      // Validate a changed status against defaults and this user's custom statuses.
      // An unchanged status is allowed because lead statuses are shared.
      if (p.lead_status !== undefined) {
        const requestedStatus = Util.str(p.lead_status);
        const currentStatus = Util.str(current.lead_status);

        // Default statuses are accepted without reading the custom status sheet.
        if (requestedStatus !== currentStatus &&
            CONFIG.LEAD_STATUSES.indexOf(requestedStatus) === -1) {
          const customStatuses = DashboardAPI.listMyLeadStatuses_(email);

          if (customStatuses.indexOf(requestedStatus) === -1) {
            throw apiError_(
              'INVALID_INPUT',
              'You can only assign default statuses or your own custom statuses.'
            );
          }
        }
      }

      // Remarks, follow-up date and alert (FollowUps.js). Columns are added on first use.
      const followUp = (p.remarks !== undefined || p.follow_up_date !== undefined || p.alert_enabled !== undefined)
        ? FollowUps.fieldsFromRequest(p, current, email) : {};
      if (Object.keys(followUp).length) SheetsManager.addMissingColumns(sheet);
      if ((followUp.follow_up_date && followUp.follow_up_date !== FollowUps.dateOnly(current.follow_up_date)) || followUp.alert_enabled === 'TRUE') {
        // The hourly reminder job must exist for the email to go out.
        try { FollowUps.ensureTrigger(); } catch (err) { console.error('Reminder trigger not installed: ' + err.message); }
      }

      const merged = Object.assign({}, current);

      ['lead_status', 'phone', 'email'].forEach(function (f) {
        if (p[f] !== undefined) {
          merged[f] = Util.str(p[f]);
        }
      });

      // A social link the user found by hand (Instagram or Facebook only) is added to the existing ones.
      const social = {};
      if (p.add_social_link !== undefined && Util.str(p.add_social_link) !== '') {
        const url = DashboardAPI.socialUrl_(p.add_social_link);
        const links = Util.str(current.social_links).split(/[\s,;|]+/).filter(Boolean);
        if (links.indexOf(url) === -1) links.push(url);
        merged.social_links = links.join(' ');
        social.social_links = merged.social_links;
      }

      const scored = LeadScoring.rescoreRow(merged);

      const fields = Object.assign({
        lead_status: merged.lead_status,
        phone: scored.phone,
        email: scored.email,
        lead_priority: scored.lead_priority,
        last_updated: new Date(),
      }, followUp, social);
      // Working on a lead whose follow-up is due (a comment, a new status) finishes that follow-up.
      const autoDone = FollowUps.autoDone_(current, p, followUp, email);
      if (autoDone) fields.notification_status = autoDone;

      SheetsManager.updateRow(sheet, current._row, fields); // the row number is already known (inside the lock): no second search
      FollowUpLog.sync_(current, Object.assign({}, current, fields), email); // follow-up history (never throws)
      if (fields.lead_status !== Util.str(current.lead_status)) TeamActivity.bump_(); // the converted graph follows the new status at once
      // A follow-up date that is already due (today or earlier) is emailed now, not at the next hourly run.
      if (followUp.follow_up_date) FollowUps.sendNow_(Object.assign({}, current, fields));

      console.log('Lead ' + id + ' updated by ' + email);

      return DashboardAPI.clean_(Object.assign(merged, fields));
    });
  },

  /** Checks a profile link typed in by the user: only Instagram and Facebook addresses are accepted. */
  socialUrl_(value) {
    let url = Util.str(value).trim().split('#')[0];
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    url = url.replace(/^http:/i, 'https:');
    if (url.length > 200 || !/^https:\/\/([a-z0-9-]+\.)*(instagram\.com|facebook\.com|fb\.com)\/[A-Za-z0-9._~%\-\/?=&]+$/i.test(url)) {
      throw apiError_('INVALID_INPUT', 'Enter an Instagram or Facebook profile link, for example https://www.instagram.com/yourshop');
    }
    return url;
  },

  /**
   * Deletes the selected rows from the Qualified Leads sheet (params: business_ids, up to 200).
   * The business is also removed from the hidden Processed Index, so a later run can find it again
   * (otherwise it would be skipped as "already known"). Social profile rows are left alone.
   * Returns { deleted, not_found }.
   */
  deleteLeads_(p, email, ctx) {
    const ids = (Array.isArray(p.business_ids) ? p.business_ids : []).map(Util.str).filter(Boolean)
      .filter(function (id, i, all) { return all.indexOf(id) === i; });
    if (!ids.length) throw apiError_('INVALID_INPUT', 'Select at least one lead to delete.');
    if (ids.length > 200) throw apiError_('INVALID_INPUT', 'Delete up to 200 leads at a time.');

    return DashboardAPI.withLock_(function () {
      const name = CONFIG.SHEETS.LEADS;
      const wanted = {};
      ids.forEach(function (id) { wanted[id] = true; });
      // Read inside the lock so the row numbers are current.
      const hit = SheetsManager.readObjects(name).filter(function (r) { return wanted[Util.str(r.business_id)] && Users.owns(ctx, r); });
      const found = {};
      hit.forEach(function (r) { found[Util.str(r.business_id)] = true; });

      if (ctx) ctx.note = DashboardAPI.describe_('deleteLeads', p, ctx, hit);
      SheetsManager.deleteRows(name, hit.map(function (r) { return r._row; }));
      // Forget the businesses too, so they are not skipped as duplicates later.
      if (SheetsManager.getSpreadsheet().getSheetByName(CONFIG.SHEETS.INDEX)) {
        const gone = {};
        hit.forEach(function (r) { gone[Util.str(r.business_id)] = true; });
        const indexRows = SheetsManager.readObjects(CONFIG.SHEETS.INDEX)
          .filter(function (r) { return gone[Util.str(r.business_id)]; })
          .map(function (r) { return r._row; });
        SheetsManager.deleteRows(CONFIG.SHEETS.INDEX, indexRows);
      }
      FollowUpLog.cancelForLeads_(hit.map(function (r) { return r.business_id; }), email);
      console.log('Leads deleted by ' + email + ': ' + hit.length);
      return { deleted: hit.length, not_found: ids.filter(function (id) { return !found[id]; }) };
    });
  },

  /**
   * params: business_ids. Removes businesses from Review Required and With Websites (their review row and their
   * Processed Index row), so a later search can find them again. Qualified Leads are never touched.
   */
  deleteBusinesses_(p, email, ctx) {
    const ids = (Array.isArray(p.business_ids) ? p.business_ids : []).map(Util.str).filter(Boolean)
      .filter(function (id, i, all) { return all.indexOf(id) === i; });
    if (!ids.length) throw apiError_('INVALID_INPUT', 'Select at least one business to delete.');
    if (ids.length > 200) throw apiError_('INVALID_INPUT', 'Delete up to 200 businesses at a time.');

    return DashboardAPI.withLock_(function () {
      const wanted = {};
      ids.forEach(function (id) { wanted[id] = true; });
      // The same business can be in two users' files: rows are matched per file.
      const key = function (r) { return UserFiles.decode_(r._row).id + '|' + Util.str(r.business_id); };
      const keys = function (rows) { const out = {}; rows.forEach(function (r) { out[key(r)] = true; }); return out; };
      const chosen = function (name) {
        return SheetsManager.readObjects(name).filter(function (r) { return wanted[Util.str(r.business_id)]; });
      };

      const reviews = chosen(CONFIG.SHEETS.REVIEW).filter(function (r) { return Users.owns(ctx, r); });
      const reviewed = keys(reviews);
      const isLead = keys(chosen(CONFIG.SHEETS.LEADS));
      const myConfigs = Users.ownedConfigIds_(ctx);
      const index = chosen(CONFIG.SHEETS.INDEX).filter(function (r) {
        // A lead keeps its index row; otherwise only the caller's own searches and review items.
        return !isLead[key(r)] && (!myConfigs || myConfigs[Util.str(r.config_id)] || reviewed[key(r)]);
      });

      const rowNumbers = function (rows) { return rows.map(function (r) { return r._row; }); };
      SheetsManager.deleteRows(CONFIG.SHEETS.REVIEW, rowNumbers(reviews));
      SheetsManager.deleteRows(CONFIG.SHEETS.INDEX, rowNumbers(index));
      const gone = {};
      reviews.concat(index).forEach(function (r) { gone[Util.str(r.business_id)] = true; });
      console.log('Businesses deleted by ' + email + ': ' + Object.keys(gone).length);
      return { deleted: Object.keys(gone).length, not_found: ids.filter(function (id) { return !gone[id]; }) };
    });
  },

  /**
   * params: business_id, review_status, website_url (optional)
   *   CONFIRMED_NO_WEBSITE → moved to Qualified Leads
   *   HAS_WEBSITE / DISCARDED / PENDING → status updated in Review Required
   */
  updateReview_(p, email, ctx) {
    const id = Util.str(p.business_id);
    const status = Util.str(p.review_status);
    if (!id) throw apiError_('INVALID_INPUT', 'business_id is required.');
    if (CONFIG.REVIEW_STATUSES.indexOf(status) === -1) {
      throw apiError_('INVALID_INPUT', 'review_status must be one of: ' + CONFIG.REVIEW_STATUSES.join(', '));
    }

    return DashboardAPI.withLock_(function () {
      const S = CONFIG.WEBSITE_STATUS;
      const review = DashboardAPI.getRow_(CONFIG.SHEETS.REVIEW, id, true, ctx);
      const now = new Date();
      if (ctx) ctx.note = DashboardAPI.describe_('updateReview', p, ctx, review);

      if (status === 'CONFIRMED_NO_WEBSITE') {
        const scored = LeadScoring.rescoreRow(Object.assign({}, review, { website_status: S.NONE }));
        const lead = Object.assign({}, review, {
          website_url: '',
          website_status: S.NONE,
          lead_priority: scored.lead_priority,
          phone: scored.phone,
          email: scored.email,
          lead_status: 'NEW',
          last_updated: now,
          verification_notes: Util.str(review.verification_notes) + '; confirmed no website by ' + email,
        });
        SheetsManager.appendObjects(CONFIG.SHEETS.LEADS, [lead]);
        SheetsManager.deleteRow(CONFIG.SHEETS.REVIEW, review._row); // already found, under this lock
        SheetsManager.updateRowByKey(CONFIG.SHEETS.INDEX, 'business_id', id, { website_status: S.NONE, checked_at: now });
        return { moved_to: 'Qualified Leads', lead: DashboardAPI.clean_(lead) };
      }

      const fields = { review_status: status, last_updated: now };
      if (status === 'HAS_WEBSITE') {
        const url = BusinessDataProcessor.normalizeUrl(p.website_url);
        if (url) fields.website_url = url;
        SheetsManager.updateRowByKey(CONFIG.SHEETS.INDEX, 'business_id', id,
          { website_status: S.FOUND, website_url: url || review.website_url, checked_at: now });
      }
      SheetsManager.updateRow(CONFIG.SHEETS.REVIEW, review._row, fields);
      return { moved_to: '', review: DashboardAPI.clean_(Object.assign(review, fields)) };
    });
  },

  /** Same filters as listLeads; returns CSV text (max 5,000 rows). */
  exportCsv_(params, ctx) {
    const rows = DashboardAPI.filter_(
      Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LEADS)).map(DashboardAPI.clean_).map(DashboardAPI.withCategory_), params)
      .slice(0, 5000);
    const columns = CONFIG.SCHEMAS[CONFIG.SHEETS.LEADS].columns.filter(function (c) { return c !== 'owner_email' || !ctx || ctx.isAdmin; });
    const lines = [columns.join(',')].concat(rows.map(function (r) {
      return columns.map(function (c) {
        // Excel drops the leading 0 of a landline like "04842345678": write it as ="04842345678"
        const v = Util.str(r[c]);
        if (c === 'phone' && /^0\d+$/.test(v)) return '"=""' + v + '"""';
        return DashboardAPI.csvCell_(r[c]);
      }).join(',');
    }));
    return {
      filename: 'qualified-leads-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd') + '.csv',
      rowCount: rows.length,
      csv: '﻿' + lines.join('\r\n'), // BOM so Excel reads Malayalam/Hindi text correctly
    };
  },

  csvCell_(value) {
    let s = value === null || value === undefined ? '' : String(value);
    // Stop spreadsheet formula injection, but keep phone numbers like "9847012345, 04842345678" readable
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+\d\s(),-]+$/.test(s))) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  },

  /* ------------------------- search config ------------------------- */

  listConfigs_(ctx) {
    return ConfigurationManager.getAllConfigs().filter(function (c) { return Users.owns(ctx, { owner_email: c.ownerEmail }); }).map(function (c) {
      return {
        owner_email: c.ownerEmail,
        config_id: c.configId, business_category: c.category, target_city: c.city,
        target_district: c.district, target_state: c.state, country: c.country,
        search_keywords: c.keywords.join(', '), max_results: c.maxResults, enabled: c.enabled,
        last_executed: c.lastExecuted, next_execution: c.nextExecution, errors: c.errors,
        all_categories: c.allCategories, main_categories: c.mainCategories, subcategories: c.subcategories,
        radius_meters: c.radiusMeters || 0,
      };
    });
  },

  /**
   * Place picker: suggests cities, towns, neighbourhoods, districts and states
   * from OpenStreetMap (Geoapify Autocomplete, 1 credit per new search text;
   * repeated texts come from a 6-hour cache). Searches the whole world;
   * params: text, optional country_code (e.g. 'in') to limit it to one country.
   */
  searchPlaces_(p) {
    const text = Util.str(p.text).replace(/\s+/g, ' ').slice(0, 100);
    if (text.length < 2) return [];
    const cc = /^[a-z]{2}$/i.test(Util.str(p.country_code)) ? Util.str(p.country_code).toLowerCase() : '';
    const cache = CacheService.getScriptCache();
    const key = 'plcw_' + Util.hash(cc + '|' + text.toLowerCase());
    const cached = cache.get(key);
    if (cached) return JSON.parse(cached);

    const query = { text: text, format: 'json', limit: 10, lang: 'en' };
    if (cc) query.filter = 'countrycode:' + cc;
    const json = GeoapifyProvider.call_('/v1/geocode/autocomplete', query, 'Geoapify place search', 1);
    CreditTracker.add(1);

    const ALLOWED = ['city', 'suburb', 'district', 'county', 'state'];
    const seen = {};
    const places = ((json && json.results) || [])
      .filter(function (r) { return r.place_id && ALLOWED.indexOf(r.result_type) !== -1; })
      .map(DashboardAPI.placeOption_)
      .filter(function (o) {
        const k = o.label.toLowerCase();
        if (seen[k]) return false;
        seen[k] = true;
        return true;
      });

    cache.put(key, JSON.stringify(places), 21600);
    // Remember each suggestion by id, so saveConfig can trust the exact place later
    places.forEach(function (o) { cache.put('plcid_' + Util.hash(o.place_id), JSON.stringify(o), 21600); });
    return places;
  },

  /** One autocomplete result → the Search Config fields it fills in. */
  placeOption_(r) {
    const type = r.result_type;
    const district = Util.firstNonEmpty(r.county, r.state_district);
    const name = Util.firstNonEmpty(r.name, type === 'state' ? r.state : type === 'county' ? district : r.city);
    const option = {
      place_id: r.place_id, name: name, type: type,
      label: Util.firstNonEmpty(r.formatted, [name, district, r.state].filter(Boolean).join(', ')),
      target_city: '', target_district: '', target_state: Util.str(r.state),
      country: Util.firstNonEmpty(r.country, CONFIG.DEFAULT_COUNTRY),
      lat: Number(r.lat), lon: Number(r.lon),
      bbox: GeoapifyProvider.bbox_(r.bbox),
    };
    if (type === 'state') {
      option.target_state = Util.firstNonEmpty(r.state, name);
    } else if (type === 'county') {
      option.target_district = name;
    } else {
      // city, town, neighbourhood: searched as that place itself
      option.target_city = name;
      option.target_district = district === name ? '' : district;
    }
    return option;
  },

  /**
   * Makes the search use exactly the place picked in the dashboard: stores it
   * where GeoapifyProvider.resolveArea looks first (AREA_<hash of location>).
   * Only places that this server suggested in the last 6 hours are accepted.
   */
  pinPlace_(placeId, values) {
    const id = Util.str(placeId);
    if (!id) return false;
    const cached = CacheService.getScriptCache().get('plcid_' + Util.hash(id));
    if (!cached) return false;
    const o = JSON.parse(cached);
    const label = ConfigurationManager.normalize_(values).locationLabel;
    PropertiesService.getScriptProperties().setProperty('AREA_' + Util.hash(label.toLowerCase()), JSON.stringify({
      placeId: o.place_id, lat: o.lat, lon: o.lon, name: o.label, resultType: o.type, bbox: o.bbox || null,
    }));
    return true;
  },

  /**
   * Creates (no config_id) or updates (with config_id) a Search Config row.
   * Categories: main_categories / subcategories (ids or names; "All categories"
   * for everything), or a free-text business_category when both are empty.
   * radius_meters: empty or 0 searches the place's own boundary.
   */
  saveConfig_(p, ctx) {
    const selection = Categories.expand(p.main_categories, p.subcategories);
    if (selection.unknown.length) throw apiError_('INVALID_INPUT', 'Unknown categories: ' + selection.unknown.join(', '));
    const usingList = selection.subs.length > 0;
    const cells = usingList ? Categories.cells(selection) : { main_categories: '', subcategories: '' };
    const radius = Util.int(p.radius_meters, 0);
    if (radius && (radius < CONFIG.MIN_RADIUS_METERS || radius > CONFIG.MAX_RADIUS_METERS)) {
      throw apiError_('INVALID_INPUT', 'Radius must be between ' + CONFIG.MIN_RADIUS_METERS / 1000 + ' and ' +
        CONFIG.MAX_RADIUS_METERS / 1000 + ' km, or empty for the whole place.');
    }
    const values = {
      business_category: usingList ? Categories.label(selection) : Util.str(p.business_category),
      main_categories: cells.main_categories,
      subcategories: cells.subcategories,
      radius_meters: radius > 0 ? radius : '',
      target_city: Util.str(p.target_city),
      target_district: Util.str(p.target_district),
      target_state: Util.str(p.target_state),
      country: Util.str(p.country) || CONFIG.DEFAULT_COUNTRY,
      search_keywords: Util.str(p.search_keywords),
      max_results: Util.int(p.max_results, CONFIG.DEFAULT_MAX_RESULTS) >= CONFIG.ALL_RESULTS ? CONFIG.ALL_RESULTS
        : Math.min(Math.max(Util.int(p.max_results, CONFIG.DEFAULT_MAX_RESULTS), 1), CONFIG.MAX_RESULTS_LIMIT),
      enabled: Util.bool(p.enabled) ? 'TRUE' : 'FALSE',
    };
    const errors = ConfigurationManager.validate(ConfigurationManager.normalize_(values));
    if (errors.length) throw apiError_('INVALID_INPUT', errors.join('; '));
    if (p.place_id) DashboardAPI.pinPlace_(p.place_id, values);

    return DashboardAPI.withLock_(function () {
      const sheet = CONFIG.SHEETS.SEARCH_CONFIG;
      SheetsManager.addMissingColumns(sheet); // main_categories, subcategories, radius_meters
      let id = Util.str(p.config_id);
      if (id) {
        DashboardAPI.ownedConfig_(id, ctx);
        if (!SheetsManager.updateRowByKey(sheet, 'config_id', id, values)) {
          throw apiError_('NOT_FOUND', 'Search config not found: ' + id);
        }
      } else {
        id = Util.shortId('CFG');
        SheetsManager.appendObjects(sheet, [Object.assign({ config_id: id, owner_email: ctx ? ctx.email : '' }, values)]);
      }
      return DashboardAPI.listConfigs_(ctx).find(function (c) { return c.config_id === id; });
    });
  },

  /**
   * Live test of one main category for one saved search's place: every
   * subcategory is searched once in each source (small pages). Nothing is
   * written to the sheets. params: config_id, main_category (id).
   */
  testCategory_(p, ctx) {
    const config = ConfigurationManager.getConfigById(p.config_id);
    if (!config || !Users.owns(ctx, { owner_email: config.ownerEmail })) throw apiError_('NOT_FOUND', 'Search config not found: ' + Util.str(p.config_id));
    const mainId = Util.str(p.main_category);
    if (!CATEGORY_CATALOG.some(function (m) { return m.id === mainId; })) {
      throw apiError_('INVALID_INPUT', 'Unknown main category: ' + mainId);
    }
    const started = Date.now();
    const result = CategoryTester.run(config, mainId, started + 240 * 1000);
    result.seconds = Math.round((Date.now() - started) / 1000);
    result.credits_used_today = CreditTracker.used();
    result.overture_gb_this_month = Overture.enabled() ? Overture.Usage.usedGb() : null;
    return result;
  },

  deleteConfig_(p, ctx) {
    const id = Util.str(p.config_id);
    if (!id) throw apiError_('INVALID_INPUT', 'config_id is required.');
    return DashboardAPI.withLock_(function () {
      DashboardAPI.ownedConfig_(id, ctx);
      const rowNumber = SheetsManager.findRowNumber(CONFIG.SHEETS.SEARCH_CONFIG, 'config_id', id);
      if (rowNumber === -1) throw apiError_('NOT_FOUND', 'Search config not found: ' + id);
      SheetsManager.deleteRow(CONFIG.SHEETS.SEARCH_CONFIG, rowNumber);
      return { deleted: id };
    });
  },

  /* ------------------------- executions and settings ------------------------- */

  listExecutions_(p, ctx) {
    const limit = Math.min(Math.max(Util.int(p.limit, 50), 1), 500);
    return Users.scope(ctx, SheetsManager.readObjects(CONFIG.SHEETS.LOGS))
      .map(function (r) {
        const o = DashboardAPI.clean_(r);
        // Who ran the search: the live name of the owner (their e-mail if they are not in the Users sheet).
        o.run_by_name = o.owner_email ? Users.displayName_(o.owner_email, o.owner_email) : '';
        return o;
      })
      .sort(function (a, b) { return (Util.date(b.execution_start) || 0) - (Util.date(a.execution_start) || 0); })
      .slice(0, limit);
  },

  /**
   * clearExecutions: deletes the rows of the Execution Logs sheet only (leads, review
   * items, searches and settings are not touched). Refused while a run is working;
   * the row of a paused job is kept so the job can finish and update it.
   */
  clearExecutions_(email) {
    return DashboardAPI.withLock_(function () {
        if (Runner.running_()) throw apiError_('BUSY', 'A run is working right now. Try again when it has finished.');
        const name = CONFIG.SHEETS.LOGS;
        const keepIds = Runner.jobs_().map(function (j) { return j.executionId; });
        const rows = SheetsManager.readObjects(name);
        const remove = rows.filter(function (r) { return keepIds.indexOf(Util.str(r.execution_id)) === -1; })
          .map(function (r) { return r._row; })
          .sort(function (a, b) { return b - a; });
        // Delete bottom-up in blocks of neighbouring rows.
        const sheet = SheetsManager.getSheet(name);
        let i = 0;
        while (i < remove.length) {
          let j = i;
          while (j + 1 < remove.length && remove[j + 1] === remove[j] - 1) j++;
          sheet.deleteRows(remove[j], j - i + 1);
          i = j + 1;
        }
        console.log('Execution history cleared by ' + email + ': ' + remove.length + ' rows');
        return { deleted: remove.length, kept: rows.length - remove.length };
    });
  },

  getSettings_(ctx) {
    if (ctx && !ctx.isAdmin) {
      // System settings are administrators' only. A user gets just the state of the run queue.
      return { schedule: '', schedules: [], daily_credit_budget: 0, batch_size: 0, search_radius_meters: 0, automation: DashboardAPI.automationSummary_(ctx) };
    }
    // Repairs a missing, duplicated or out-of-date schedule trigger.
    try { Scheduler.ensureInstalled(); } catch (err) { console.error('Schedule trigger check failed: ' + err.message); }
    return {
      schedule: Settings.get(CONFIG.PROPS.SCHEDULE),
      schedules: Object.keys(CONFIG.SCHEDULES),
      daily_credit_budget: Settings.getNumber(CONFIG.PROPS.DAILY_CREDIT_BUDGET, 2500),
      batch_size: Settings.getNumber(CONFIG.PROPS.BATCH_SIZE, 20),
      search_radius_meters: Settings.getNumber(CONFIG.PROPS.SEARCH_RADIUS_METERS, 10000),
      automation: DashboardAPI.automationSummary_(ctx),
    };
  },

  /** Only these settings can be changed from the dashboard. Secrets never can. */
  updateSettings_(p) {
    const changes = {};
    if (p.schedule !== undefined) {
      if (!CONFIG.SCHEDULES[p.schedule]) throw apiError_('INVALID_INPUT', 'schedule must be one of: ' + Object.keys(CONFIG.SCHEDULES).join(', '));
      changes[CONFIG.PROPS.SCHEDULE] = p.schedule;
    }
    const numeric = [
      ['daily_credit_budget', CONFIG.PROPS.DAILY_CREDIT_BUDGET, 10, 3000],
      ['batch_size', CONFIG.PROPS.BATCH_SIZE, 5, 100],
      ['search_radius_meters', CONFIG.PROPS.SEARCH_RADIUS_METERS, 1000, 50000],
    ];
    numeric.forEach(function (n) {
      if (p[n[0]] === undefined) return;
      const value = Util.int(p[n[0]], NaN);
      if (!(value >= n[2] && value <= n[3])) throw apiError_('INVALID_INPUT', n[0] + ' must be between ' + n[2] + ' and ' + n[3] + '.');
      changes[n[1]] = String(value);
    });
    const oldSchedule = Settings.get(CONFIG.PROPS.SCHEDULE);
    Object.keys(changes).forEach(function (k) { Settings.set(k, changes[k]); });
    if (changes[CONFIG.PROPS.SCHEDULE]) {
      if (Settings.getBoolean(CONFIG.PROPS.AUTOMATION_ENABLED)) Scheduler.install();
      // A shorter schedule: searches planned under the old one are brought forward.
      if (changes[CONFIG.PROPS.SCHEDULE] !== oldSchedule) ConfigurationManager.capNextExecution(new Date());
    }
    return DashboardAPI.getSettings_();
  },

  /** Starts a run in the background (a web request cannot wait 4.5 minutes). */
  queueRun_(p, ctx) {
    // Optional config_id: run exactly that search (the one set up in the Overview filter).
    const targetId = Util.str((p || {}).config_id);
    // With companies on, "run whatever is due" would run every company's searches in the background, so name one.
    if (!targetId && Tenant.current_ !== null) throw apiError_('INVALID_INPUT', 'Choose which search to run.');
    // A user can only start one of their own searches; "run whatever is due" is for administrators.
    if (!targetId && ctx && !ctx.isAdmin) throw apiError_('INVALID_INPUT', 'Choose which of your searches to run.');
    const config = targetId ? DashboardAPI.ownedConfig_(targetId, ctx) : null;
    // Each user has their own run slot (Runner.slotOf_): one search running and one waiting.
    const slot = Runner.slotOf_(config);
    const before = WriteLock.run(function () {
      const state = Runner.slot_(slot);
      // A waiting search counts only while something will still come for it; a leftover one is replaced.
      state.coming = state.leased || Boolean(state.job) ||
        ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'runManualFromDashboard'; });
      if (!state.coming) state.target = null;
      if (targetId) {
        if (Tenant.current_ !== null && state.target && state.target !== targetId) throw apiError_('BUSY', 'Another search is waiting to start. Try again in a minute.');
        Runner.setTarget_(slot, targetId);
      } else {
        PropertiesService.getScriptProperties().setProperty(RUN_ANY_PROPERTY, '1');
      }
      return state;
    }, 10000);
    if (targetId ? before.target === targetId : before.coming && !before.leased && !before.job) return { queued: true, message: 'A run is already queued.' };
    const behind = Boolean(before.job && (before.leased || before.job.configId !== targetId));
    // A run working in this slot takes the waiting search over when it ends; otherwise a trigger is made for it.
    if (!before.leased) {
      Scheduler.wake_();
      // Google starts that trigger only after about a minute. Meanwhile work for a few seconds right here, so the
      // first leads show up at once; the queued run carries on from where this stops. Never fails the request.
      try { Runner.run({ source: 'manual', quickSeconds: 5, slot: slot, force: !targetId }); } catch (err) { console.warn('Quick start skipped: ' + err.message); }
    }
    return { queued: true, message: behind || before.leased ? 'A search is already running. Yours starts when it finishes.' : 'Run started: first results appear in a few seconds, the rest follows in the background.' };
  },

  /**
   * The run this caller sees: their own, and for an administrator otherwise any run of their company.
   * { slot, job, target }: job / target are null when there is none, or it is not the caller's to see.
   */
  runView_(ctx) {
    const slots = Runner.slots_();
    const own = Companies.enabled() && ctx ? ctx.email : SHARED_SLOT;
    const visible = function (configId) {
      const config = configId ? ConfigurationManager.getConfigById(configId) : null;
      return Boolean(config && (!ctx || ctx.isAdmin || config.ownerEmail === ctx.email));
    };
    const view = function (key) {
      const s = slots[key] || {};
      return {
        slot: key,
        job: s.job && visible(s.job.configId) ? s.job : null,
        target: visible(s.target) ? s.target : null,
      };
    };
    const mine = view(own);
    if (mine.job || mine.target) return mine;
    const others = Object.keys(slots).map(view).filter(function (v) { return v.job || v.target; })
      .sort(function (a, b) { return (a.job ? a.job.startedAt : Infinity) - (b.job ? b.job.startedAt : Infinity); });
    return others[0] || mine;
  },

  automationSummary_(ctx) {
    const s = Scheduler.status();
    const view = DashboardAPI.runView_(ctx);
    const job = view.job ? {
      execution_id: view.job.executionId,
      config_id: view.job.configId,
      processed_so_far: view.job.counters.total_processed,
      note: view.job.note || '',
    } : null;
    const queued = Boolean(view.target);
    if (Users.ownedConfigIds_(ctx)) {
      // A user does not see schedules, quotas or other people's runs.
      return {
        enabled: s.automationEnabled, schedule: '', installed_schedule: '', scheduled_triggers: 0, queued: queued, triggers: [], credits_used_today: 0,
        job_in_progress: job,
      };
    }
    return {
      enabled: s.automationEnabled,
      schedule: s.schedule,
      installed_schedule: s.installedSchedule,
      scheduled_triggers: s.scheduledTriggers,
      queued: queued || Boolean(PropertiesService.getScriptProperties().getProperty(RUN_ANY_PROPERTY)),
      triggers: s.triggers,
      credits_used_today: s.creditsUsedToday,
      job_in_progress: job,
    };
  },

  /* ------------------------- helpers ------------------------- */

  /** The search config, or NOT_FOUND when it does not exist or belongs to someone else. */
  ownedConfig_(configId, ctx) {
    const config = ConfigurationManager.getConfigById(configId);
    if (!config || !Users.owns(ctx, { owner_email: config.ownerEmail })) throw apiError_('NOT_FOUND', 'Search config not found: ' + Util.str(configId));
    return config;
  },

  /** A user may stop only a search of their own. Administrators may stop any of their company. Returns what to stop. */
  assertCanStop_(ctx) {
    const view = DashboardAPI.runView_(ctx);
    if (view.job || view.target) return view;
    if (ctx && !ctx.isAdmin) {
      // A run that has only just started (last 15 minutes, like the Overview's Running count) has no saved job yet.
      const liveSince = Date.now() - 15 * 60 * 1000;
      const runningMine = SheetsManager.readObjects(CONFIG.SHEETS.LOGS).some(function (l) {
        const started = Util.date(l.execution_start);
        return Util.str(l.execution_status) === CONFIG.EXECUTION_STATUS.RUNNING && Util.str(l.owner_email).toLowerCase() === ctx.email &&
          Boolean(started && started.getTime() >= liveSince);
      });
      if (!runningMine) throw apiError_('FORBIDDEN', 'You can only stop your own searches.');
    } else if (ctx && Tenant.current_ !== null) {
      const slots = Runner.slots_();
      if (Object.keys(slots).some(function (k) { return slots[k].job || slots[k].target; })) throw apiError_('FORBIDDEN', 'You can only stop your own searches.');
    }
    return view;
  },

  /** A user may read the social profiles only of a lead or review item they own. */
  assertOwnsBusiness_(p, ctx) {
    if (!ctx || ctx.isAdmin) return;
    const id = Util.str((p || {}).business_id);
    if (!id) throw apiError_('FORBIDDEN', 'You do not have permission to do that.');
    const found = [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW].some(function (name) {
      return SheetsManager.readObjects(name).some(function (r) { return Util.str(r.business_id) === id && Users.owns(ctx, r); });
    });
    if (!found) throw apiError_('NOT_FOUND', 'Business not found: ' + id);
  },

  /** Serialises a sheet row for JSON: drops _row, dates become ISO text. */
  clean_(row) {
    const out = {};
    Object.keys(row).forEach(function (k) {
      if (k === '_row') return;
      const v = row[k];
      // Date-only fields stay yyyy-MM-dd (an ISO time would shift the day across time zones).
      if (DATE_ONLY_FIELDS.indexOf(k) !== -1) { out[k] = FollowUps.dateOnly(v); return; }
      if (k === 'alert_enabled') { out[k] = FollowUps.alertOn(v) && Boolean(FollowUps.dateOnly(row.follow_up_date)); return; }
      out[k] = v instanceof Date ? v.toISOString() : v;
    });
    if (out.discovered_by_email) out.discovered_by_name = Users.displayName_(out.discovered_by_email, out.discovered_by_name);
    return out;
  },

  /** Dashboard edits and the runs' writes share one lock (WriteLock). */
  withLock_(fn) {
    return WriteLock.run(function () {
      const outer = Companies.live_;
      if (!outer) { Companies.live_ = true; Companies.memo_ = null; }   // a change works on the sheet as it is now
      if (Settings.memo_) Settings.memo_ = {};
      try {
        return fn();
      } finally {
        Companies.live_ = outer;
      }
    }, 10000);
  },

  fail_(code, message) {
    return { ok: false, error: { code: code, message: message } };
  },

  json_(obj) {
    return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
  },
};
