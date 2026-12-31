/**
 * Users.js
 * ---------------------------------------------------------------
 * Roles, permissions and data ownership for the dashboard.
 *
 * Passwords.js signs people in (Auth.verify checks the token on every request). This file decides what
 * the verified account may do. Nothing here trusts a role, email or permission sent by the browser.
 *
 *   Roles        ADMIN (every permission, can manage users) | USER (only the permissions it was given)
 *   Users sheet  one row per account: role, status (ACTIVE | INACTIVE), permissions
 *   First admin  Script Property ADMIN_EMAILS (comma-separated). Used only while no active
 *                administrator exists, or to create the row of a listed account the first time it signs in.
 *   Old accounts Emails in ALLOWED_EMAILS that have no Users row become USER (never ADMIN) the first time they sign in.
 *   Ownership    Qualified Leads, Review Required, Search Config and Execution Logs have an owner_email
 *                column. A USER only sees and changes rows they own; ADMIN sees all. Blank owner =
 *                not assigned yet: administrators only (see assignUnownedTo / the assignOwner action).
 *
 * The check lives in one place: DashboardAPI.handle() calls Users.resolve() and Users.authorize()
 * before any action runs. Every action must be listed in ACTION_PERMISSIONS or it is refused.
 */

// SUPER_ADMIN: the parent company (CREZTIO). ADMIN and USER are company roles (see Companies.js: the real role in a workspace comes from the membership).
const ROLE = Object.freeze({ SUPER_ADMIN: 'SUPER_ADMIN', ADMIN: 'ADMIN', USER: 'USER' });
const ACCOUNT_STATUS = Object.freeze({ ACTIVE: 'ACTIVE', INACTIVE: 'INACTIVE' });

const PERMISSIONS = Object.freeze([
  'VIEW_OVERVIEW', 'SEARCH_LEADS', 'VIEW_LEADS', 'EDIT_LEADS', 'MANAGE_STATUSES', 'MANAGE_FILTERS',
  'MANAGE_SEARCH_CONFIG', 'RUN_AUTOMATION', 'VIEW_EXECUTION_HISTORY', 'ACCESS_WHATSAPP',
  'MANAGE_USERS', 'MANAGE_GLOBAL_SETTINGS',
]);

/** What a new USER gets unless the administrator chooses otherwise. No shared-inbox, user-management or system settings. */
const USER_DEFAULT_PERMISSIONS = Object.freeze([
  'VIEW_OVERVIEW', 'SEARCH_LEADS', 'VIEW_LEADS', 'EDIT_LEADS', 'MANAGE_STATUSES', 'MANAGE_FILTERS',
  'MANAGE_SEARCH_CONFIG', 'RUN_AUTOMATION',
]);

/**
 * Permission needed for every dashboard action. null = any active account; a list = any one of them.
 * An action missing here is refused (so a new action can never be reached by accident).
 */
const ACTION_PERMISSIONS = Object.freeze({
  whoami: null,
  getCurrentUser: null,
  getSessionContext: null,
  // Any signed-in account: Support.js limits each one to its own conversation (the desk sees all)
  listSupportMessages: null, sendSupportMessage: null, markSupportRead: null,
  // Parent company only (Companies.PARENT_ACTIONS: the SUPER_ADMIN check is in Companies.checkScope_)
  listCompanies: null, getCompany: null, createCompany: null, updateCompany: null, updateCompanyStatus: null,
  getParentOverview: null, getParentPerformance: null, getCompanyDetail: null, listActivities: null,
  getOverview: 'VIEW_OVERVIEW',
  listLeads: 'VIEW_LEADS', getLead: 'VIEW_LEADS', exportLeadsCsv: 'VIEW_LEADS',
  listReview: 'VIEW_LEADS', listWebsites: 'VIEW_LEADS',
  updateLead: 'EDIT_LEADS', deleteLeads: 'EDIT_LEADS', updateReview: 'EDIT_LEADS', deleteBusinesses: 'EDIT_LEADS',
  listFollowUps: 'VIEW_LEADS', setFollowUpNotification: 'EDIT_LEADS',
  getNotificationSettings: null, updateNotificationSettings: null,
  listMyLeadStatuses: null, addMyLeadStatus: 'MANAGE_STATUSES', deleteMyLeadStatus: 'MANAGE_STATUSES',
  listSavedFilters: null, saveSavedFilter: 'MANAGE_FILTERS', deleteSavedFilter: 'MANAGE_FILTERS',
  listCategories: null,
  listConfigs: 'SEARCH_LEADS', searchPlaces: 'SEARCH_LEADS', testCategory: 'SEARCH_LEADS',
  saveConfig: 'MANAGE_SEARCH_CONFIG', deleteConfig: 'MANAGE_SEARCH_CONFIG',
  runNow: 'RUN_AUTOMATION', stopRun: 'RUN_AUTOMATION',
  getSettings: ['RUN_AUTOMATION', 'MANAGE_GLOBAL_SETTINGS', 'SEARCH_LEADS', 'VIEW_OVERVIEW'],
  updateSettings: 'MANAGE_GLOBAL_SETTINGS', startAutomation: 'MANAGE_GLOBAL_SETTINGS', stopAutomation: 'MANAGE_GLOBAL_SETTINGS',
  listExecutions: 'VIEW_EXECUTION_HISTORY', clearExecutions: 'MANAGE_GLOBAL_SETTINGS',
  // WhatsApp Business inbox: one shared business number, so this permission shows every chat on it.
  waStatus: 'ACCESS_WHATSAPP', waConversations: 'ACCESS_WHATSAPP', waMessages: 'ACCESS_WHATSAPP', waSend: 'ACCESS_WHATSAPP',
  waTemplates: 'ACCESS_WHATSAPP', waTemplateStatuses: 'ACCESS_WHATSAPP', waLeadSearch: 'ACCESS_WHATSAPP',
  waLeadsForNumber: 'ACCESS_WHATSAPP', waLinkLead: 'ACCESS_WHATSAPP', waLeadActivity: 'ACCESS_WHATSAPP',
  waConsentGet: 'ACCESS_WHATSAPP', waConsentSet: 'ACCESS_WHATSAPP', waLocalTemplates: 'ACCESS_WHATSAPP',
  waConfigStatus: ['ACCESS_WHATSAPP', 'MANAGE_GLOBAL_SETTINGS'],
  waCreateTemplate: 'MANAGE_GLOBAL_SETTINGS', waTestConnection: 'MANAGE_GLOBAL_SETTINGS', waSaveLocalTemplate: 'MANAGE_GLOBAL_SETTINGS',
  waDeleteLocalTemplate: 'MANAGE_GLOBAL_SETTINGS', waImport: 'MANAGE_GLOBAL_SETTINGS',
  // User management
  listUsers: 'MANAGE_USERS', createUser: 'MANAGE_USERS', updateUser: 'MANAGE_USERS', changeUserRole: 'MANAGE_USERS',
  updateUserPermissions: 'MANAGE_USERS', deactivateUser: 'MANAGE_USERS', activateUser: 'MANAGE_USERS', assignOwner: 'MANAGE_USERS',
  getAdminSummary: 'MANAGE_USERS',
  getDailyLeadGeneration: 'VIEW_OVERVIEW', getTeamActivityFeed: 'MANAGE_USERS',
  getAdminTeamActivity: 'MANAGE_USERS', getUserDiscoveryDetails: 'MANAGE_USERS', getUserActivityDetails: 'MANAGE_USERS',
  getLeadDiscoveryAnalytics: 'MANAGE_USERS', getUserDiscoveryAnalytics: 'MANAGE_USERS', getLeadDiscoveryTrend: 'MANAGE_USERS',
  getTeamContributionAnalytics: 'MANAGE_USERS', getLeadQualityAnalytics: 'MANAGE_USERS', getTeamLeaderboard: 'MANAGE_USERS', getDiscoveryFollowUpComparison: 'MANAGE_USERS',
  getAdminFollowUpOverview: 'MANAGE_USERS', listAdminFollowUps: 'MANAGE_USERS', getMissedFollowUps: 'MANAGE_USERS',
  getUserFollowUpPerformance: 'MANAGE_USERS', getAdminFollowUpAlerts: 'MANAGE_USERS',
  createFollowUp: 'EDIT_LEADS', updateFollowUp: 'EDIT_LEADS', rescheduleFollowUp: 'EDIT_LEADS', cancelFollowUp: 'EDIT_LEADS', completeFollowUp: 'EDIT_LEADS',
});

const Users = {
  CACHE_KEY: 'blf_users_v1',

  /** Sheets that carry an owner_email column (a function, so file load order does not matter). */
  ownedSheets_() { return [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW, CONFIG.SHEETS.SEARCH_CONFIG, CONFIG.SHEETS.LOGS]; },

  /* ------------------------- access context ------------------------- */

  /** What an action receives as its third argument. Built only from a stored account, never from the request. */
  makeCtx_(rec) {
    const isAdmin = rec.role === ROLE.ADMIN || rec.role === ROLE.SUPER_ADMIN;
    const granted = isAdmin ? PERMISSIONS.slice() : rec.permissions.slice();
    return {
      userId: rec.userId, email: rec.email, name: rec.name, role: rec.role, isAdmin: isAdmin,
      permissions: granted,
      has: function (permission) { return granted.indexOf(permission) !== -1; },
    };
  },

  /** For the public webhook / worker secret: no dashboard account, no permissions. */
  noAccess_(email) {
    return { userId: '', email: Util.str(email).toLowerCase(), name: '', role: '', isAdmin: false, permissions: [], has: function () { return false; } };
  },

  /** Used by unit tests and editor helpers: an administrator context for an email. */
  adminCtx_(email) {
    return Users.makeCtx_({ userId: '', email: Util.str(email).toLowerCase(), name: '', role: ROLE.ADMIN, permissions: [] });
  },

  /* ------------------------- Users sheet ------------------------- */

  sheetExists_() {
    const sheet = SheetsManager.getSpreadsheet().getSheetByName(CONFIG.SHEETS.USERS);
    return Boolean(sheet && sheet.getLastColumn() > 0);
  },

  /** Creates the Users sheet (or adds missing headers). Never deletes data. */
  ensureSheet_() {
    const name = CONFIG.SHEETS.USERS;
    if (Users.sheetExists_()) { SheetsManager.addMissingColumns(name); return; }
    SheetsManager.ensureSheet_(SheetsManager.getSpreadsheet(), name, CONFIG.SCHEMAS[name]);
  },

  parsePermissions_(value) {
    const list = Array.isArray(value) ? value : Util.str(value).split(/[,\s;|]+/);
    return list.map(function (s) { return Util.str(s).trim().toUpperCase(); })
      .filter(function (s, i, all) { return s && PERMISSIONS.indexOf(s) !== -1 && all.indexOf(s) === i; });
  },

  iso_(v) { return v instanceof Date ? v.toISOString() : Util.str(v); },

  toRecord_(row) {
    const raw = Util.str(row.role).toUpperCase();
    const role = raw === ROLE.SUPER_ADMIN ? ROLE.SUPER_ADMIN : raw === ROLE.ADMIN ? ROLE.ADMIN : ROLE.USER;
    return {
      userId: Util.str(row.user_id),
      name: Util.str(row.full_name),
      email: Util.str(row.email).toLowerCase(),
      role: role,
      status: Util.str(row.account_status).toUpperCase() === ACCOUNT_STATUS.ACTIVE ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.INACTIVE,
      permissions: Users.parsePermissions_(row.permissions),
      createdAt: Users.iso_(row.created_at),
      updatedAt: Users.iso_(row.updated_at),
      lastLogin: Users.iso_(row.last_login),
      sub: Util.str(row.google_sub),
    };
  },

  /** All accounts. Cached for a few minutes and cleared on every change, so each request does not read the sheet. */
  table_() {
    if (Users.memo_) return Users.memo_.slice();
    const cache = CacheService.getScriptCache();
    const hit = cache.get(Users.CACHE_KEY);
    if (hit) { try { Users.memo_ = JSON.parse(hit); return Users.memo_.slice(); } catch (err) { /* read the sheet instead */ } }
    const rows = Users.sheetExists_() ? SheetsManager.readObjects(CONFIG.SHEETS.USERS).map(Users.toRecord_).filter(function (r) { return r.email; }) : [];
    try { cache.put(Users.CACHE_KEY, JSON.stringify(rows), 300); } catch (err) { /* too large: just not cached */ }
    Users.memo_ = rows;
    return rows.slice();
  },

  /** The accounts as read by this request (cleared with the cache). */
  memo_: null,
  invalidate_() { Users.names_ = null; Users.memo_ = null; try { CacheService.getScriptCache().remove(Users.CACHE_KEY); } catch (err) { /* ignore */ } },

  /** The name currently on the account, so a rename shows everywhere. Falls back to the stored copy, then the email's first part. */
  displayName_(email, fallback) {
    const e = Util.str(email).toLowerCase();
    if (!Users.names_) {
      Users.names_ = {};
      try { Users.table_().forEach(function (r) { if (r.name) Users.names_[r.email] = r.name; }); } catch (err) { /* keep the stored copies */ }
    }
    return (e && Users.names_[e]) || Util.str(fallback) || (e ? e.split('@')[0] : '');
  },

  /** Rewrites the copies of a name saved on rows (discoverer on leads and review items, people on follow-up activity). */
  propagateName_(email, name) {
    const e = Util.str(email).toLowerCase();
    const jobs = [[CONFIG.SHEETS.LEADS, [['discovered_by_email', 'discovered_by_name']]], [CONFIG.SHEETS.REVIEW, [['discovered_by_email', 'discovered_by_name']]]];
    if (CONFIG.SHEETS.FOLLOW_UPS) jobs.push([CONFIG.SHEETS.FOLLOW_UPS, ['created_by', 'assigned_to', 'completed_by', 'discovered_by'].map(function (k) { return [k + '_email', k + '_name']; })]);
    jobs.forEach(function (job) {
      const files = UserFiles.routes_(job[0]) ? Companies.memberships_().map(function (m) { return m.spreadsheetId; }).filter(Boolean) : [];
      [''].concat(files).forEach(function (fileId) { try {
        const sheet = (fileId ? UserFiles.spreadsheet_(fileId) : SheetsManager.getSpreadsheet()).getSheetByName(job[0]);
        if (!sheet || sheet.getLastRow() < 2) return;
        const n = sheet.getLastRow() - 1;
        const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return Util.str(h); });
        job[1].forEach(function (pair) {
          const ec = head.indexOf(pair[0]) + 1, nc = head.indexOf(pair[1]) + 1;
          if (!ec || !nc) return;
          const emails = sheet.getRange(2, ec, n, 1).getValues(), names = sheet.getRange(2, nc, n, 1).getValues();
          let changed = false;
          for (let i = 0; i < n; i++) {
            if (Util.str(emails[i][0]).toLowerCase() === e && Util.str(names[i][0]) !== name) { names[i][0] = name; changed = true; }
          }
          if (changed) sheet.getRange(2, nc, n, 1).setValues(names);
        });
      } catch (err) { console.warn('Could not update the name on ' + job[0] + ': ' + err.message); } });
    });
    try { TeamActivity.bump_(); } catch (err) { /* ignore */ }
  },

  /** The selected company id while a company request runs, otherwise '' (legacy mode, parent, background code). */
  scope_() { const t = Tenant.current_; return t && t !== NO_COMPANY ? t : ''; },

  /** Company membership of an email in the selected company, or null. */
  member_(email) {
    const id = Users.scope_(), e = Util.str(email).toLowerCase();
    if (!id) return null;
    return Companies.memberships_().filter(function (m) { return m.companyId === id && m.email === e; })[0] || null;
  },

  /** Accounts the caller may see: everyone in legacy mode, otherwise only members of the selected company (role and status are the membership's). */
  people_() {
    const rows = Users.table_();
    if (Tenant.current_ === null) return rows;
    const id = Users.scope_();
    if (!id) return [];
    const mine = {};
    Companies.memberships_().forEach(function (m) { if (m.companyId === id) mine[m.email] = m; });
    return rows.filter(function (r) { return mine[r.email]; }).map(function (r) {
      const m = mine[r.email];
      return Object.assign({}, r, { role: m.role === COMPANY_ROLE.ADMIN ? ROLE.ADMIN : ROLE.USER, permissions: m.permissions, status: m.status === 'ACTIVE' ? r.status : ACCOUNT_STATUS.INACTIVE });
    });
  },

  byEmail_(email) {
    const e = Util.str(email).toLowerCase();
    return Users.table_().filter(function (r) { return r.email === e; })[0] || null;
  },

  activeAdminCount_(exceptEmail) {
    const skip = Util.str(exceptEmail).toLowerCase();
    return Users.people_().filter(function (r) { return r.role === ROLE.ADMIN && r.status === ACCOUNT_STATUS.ACTIVE && r.email !== skip; }).length;
  },

  /** Every email that may sign in: active accounts, plus the old allowlist and the initial administrators. Used by reminder emails. */
  allowedEmails() {
    const set = {};
    Users.table_().forEach(function (r) { if (r.status === ACCOUNT_STATUS.ACTIVE) set[r.email] = true; });
    Settings.getList(CONFIG.PROPS.ALLOWED_EMAILS).concat(Settings.getList(CONFIG.PROPS.ADMIN_EMAILS)).forEach(function (e) {
      const rec = Users.byEmail_(e);
      if (!rec || rec.status === ACCOUNT_STATUS.ACTIVE) set[e] = true; // an account switched off in the sheet stays off
    });
    return Object.keys(set);
  },

  /* ------------------------- who is this? ------------------------- */

  /**
   * Turns a verified Google identity ({ email, name, sub }) into an access context, or throws.
   * Errors: FORBIDDEN (account not approved, or inactive). Creates the row of an approved account on first sign-in.
   */
  resolve(identity, requestedCompany, actAs) {
    const email = Util.str(identity.email).toLowerCase();
    const sub = Util.str(identity.sub);
    let rec = Users.byEmail_(email);

    if (!rec) {
      const initialAdmin = Settings.getList(CONFIG.PROPS.ADMIN_EMAILS).indexOf(email) !== -1;
      const legacy = Settings.getList(CONFIG.PROPS.ALLOWED_EMAILS).indexOf(email) !== -1;
      if (!initialAdmin && !legacy) {
        throw Users.denied_('NOT_APPROVED', 'This account has not been approved to use this dashboard. Ask an administrator to add you.');
      }
      rec = Users.createFirstSignIn_(email, Util.str(identity.name), sub, initialAdmin ? ROLE.ADMIN : ROLE.USER);
    } else if (rec.role === ROLE.USER && rec.status === ACCOUNT_STATUS.ACTIVE &&
               Settings.getList(CONFIG.PROPS.ADMIN_EMAILS).indexOf(email) !== -1 && Users.activeAdminCount_('') === 0) {
      // Recovery: an initial administrator is made an administrator again when the sheet has none left.
      rec = Users.setFields_(email, { role: ROLE.ADMIN, permissions: '' }) || rec;
    }

    // Accounts added by the migration (or without a name) take the name Google gives.
    if (!rec.name && Util.str(identity.name)) rec = Users.setFields_(email, { full_name: Util.str(identity.name).slice(0, 80) }) || rec;
    if (rec.status !== ACCOUNT_STATUS.ACTIVE) {
      throw Users.denied_('ACCOUNT_INACTIVE', 'This account has been deactivated. Ask an administrator to turn it back on.');
    }
    // Bind the account to the Google subject id the first time, then refuse a different Google account using the same email.
    if (sub && !rec.sub) rec = Users.setFields_(email, { google_sub: sub }) || rec;
    else if (sub && rec.sub && rec.sub !== sub) {
      throw Users.denied_('FORBIDDEN', 'This Google account does not match the approved account for that email.');
    }
    return Companies.attach_(Users.makeCtx_(rec), rec, requestedCompany, actAs);
  },

  denied_(code, message) { return apiError_(code, message); },

  createFirstSignIn_(email, name, sub, role) {
    return DashboardAPI.withLock_(function () {
      Users.ensureSheet_();
      Users.invalidate_();
      const existing = SheetsManager.readObjects(CONFIG.SHEETS.USERS).filter(function (r) { return Util.str(r.email).toLowerCase() === email; })[0];
      if (existing) return Users.toRecord_(existing);
      const now = new Date();
      SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
        user_id: Util.shortId('USR'), full_name: name, email: email, role: role, account_status: ACCOUNT_STATUS.ACTIVE,
        permissions: role === ROLE.ADMIN ? '' : USER_DEFAULT_PERMISSIONS.join(','), created_at: now, updated_at: now, last_login: '', google_sub: sub,
      }]);
      Users.invalidate_();
      return Users.byEmail_(email);
    });
  },

  /** Updates one account's cells (fields use sheet column names). Returns the new record. Caller holds the lock for multi-step changes. */
  setFields_(email, fields) {
    const row = SheetsManager.readObjects(CONFIG.SHEETS.USERS).filter(function (r) { return Util.str(r.email).toLowerCase() === email; })[0];
    if (!row) return null;
    SheetsManager.updateRow(CONFIG.SHEETS.USERS, row._row, Object.assign({}, fields, { updated_at: new Date() }));
    Users.invalidate_();
    return Users.byEmail_(email);
  },

  /** Checks that the account may run the action. Throws FORBIDDEN. */
  authorize(action, ctx) {
    if (!Object.prototype.hasOwnProperty.call(ACTION_PERMISSIONS, action)) {
      throw apiError_('FORBIDDEN', 'This action is not available.');
    }
    // The company check comes first, so an account that has not chosen a workspace is told so (and nothing else about the action).
    Companies.checkScope_(action, ctx);
    const need = ACTION_PERMISSIONS[action];
    if (need === null) return;
    const anyOf = Array.isArray(need) ? need : [need];
    if (!anyOf.some(function (p) { return ctx.has(p); })) {
      throw apiError_('FORBIDDEN', 'You do not have permission to do that.');
    }
  },

  /* ------------------------- data ownership ------------------------- */

  /** True when this account may see or change the row. Administrators: always. Others: only rows that carry their email. */
  owns(ctx, row) {
    if (!ctx) return true; // internal call (editor test helpers): the API always passes a context
    return Boolean(ctx.isAdmin || (ctx.email && Util.str(row && row.owner_email).toLowerCase() === ctx.email));
  },

  scope(ctx, rows) {
    if (!ctx || ctx.isAdmin) return rows;
    return rows.filter(function (r) { return Users.owns(ctx, r); });
  },

  /** config_id -> true for the searches this account owns (administrators: null = all). */
  ownedConfigIds_(ctx) {
    if (!ctx || ctx.isAdmin) return null;
    const ids = {};
    ConfigurationManager.getAllConfigs().forEach(function (c) { if (c.ownerEmail && c.ownerEmail === ctx.email) ids[c.configId] = true; });
    return ids;
  },

  /** Adds the owner_email column to the sheets that need it (cheap; remembered for 10 minutes). */
  ensureOwnerColumns_() {
    const cache = CacheService.getScriptCache();
    if (cache.get('blf_cols_v2')) return;
    const ss = SheetsManager.getSpreadsheet();
    Users.ownedSheets_().forEach(function (name) {
      if (ss.getSheetByName(name) && SheetsManager.getHeaders(name).length) SheetsManager.addMissingColumns(name);
    });
    cache.put('blf_cols_v2', '1', 600);
  },

  /* ------------------------- actions ------------------------- */

  publicUser_(rec, you) {
    return {
      user_id: rec.userId, full_name: rec.name, email: rec.email, role: rec.role, account_status: rec.status,
      permissions: rec.role === ROLE.ADMIN ? PERMISSIONS.slice() : rec.permissions,
      created_at: rec.createdAt, updated_at: rec.updatedAt, last_login: rec.lastLogin, is_you: Boolean(you && rec.email === you),
    };
  },

  /**
   * getCurrentUser: who the server says you are. params: requested_role ('ADMIN' | 'USER', which button was used),
   * login (true on a fresh sign-in: records the login time). The role always comes from the Users sheet;
   * choosing "Admin Login" never grants anything: a non-administrator gets NOT_ADMIN.
   */
  getCurrentUser(p, email, ctx) {
    const requested = Util.str((p || {}).requested_role).toUpperCase();
    if (requested === ROLE.ADMIN && !ctx.isAdmin) throw apiError_('NOT_ADMIN', 'Unauthorized admin access. This account is not an administrator.');
    if ((p || {}).login === true && !ctx.actor) {
      try { DashboardAPI.withLock_(function () { Users.setFields_(ctx.email, { last_login: new Date(), full_name: ctx.name || Util.str(p.name).slice(0, 80) }); }); } catch (err) { console.warn('Could not record the login time: ' + err.message); }
    }
    const rec = Users.byEmail_(ctx.email);
    const out = Users.publicUser_(rec || { userId: '', name: '', email: ctx.email, role: ctx.role, status: ACCOUNT_STATUS.ACTIVE, permissions: ctx.permissions }, ctx.email);
    if (ctx.tenancy || ctx.isSuper) {
      // The role that applies in the workspace in use (the older screens read role and permissions).
      out.role = ctx.isAdmin ? ROLE.ADMIN : ROLE.USER;
      out.permissions = ctx.permissions.slice();
      out.platform_role = ctx.isSuper ? 'SUPER_ADMIN' : (ctx.companyRole === 'ADMIN' ? 'COMPANY_ADMIN' : 'COMPANY_USER');
      out.company_id = ctx.companyId; out.company_name = ctx.companyName; out.view_only = Boolean(ctx.viewOnly);
    }
    return out;
  },

  listUsers(p, ctx) {
    p = p || {};
    const search = Util.str(p.search).toLowerCase();
    const role = Util.str(p.role).toUpperCase();
    const status = Util.str(p.account_status).toUpperCase();
    return Users.people_()
      .filter(function (r) {
        if (role && r.role !== role) return false;
        if (status && r.status !== status) return false;
        return !search || (r.name + ' ' + r.email).toLowerCase().indexOf(search) !== -1;
      })
      .map(function (r) { return Users.publicUser_(r, ctx.email); })
      .sort(function (a, b) { return a.role === b.role ? (a.email < b.email ? -1 : 1) : (a.role === ROLE.ADMIN ? -1 : 1); });
  },

  /** getAdminSummary: the administrator's dashboard numbers: accounts, work not yet assigned, and one row of counts per account. */
  getAdminSummary(p, ctx) {
    const count = function (rows) { const m = {}; rows.forEach(function (r) { const o = Util.str(r.owner_email).toLowerCase(); m[o] = (m[o] || 0) + 1; }); return m; };
    const leads = SheetsManager.readObjects(CONFIG.SHEETS.LEADS);
    const review = SheetsManager.readObjects(CONFIG.SHEETS.REVIEW).filter(function (r) { return Util.str(r.review_status) === 'PENDING' || !Util.str(r.review_status); });
    const configs = ConfigurationManager.getAllConfigs().map(function (c) { return { owner_email: c.ownerEmail }; });
    const logs = SheetsManager.readObjects(CONFIG.SHEETS.LOGS);
    const nLeads = count(leads), nReview = count(review), nConfigs = count(configs), nRuns = count(logs);
    const lastRun = {};
    logs.forEach(function (l) { const o = Util.str(l.owner_email).toLowerCase(); const t = Util.date(l.execution_start); if (t && (!lastRun[o] || t > lastRun[o])) lastRun[o] = t; });
    const accounts = Users.people_();
    return {
      accounts: {
        total: accounts.length,
        admins: accounts.filter(function (r) { return r.role === ROLE.ADMIN; }).length,
        active: accounts.filter(function (r) { return r.status === ACCOUNT_STATUS.ACTIVE; }).length,
        inactive: accounts.filter(function (r) { return r.status !== ACCOUNT_STATUS.ACTIVE; }).length,
      },
      unassigned: { leads: nLeads[''] || 0, review: nReview[''] || 0, searches: nConfigs[''] || 0 },
      people: accounts.map(function (r) {
        return {
          email: r.email, full_name: r.name, role: r.role, account_status: r.status, last_login: r.lastLogin,
          leads: nLeads[r.email] || 0, review_pending: nReview[r.email] || 0, searches: nConfigs[r.email] || 0, runs: nRuns[r.email] || 0,
          last_run: lastRun[r.email] ? lastRun[r.email].toISOString() : '',
        };
      }).sort(function (a, b) { return b.leads - a.leads; }),
    };
  },

  cleanEmail_(value) {
    const e = Util.str(value).trim().toLowerCase();
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e) || e.length > 120) throw apiError_('INVALID_INPUT', 'Enter a valid email address.');
    return e;
  },

  cleanName_(value) {
    const name = Util.str(value).replace(/\s+/g, ' ').trim();
    if (name.length > 80) throw apiError_('INVALID_INPUT', 'Use a name of at most 80 characters.');
    return name;
  },

  cleanRole_(value) {
    const role = Util.str(value).toUpperCase();
    if (role !== ROLE.ADMIN && role !== ROLE.USER) throw apiError_('INVALID_INPUT', 'Role must be ADMIN or USER.');
    return role;
  },

  /** Throws when the change would leave no active administrator. */
  guardLastAdmin_(rec, willStayActiveAdmin) {
    const wasActiveAdmin = rec.role === ROLE.ADMIN && rec.status === ACCOUNT_STATUS.ACTIVE;
    if (wasActiveAdmin && !willStayActiveAdmin && Users.activeAdminCount_(rec.email) === 0) {
      throw apiError_('LAST_ADMIN', 'This is the last active administrator. Make someone else an administrator first.');
    }
  },

  needAccountSafe_(email) {
    const rec = Users.byEmail_(email);
    if (!rec || (Tenant.current_ !== null && !Users.member_(email))) return null;
    return Tenant.current_ !== null ? Users.people_().filter(function (r) { return r.email === rec.email; })[0] || null : rec;
  },

  needAccount_(email) {
    const rec = Users.byEmail_(email);
    if (!rec || (Tenant.current_ !== null && !Users.member_(email))) throw apiError_('NOT_FOUND', 'No account with that email.');
    if (Tenant.current_ !== null) return Users.people_().filter(function (r) { return r.email === rec.email; })[0] || rec;
    return rec;
  },

  createUser(p, adminCtx) {
    const email = Users.cleanEmail_(p.email);
    const role = Users.cleanRole_(p.role || ROLE.USER);
    const name = Users.cleanName_(p.full_name);
    const perms = p.permissions === undefined ? USER_DEFAULT_PERMISSIONS.slice() : Users.parsePermissions_(p.permissions);
    return DashboardAPI.withLock_(function () {
      Users.ensureSheet_();
      Users.invalidate_();
      const companyId = Users.scope_();
      if (Tenant.current_ !== null && !companyId) throw apiError_('COMPANY_REQUIRED', 'Choose a company first.');
      const existing = SheetsManager.readObjects(CONFIG.SHEETS.USERS).filter(function (r) { return Util.str(r.email).toLowerCase() === email; })[0];
      if (companyId) {
        Companies.invalidate_();
        if (Users.member_(email)) throw apiError_('DUPLICATE', email + ' already has an account.');
        const nowC = new Date();
        let userId;
        if (existing) userId = Util.str(existing.user_id);
        else {
          userId = Util.shortId('USR'); // the sign-in record is never an administrator: company rights live on the membership
          SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
            user_id: userId, full_name: name, email: email, role: ROLE.USER, account_status: ACCOUNT_STATUS.ACTIVE,
            permissions: perms.join(','), created_at: nowC, updated_at: nowC, last_login: '', google_sub: '',
          }]);
        }
        SheetsManager.appendObjects(CONFIG.SHEETS.MEMBERSHIPS, [{
          membership_id: Util.shortId('MEM'), company_id: companyId, user_id: userId, user_email: email,
          company_role: role === ROLE.ADMIN ? COMPANY_ROLE.ADMIN : COMPANY_ROLE.USER, permissions: role === ROLE.ADMIN ? '' : perms.join(','),
          membership_status: 'ACTIVE', created_at: nowC, updated_at: nowC,
        }]);
        Users.invalidate_(); Companies.invalidate_();
        Companies.log_(adminCtx, 'USER_CREATED', 'Added ' + email + ' (' + role + ')', email);
        return Users.publicUser_(Users.needAccount_(email), adminCtx.email);
      }
      if (existing) throw apiError_('DUPLICATE', email + ' already has an account.');
      const now = new Date();
      SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
        user_id: Util.shortId('USR'), full_name: name, email: email, role: role, account_status: ACCOUNT_STATUS.ACTIVE,
        permissions: role === ROLE.ADMIN ? '' : perms.join(','), created_at: now, updated_at: now, last_login: '', google_sub: '',
      }]);
      Users.invalidate_();
      console.log('Account created for ' + email + ' (' + role + ') by ' + adminCtx.email);
      return Users.publicUser_(Users.byEmail_(email), adminCtx.email);
    });
  },

  /** params: email, and any of full_name, role, account_status, permissions. */
  updateUser(p, adminCtx) {
    const email = Users.cleanEmail_(p.email);
    return DashboardAPI.withLock_(function () {
      Users.invalidate_();
      Companies.invalidate_();
      const rec = Users.needAccount_(email);
      const fields = {};
      let role = rec.role, status = rec.status;
      if (p.full_name !== undefined) fields.full_name = Users.cleanName_(p.full_name);
      if (p.role !== undefined) { role = Users.cleanRole_(p.role); fields.role = role; }
      if (p.account_status !== undefined) {
        status = Util.str(p.account_status).toUpperCase();
        if (status !== ACCOUNT_STATUS.ACTIVE && status !== ACCOUNT_STATUS.INACTIVE) throw apiError_('INVALID_INPUT', 'Status must be ACTIVE or INACTIVE.');
        fields.account_status = status;
      }
      if (p.permissions !== undefined) fields.permissions = Users.parsePermissions_(p.permissions).join(',');
      if (role === ROLE.ADMIN) fields.permissions = '';
      else if (rec.role === ROLE.ADMIN && p.permissions === undefined) fields.permissions = USER_DEFAULT_PERMISSIONS.join(','); // demoted: start from the defaults
      Users.guardLastAdmin_(rec, role === ROLE.ADMIN && status === ACCOUNT_STATUS.ACTIVE);
      if (Users.scope_()) {
        const m = Users.member_(email);
        const mf = { updated_at: new Date() };
        if (fields.role) mf.company_role = fields.role === ROLE.ADMIN ? COMPANY_ROLE.ADMIN : COMPANY_ROLE.USER;
        if (fields.account_status) mf.membership_status = fields.account_status;
        if (fields.permissions !== undefined) mf.permissions = fields.permissions;
        if (fields.full_name && fields.full_name !== rec.name) {
          if (Companies.memberships_().some(function (x) { return x.email === email && x.companyId !== m.companyId; })) {
            throw apiError_('FORBIDDEN', 'This person also belongs to another company, so their name cannot be changed here.');
          }
          Users.setFields_(email, { full_name: fields.full_name });
          Users.propagateName_(email, fields.full_name);
        }
        SheetsManager.updateRow(CONFIG.SHEETS.MEMBERSHIPS, m._row, mf);
        Companies.invalidate_(); Users.invalidate_();
        const changed = [];
        if (fields.full_name !== undefined && fields.full_name !== rec.name) changed.push('name changed to ' + (fields.full_name || 'blank'));
        if (fields.role && fields.role !== (m.role === COMPANY_ROLE.ADMIN ? ROLE.ADMIN : ROLE.USER)) changed.push(fields.role === ROLE.ADMIN ? 'made administrator' : 'made a user');
        if (fields.account_status && fields.account_status !== m.status) changed.push(fields.account_status === ACCOUNT_STATUS.ACTIVE ? 'switched on' : 'switched off');
        if (p.permissions !== undefined && role !== ROLE.ADMIN) changed.push('permissions changed');
        Companies.log_(adminCtx, 'USER_UPDATED', 'Changed user ' + email + (changed.length ? ': ' + changed.join(', ') : ''), email);
        return Users.publicUser_(Users.needAccount_(email), adminCtx.email);
      }
      const saved = Users.setFields_(email, fields);
      if (fields.full_name && fields.full_name !== rec.name) Users.propagateName_(email, fields.full_name);
      return Users.publicUser_(saved, adminCtx.email);
    });
  },

  changeUserRole(p, adminCtx) { return Users.updateUser({ email: p.email, role: p.role }, adminCtx); },
  updateUserPermissions(p, adminCtx) { return Users.updateUser({ email: p.email, permissions: p.permissions }, adminCtx); },
  deactivateUser(p, adminCtx) { return Users.updateUser({ email: p.email, account_status: ACCOUNT_STATUS.INACTIVE }, adminCtx); },
  activateUser(p, adminCtx) { return Users.updateUser({ email: p.email, account_status: ACCOUNT_STATUS.ACTIVE }, adminCtx); },

  /**
   * assignOwner: gives leads, review items or searches to an active account. params: kind ('leads' | 'review' | 'configs'),
   * ids (business_ids, or config_ids for configs), owner_email. Administrators only.
   */
  assignOwner(p, adminCtx) {
    const owner = Users.cleanEmail_(p.owner_email);
    const target = Users.needAccountSafe_(owner);
    if (!target || target.status !== ACCOUNT_STATUS.ACTIVE) throw apiError_('INVALID_INPUT', 'Choose an active account.');
    const kinds = { leads: [CONFIG.SHEETS.LEADS, 'business_id'], review: [CONFIG.SHEETS.REVIEW, 'business_id'], configs: [CONFIG.SHEETS.SEARCH_CONFIG, 'config_id'] };
    const kind = kinds[Util.str(p.kind)];
    if (!kind) throw apiError_('INVALID_INPUT', 'kind must be leads, review or configs.');
    const ids = (Array.isArray(p.ids) ? p.ids : []).map(Util.str).filter(Boolean);
    if (!ids.length) throw apiError_('INVALID_INPUT', 'Select at least one item.');
    if (ids.length > 500) throw apiError_('INVALID_INPUT', 'Assign up to 500 items at a time.');
    return DashboardAPI.withLock_(function () {
      Users.ensureOwnerColumns_();
      const wanted = {};
      ids.forEach(function (id) { wanted[id] = true; });
      let changed = 0, skipped = 0;
      // nobody gets the same business twice: what the new owner already holds, in any of the three sheets
      const holds = {};
      const key = function (r) { return Util.str(r.company_id) + '|' + DuplicateChecker.baseId_(r.business_id); };
      if (kind[0] !== CONFIG.SHEETS.SEARCH_CONFIG) {
        [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW, CONFIG.SHEETS.INDEX].forEach(function (name) {
          SheetsManager.readObjects(name).forEach(function (r) { if (Util.str(r.owner_email).toLowerCase() === owner) holds[key(r)] = true; });
        });
      }
      const moved = {}; // company + business -> true: rows that now belong in another file
      const gone = [];
      SheetsManager.readObjects(kind[0]).forEach(function (r) {
        if (!wanted[Util.str(r[kind[1]])]) return;
        if (kind[0] !== CONFIG.SHEETS.SEARCH_CONFIG && Util.str(r.owner_email).toLowerCase() !== owner) {
          if (holds[key(r)]) { skipped++; return; }
          holds[key(r)] = true;
        }
        changed++;
        if (UserFiles.routes_(kind[0]) && UserFiles.decode_(r._row).id !== UserFiles.fileFor_(Util.str(r.company_id), owner)) {
          SheetsManager.appendObjects(kind[0], [Object.assign({}, r, { owner_email: owner })]); // written first, removed after
          gone.push(r._row);
          moved[Util.str(r.company_id) + '|' + Util.str(r.business_id)] = true;
          return;
        }
        SheetsManager.updateRow(kind[0], r._row, { owner_email: owner });
      });
      if (gone.length) {
        SheetsManager.deleteRows(kind[0], gone);
        // the record used to skip duplicates moves with its business
        const stale = [];
        SheetsManager.readObjects(CONFIG.SHEETS.INDEX).forEach(function (r) {
          if (!moved[Util.str(r.company_id) + '|' + Util.str(r.business_id)] || Util.str(r.owner_email).toLowerCase() === owner) return;
          SheetsManager.appendObjects(CONFIG.SHEETS.INDEX, [Object.assign({}, r, { owner_email: owner })]);
          stale.push(r._row);
        });
        SheetsManager.deleteRows(CONFIG.SHEETS.INDEX, stale);
      }
      console.log(changed + ' ' + p.kind + ' assigned to ' + owner + ' by ' + adminCtx.email);
      if (skipped && !changed) throw apiError_('DUPLICATE', 'That account already has ' + (skipped === 1 ? 'this business.' : 'these businesses.'));
      return { assigned: changed, skipped: skipped, owner_email: owner };
    });
  },
};

/* ------------------------------------------------------------------ */
/* Run from the Apps Script editor                                     */
/* ------------------------------------------------------------------ */

/**
 * Run once after deploying. Creates the Users sheet and the owner columns, then adds an account for every
 * email in ADMIN_EMAILS (ADMIN) and ALLOWED_EMAILS (USER). Existing accounts are not changed. Nothing is deleted.
 */
function setupUsers() {
  Users.ensureSheet_();
  Users.ensureOwnerColumns_();
  const admins = Settings.getList(CONFIG.PROPS.ADMIN_EMAILS);
  const made = [];
  admins.concat(Settings.getList(CONFIG.PROPS.ALLOWED_EMAILS)).forEach(function (email) {
    Users.invalidate_();
    if (Users.byEmail_(email)) return;
    Users.createFirstSignIn_(email, '', '', admins.indexOf(email) !== -1 ? ROLE.ADMIN : ROLE.USER);
    made.push(email + (admins.indexOf(email) !== -1 ? ' (ADMIN)' : ' (USER)'));
  });
  Logger.log('Users sheet ready. Accounts added: ' + (made.join(', ') || 'none') + '. Active administrators: ' + Users.activeAdminCount_(''));
  if (!Users.activeAdminCount_('')) Logger.log('WARNING: no administrator yet. Set the ADMIN_EMAILS script property (your own Google email) and run setupUsers again.');
}

/**
 * Gives every lead, review item, search and run that has no owner to one account (for example the
 * administrator who ran the searches so far). Run from the editor: assignUnownedTo('you@example.com').
 * Only blank owners are filled; rows that already have an owner are not touched.
 */
function assignUnownedTo(email) {
  const owner = Util.str(email).trim().toLowerCase();
  if (!owner) { Logger.log('Pass an email: assignUnownedTo("you@example.com")'); return; }
  Users.ensureOwnerColumns_();
  const report = [];
  Users.ownedSheets_().forEach(function (name) {
    if (!SheetsManager.getSpreadsheet().getSheetByName(name)) return;
    const blanks = SheetsManager.readObjects(name).filter(function (r) { return !Util.str(r.owner_email); });
    const col = SheetsManager.columnIndex_(name, 'owner_email');
    if (blanks.length && col >= 0) {
      const sheet = SheetsManager.getSheet(name);
      // One write per contiguous block would be faster; a loop is fine for a one-off migration.
      blanks.forEach(function (r) { sheet.getRange(r._row, col + 1).setValue(owner); });
    }
    report.push(name + ': ' + blanks.length);
  });
  Logger.log('Owner set to ' + owner + ' for rows that had none -> ' + report.join(' | '));
}
