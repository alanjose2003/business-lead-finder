/**
 * Companies.js
 * ---------------------------------------------------------------
 * Multi-company support. CREZTIO (the parent) runs several companies; each company has its own isolated workspace.
 *
 *   Platform role   SUPER_ADMIN (Users sheet, role column) : the parent. Everyone else is a member of one or more companies.
 *   Company role    ADMIN | USER, one row per person and company in "Company Memberships".
 *   Company id      COMP_001, COMP_002 ... stable; the name can change.
 *
 * Isolation is enforced at the data layer, not in each action: while a request runs, Tenant.current_ names the company
 * whose rows may be seen. SheetsManager.readObjects / findRowNumber / getColumnValues hide every row of the tenant sheets
 * (leads, review, searches, executions, processed index, follow-ups) that does not carry that company_id, and appendObjects
 * stamps company_id on every new row. A row with a blank company_id belongs to nobody yet and is visible only to the parent.
 *
 *   Tenant.current_ === null    no filtering: the platform has no companies yet (legacy mode), a parent-level aggregate, or
 *                               background code that has not picked a company (it must pick one before touching rows).
 *   Tenant.current_ === '__none__'  matches nothing: a signed-in account that has not chosen (or has no) workspace.
 *
 * Nothing here trusts the browser: the requested company id is only a selector, checked against the stored memberships.
 */

const COMPANY_STATUS = Object.freeze({ PROVISIONING: 'PROVISIONING', ACTIVE: 'ACTIVE', INACTIVE: 'INACTIVE' });
const COMPANY_ROLE = Object.freeze({ ADMIN: 'ADMIN', USER: 'USER' });
const NO_COMPANY = '__none__';

const Tenant = {
  current_: null,
  /** Set while the parent works in a company it is not a member of: that account is not written into the company's rows. */
  hide_: '',

  /** Sheets whose rows belong to a company. */
  sheets_() {
    const S = CONFIG.SHEETS;
    return [S.LEADS, S.REVIEW, S.SEARCH_CONFIG, S.LOGS, S.INDEX, S.FOLLOW_UPS];
  },
  applies_(name) { return Tenant.current_ !== null && Tenant.sheets_().indexOf(name) !== -1; },
  set(id) { Tenant.current_ = id === null || id === undefined ? null : String(id); },
  clear() { Tenant.current_ = null; Tenant.hide_ = ''; },
  /** A row about to be written: the hidden account's email, and the name and id that go with it, are left blank. */
  anonymize_(name, obj, headers) {
    if (!Tenant.hide_ || Tenant.sheets_().indexOf(name) === -1) return obj;
    const out = Object.assign({}, obj);
    Object.keys(obj).forEach(function (key) {
      if (!/_email$/.test(key) || Util.str(obj[key]).toLowerCase() !== Tenant.hide_) return;
      const who = key.replace(/_email$/, '');
      out[key] = '';
      [who + '_name', who + '_user_id', who + '_by_name', who + '_by_user_id'].forEach(function (k) { if (headers.indexOf(k) !== -1) out[k] = ''; });
    });
    return out;
  },
  /** Runs fn with one company visible, then restores what was set before. */
  run(id, fn) {
    const before = Tenant.current_;
    Tenant.current_ = id === null || id === undefined ? null : String(id);
    try { return fn(); } finally { Tenant.current_ = before; }
  },
  /** Runs fn with every company visible (parent-level aggregates only). */
  runAll(fn) { return Tenant.run(null, fn); },
};

/** Actions that need no company (about the signed-in account itself). */
const SELF_ACTIONS = Object.freeze([
  'whoami', 'getCurrentUser', 'getSessionContext', 'getNotificationSettings', 'updateNotificationSettings', 'listCategories',
  'listSupportMessages', 'sendSupportMessage', 'markSupportRead', // Support.js checks who may see which conversation
]);
/** Actions for the parent only (SUPER_ADMIN). */
const PARENT_ACTIONS = Object.freeze([
  'listCompanies', 'getCompany', 'createCompany', 'updateCompany', 'updateCompanyStatus',
  'getParentOverview', 'getParentPerformance', 'getCompanyDetail', 'listActivities',
]);

/** Features that still use one global setup (WhatsApp, social discovery, the automation settings): initial company only. */
const SHARED_ACTIONS = /^(wa|.*Social|updateSettings$|startAutomation$|stopAutomation$)/;

const Companies = {
  memo_: null,
  /** True while a change runs (DashboardAPI.withLock_): row numbers and values then come from the sheet, never from the cache. */
  live_: false,
  VERSION_KEY: 'blf_co_ver',
  invalidate_() {
    Companies.memo_ = null;
    try { CacheService.getScriptCache().put(Companies.VERSION_KEY, Utilities.getUuid(), 21600); } catch (err) { /* the entries expire by themselves */ }
  },

  /**
   * The rows of a company sheet, shared between requests for a few minutes so that not every click reads two more sheets.
   * The version is part of the key: an answer read before a change is never used after it. Stored in pieces (a logo is up
   * to 45 KB, a cache entry at most 100 KB).
   */
  cached_(name, build) {
    if (Companies.live_) return build();
    const cache = CacheService.getScriptCache();
    let key = '';
    try {
      let version = cache.get(Companies.VERSION_KEY);
      if (!version) { version = Utilities.getUuid(); cache.put(Companies.VERSION_KEY, version, 21600); }
      key = 'blf_co_' + version + '_' + name;
      const count = Number(cache.get(key)), parts = [];
      for (let i = 0; i < count; i++) { const part = cache.get(key + '_' + i); if (part === null) break; parts.push(part); }
      if (count && parts.length === count) return JSON.parse(parts.join(''));
    } catch (err) { /* read the sheet instead */ }
    const rows = build();
    try {
      const text = JSON.stringify(rows), size = 30000, count = Math.ceil(text.length / size);   // up to 3 bytes a character
      for (let i = 0; i < count; i++) cache.put(key + '_' + i, text.slice(i * size, (i + 1) * size), 300);
      cache.put(key, String(count), 290);
    } catch (err) { /* just not cached */ }
    return rows;
  },

  /* ------------------------- sheets ------------------------- */

  /** Creates the company sheets and adds the company_id column to the sheets that need it. Never deletes data. */
  ensureSheets_() {
    const ss = SheetsManager.getSpreadsheet();
    [CONFIG.SHEETS.COMPANIES, CONFIG.SHEETS.MEMBERSHIPS, CONFIG.SHEETS.ACTIVITY_LOGS].forEach(function (name) {
      const sheet = ss.getSheetByName(name);
      if (sheet && sheet.getLastColumn() > 0) SheetsManager.addMissingColumns(name);
      else SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]);
    });
    Tenant.sheets_().forEach(function (name) {
      const sheet = ss.getSheetByName(name);
      if (sheet && sheet.getLastColumn() > 0) SheetsManager.addMissingColumns(name);
    });
    Companies.invalidate_();
  },

  sheetHas_(name) {
    const sheet = SheetsManager.getSpreadsheet().getSheetByName(name);
    return Boolean(sheet && sheet.getLastColumn() > 0);
  },

  /** Rows of a company sheet read without any tenant filter (these sheets are not tenant sheets, so this is the plain read). */
  rows_(name) { return Companies.sheetHas_(name) ? SheetsManager.readObjects(name) : []; },

  /* ------------------------- companies ------------------------- */

  toCompany_(r) {
    return {
      companyId: Util.str(r.company_id), name: Util.str(r.company_name), displayName: Util.str(r.display_name) || Util.str(r.company_name),
      logoUrl: Util.str(r.logo_url), status: Util.str(r.status).toUpperCase() || COMPANY_STATUS.ACTIVE,
      adminUserId: Util.str(r.primary_admin_user_id), createdAt: r.created_at, updatedAt: r.updated_at,
      createdBy: Util.str(r.created_by), notes: Util.str(r.notes), phone: Util.str(r.phone), address: Util.str(r.address), _row: r._row,
    };
  },
  table_() {
    if (!Companies.memo_) Companies.memo_ = {};
    if (!Companies.memo_.companies) Companies.memo_.companies = Companies.cached_('companies', function () { return Companies.rows_(CONFIG.SHEETS.COMPANIES).map(Companies.toCompany_).filter(function (c) { return c.companyId; }); });
    return Companies.memo_.companies;
  },
  byId_(id) {
    const key = Util.str(id);
    return Companies.table_().filter(function (c) { return c.companyId === key; })[0] || null;
  },
  /** True once the first company exists. Before that the platform behaves exactly as before (legacy mode). */
  enabled() { return Companies.table_().length > 0; },

  toMembership_(r) {
    return {
      membershipId: Util.str(r.membership_id), companyId: Util.str(r.company_id), userId: Util.str(r.user_id),
      email: Util.str(r.user_email).toLowerCase(), role: Util.str(r.company_role).toUpperCase() === COMPANY_ROLE.ADMIN ? COMPANY_ROLE.ADMIN : COMPANY_ROLE.USER,
      permissions: Users.parsePermissions_(r.permissions), status: Util.str(r.membership_status).toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      userCode: Util.str(r.user_code), spreadsheetId: Util.str(r.spreadsheet_id),
      _row: r._row,
    };
  },
  memberships_() {
    if (!Companies.memo_) Companies.memo_ = {};
    if (!Companies.memo_.memberships) Companies.memo_.memberships = Companies.cached_('memberships', function () { return Companies.rows_(CONFIG.SHEETS.MEMBERSHIPS).map(Companies.toMembership_).filter(function (m) { return m.companyId && m.email; }); });
    return Companies.memo_.memberships;
  },
  /** Whether an account may be emailed about a company's lead. Always true until the first company exists. */
  mayReceive_(email, companyId) {
    if (!Companies.enabled()) return true;
    const id = Util.str(companyId), c = id ? Companies.byId_(id) : null;
    return Boolean(c && c.status === COMPANY_STATUS.ACTIVE && Companies.workspacesFor_(email).some(function (w) { return w.company.companyId === id; }));
  },

  /** Features with one global setup belong to the first company. True before companies exist. */
  sharedFor_(companyId) { return !Companies.enabled() || Util.str(companyId) === Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID)); },

  /** Active memberships of an account whose company can be used (ACTIVE). */
  workspacesFor_(email) {
    const e = Util.str(email).toLowerCase();
    return Companies.memberships_().filter(function (m) { return m.email === e && m.status === 'ACTIVE'; })
      .map(function (m) { return { membership: m, company: Companies.byId_(m.companyId) }; })
      .filter(function (w) { return w.company; });
  },

  publicCompany_(c, extra) {
    return Object.assign({
      company_id: c.companyId, company_name: c.name, display_name: c.displayName, logo_url: c.logoUrl, status: c.status,
      created_at: c.createdAt instanceof Date ? c.createdAt.toISOString() : Util.str(c.createdAt),
      updated_at: c.updatedAt instanceof Date ? c.updatedAt.toISOString() : Util.str(c.updatedAt), notes: c.notes, phone: c.phone, address: c.address,
    }, extra || {});
  },

  /* ------------------------- request context ------------------------- */

  /**
   * Adds the company part to an access context (Users.makeCtx_). `requested` is only a selector; it is checked here.
   * Legacy mode (no companies yet): the context is unchanged and nothing is filtered.
   * Throws FORBIDDEN (no workspace, company inactive, company not yours).
   * `actAs` (a user_id): the parent working as that user of the chosen company, with that user's data and permissions.
   */
  attach_(ctx, rec, requested, actAs) {
    const want = Util.str(requested);
    const isSuper = rec.role === ROLE.SUPER_ADMIN;
    ctx.isSuper = isSuper;
    ctx.platformRole = isSuper ? 'SUPER_ADMIN' : '';
    ctx.companyId = '';
    ctx.companyRole = '';
    ctx.companyName = '';
    ctx.viewOnly = false;
    ctx.tenancy = Companies.enabled();
    ctx.tenantFilter = null;

    const target = Util.str(actAs);
    if (target && !(isSuper && ctx.tenancy && want)) throw apiError_('FORBIDDEN', 'You cannot open that user\'s panel.');

    if (!ctx.tenancy) {
      // Legacy mode: a SUPER_ADMIN row before any company exists behaves as the administrator it replaced.
      if (isSuper) { ctx.isAdmin = true; ctx.permissions = PERMISSIONS.slice(); ctx.has = function (p) { return ctx.permissions.indexOf(p) !== -1; }; }
      return ctx;
    }

    const spaces = Companies.workspacesFor_(rec.email);
    let chosen = null;
    if (want) {
      const company = Companies.byId_(want);
      const mine = spaces.filter(function (w) { return w.company.companyId === want; })[0];
      if (!company) throw apiError_('FORBIDDEN', 'You do not have permission to access this workspace.');
      if (mine) chosen = mine;
      else if (!isSuper) throw apiError_('FORBIDDEN', 'You do not have permission to access this workspace.');
      else chosen = { membership: null, company: company };
    } else if (!isSuper) {
      const open = spaces.filter(function (w) { return w.company.status === COMPANY_STATUS.ACTIVE; });
      if (open.length === 1) chosen = open[0];
      else if (!open.length) {
        throw apiError_(spaces.length ? 'COMPANY_INACTIVE' : 'NO_WORKSPACE',
          spaces.length ? 'Access to this company is currently disabled. Please contact Creztio.' : 'Your account does not have access to this workspace. Please contact your administrator.');
      }
    }

    if (!chosen) {   // parent mode, or several workspaces and none picked yet
      ctx.tenantFilter = isSuper ? null : NO_COMPANY;
      if (isSuper) { ctx.isAdmin = true; ctx.permissions = PERMISSIONS.slice(); ctx.has = function (p) { return ctx.permissions.indexOf(p) !== -1; }; }
      else { ctx.isAdmin = false; ctx.permissions = []; ctx.has = function () { return false; }; }
      return ctx;
    }

    const company = chosen.company;
    if (company.status !== COMPANY_STATUS.ACTIVE && !isSuper) {
      throw apiError_('COMPANY_INACTIVE', 'Access to this company is currently disabled. Please contact Creztio.');
    }
    ctx.companyId = company.companyId;
    ctx.companyName = company.displayName;
    ctx.tenantFilter = company.companyId;
    const m = chosen.membership;
    if (target) {
      Companies.actAs_(ctx, company, target);
    } else if (m) {
      // Acts as the member it is: company admin (everything in this company) or company user (its permissions).
      ctx.companyRole = m.role;
      ctx.isAdmin = m.role === COMPANY_ROLE.ADMIN;
      ctx.permissions = m.role === COMPANY_ROLE.ADMIN ? PERMISSIONS.slice() : m.permissions.slice();
      if (company.status !== COMPANY_STATUS.ACTIVE) { ctx.viewOnly = true; }
    } else {
      // The parent in a company it does not work in: everything its administrator can do, without being named there
      // (Tenant.anonymize_). The parent's own activity log still records it. A switched-off company stays read-only.
      ctx.companyRole = 'SUPER_ADMIN_VIEW';
      ctx.isAdmin = true;
      ctx.ghost = true;
      ctx.viewOnly = company.status !== COMPANY_STATUS.ACTIVE;
      ctx.permissions = PERMISSIONS.slice();
    }
    const granted = ctx.permissions;
    ctx.has = function (p) { return granted.indexOf(p) !== -1; };
    return ctx;
  },

  /**
   * Turns the parent's context into that of one user of the company: their email, permissions and data, nothing more.
   * ctx.actor keeps who is really signed in (for the activity log). Administrators' panels are not opened this way.
   */
  actAs_(ctx, company, userId) {
    const person = Users.table_().filter(function (r) { return r.userId === userId; })[0];
    const member = person && Companies.memberships_().filter(function (x) { return x.companyId === company.companyId && x.email === person.email; })[0];
    if (!member || member.status !== 'ACTIVE' || member.role !== COMPANY_ROLE.USER || person.status !== ACCOUNT_STATUS.ACTIVE || person.role === ROLE.SUPER_ADMIN) {
      throw apiError_('FORBIDDEN', 'You cannot open that user\'s panel.');
    }
    ctx.actor = { userId: ctx.userId, email: ctx.email, name: ctx.name };
    ctx.userId = person.userId;
    ctx.email = person.email;
    ctx.name = person.name;
    ctx.role = ROLE.USER;
    ctx.companyRole = member.role;
    ctx.isAdmin = false;
    ctx.permissions = member.permissions.slice();
    ctx.viewOnly = company.status !== COMPANY_STATUS.ACTIVE;
  },

  /**
   * Called from Users.authorize after the permission check. Scope rules:
   *   SELF_ACTIONS    always
   *   PARENT_ACTIONS  SUPER_ADMIN only
   *   everything else needs a chosen company (fails closed); a view-only context may only read.
   */
  checkScope_(action, ctx) {
    if (SELF_ACTIONS.indexOf(action) !== -1) return;
    if (PARENT_ACTIONS.indexOf(action) !== -1) {
      if (!ctx.isSuper) throw apiError_('FORBIDDEN', 'You do not have permission to do that.');
      return;
    }
    if (!ctx.tenancy) return;   // legacy mode
    if (!ctx.companyId) throw apiError_('COMPANY_REQUIRED', 'Choose a company workspace first.');
    if (SHARED_ACTIONS.test(action) && ctx.companyId !== Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID))) {
      throw apiError_('FORBIDDEN', 'This feature is not available for your company yet.');
    }
    if (ctx.viewOnly && !/^(get|list|export)/.test(action)) {
      throw apiError_('FORBIDDEN', 'This workspace is view-only for your account.');
    }
  },

  /** The workspaces an account may open, for the picker and the redirect after sign-in. */
  workspaceList_(rec, ctx) {
    const isSuper = rec.role === ROLE.SUPER_ADMIN;
    const out = Companies.workspacesFor_(rec.email).filter(function (w) { return isSuper || w.company.status === COMPANY_STATUS.ACTIVE; })
      .map(function (w) { return { company_id: w.company.companyId, name: w.company.displayName, logo_url: w.company.logoUrl, role: w.membership.role, status: w.company.status }; });
    return out;
  },

  /* ------------------------- activity log ------------------------- */

  /** Records one meaningful event. Never throws (logging must not break the action). Never put tokens or secrets in the text. */
  log_(ctx, type, description, entityId, meta, companyId) {
    try {
      if (!Companies.sheetHas_(CONFIG.SHEETS.ACTIVITY_LOGS)) return;
      // Done in a user's panel: recorded under the person who really did it, naming whose panel it was.
      if (ctx && ctx.actor) {
        description = Util.str(description).slice(0, 220) + ' (working as ' + (ctx.name || ctx.email) + ')';
        ctx = Object.assign({}, ctx, ctx.actor);
      }
      SheetsManager.appendObjects(CONFIG.SHEETS.ACTIVITY_LOGS, [{
        activity_id: Util.shortId('ACT'), company_id: Util.str(companyId !== undefined ? companyId : (ctx && ctx.companyId) || ''),
        user_id: Util.str(ctx && ctx.userId), user_email: Util.str(ctx && ctx.email), user_name: Util.str(ctx && ctx.name),
        activity_type: Util.str(type), description: Util.str(description).slice(0, 300), related_entity_id: Util.str(entityId),
        timestamp: new Date(), metadata: meta ? JSON.stringify(meta).slice(0, 1000) : '',
      }]);
    } catch (err) { console.warn('Activity log skipped: ' + err.message); }
  },

  /* ------------------------- ids and validation ------------------------- */

  nextId_() {
    let max = 0;
    Companies.rows_(CONFIG.SHEETS.COMPANIES).forEach(function (r) {
      const m = /^COMP_(\d+)$/.exec(Util.str(r.company_id));
      if (m) max = Math.max(max, Number(m[1]));
    });
    const n = String(max + 1);
    return 'COMP_' + (n.length < 3 ? ('000' + n).slice(-3) : n);
  },

  cleanName_(v) {
    const name = Util.str(v).replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 80) throw apiError_('INVALID_INPUT', 'Enter a company name of 2 to 80 characters.');
    return name;
  },
  normName_(v) { return Util.str(v).toLowerCase().replace(/[^a-z0-9]+/g, ''); },
  /** A logo is an uploaded picture (kept small enough for one cell; no SVG, which can carry scripts) or an older https link. */
  cleanLogo_(v) {
    const url = Util.str(v).trim();
    if (!url) return '';
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/]+={0,2}$/.test(url) && url.length <= 45000) return url;
    if (/^https:\/\/[^\s]+$/i.test(url) && url.length <= 500) return url;
    throw apiError_('INVALID_INPUT', 'Upload a PNG, JPG or WebP logo.');
  },
  cleanPhone_(v) {
    const phone = Util.str(v).trim();
    if (!/^\+?[0-9 ()-]{6,20}$/.test(phone)) throw apiError_('INVALID_INPUT', 'Enter a valid phone number.');
    return phone;
  },
  cleanAddress_(v) {
    const address = Util.str(v).replace(/\s+/g, ' ').trim().slice(0, 250);
    if (!address) throw apiError_('INVALID_INPUT', 'Enter the company address.');
    return address;
  },

  requireSuper_(ctx) { if (!ctx || !ctx.isSuper) throw apiError_('FORBIDDEN', 'You do not have permission to do that.'); },

  /* ------------------------- actions ------------------------- */

  /** getSessionContext: who you are and which workspaces you may open. The browser decides nothing from it that the server does not re-check. */
  getSessionContext(p, ctx) {
    if ((p || {}).login === true && !ctx.actor) {
      try { DashboardAPI.withLock_(function () { Users.setFields_(ctx.email, { last_login: new Date() }); }); } catch (err) { console.warn('Could not record the login time: ' + err.message); }
    }
    const rec = Users.byEmail_(ctx.email);
    const spaces = Companies.workspaceList_(rec || { email: ctx.email, role: ctx.role }, ctx);
    const superAll = ctx.isSuper && Companies.enabled()
      ? Companies.table_().map(function (c) { return { company_id: c.companyId, name: c.displayName, logo_url: c.logoUrl, role: '', status: c.status }; }) : [];
    let landing = 'company';
    if (ctx.isSuper) landing = 'parent';
    else if (ctx.tenancy && spaces.filter(function (s) { return s.status === COMPANY_STATUS.ACTIVE; }).length > 1 && !ctx.companyId) landing = 'select';
    // How to reach Creztio for help. Shown to every signed-in account, so only these three fields (never notes or an email).
    const help = ctx.tenancy ? Companies.byId_(Settings.get(MIGRATION_PROPS.COMPANY_ID)) : null;
    let userCode = '';
    if (ctx.companyId) {
      try { userCode = UserFiles.codeOf(ctx.companyId, ctx.email); } catch (err) { console.warn('Could not give a user ID: ' + err.message); }
    }
    return {
      acting_as: ctx.actor ? ctx.userId : '',
      user_code: userCode,
      support: { name: help ? help.displayName : '', phone: help ? help.phone : '', address: help ? help.address : '' },
      support_desk: Support.isDesk_(ctx),
      platform_role: ctx.isSuper ? 'SUPER_ADMIN' : (ctx.companyRole === COMPANY_ROLE.ADMIN ? 'COMPANY_ADMIN' : 'COMPANY_USER'),
      role: ctx.isAdmin ? ROLE.ADMIN : ROLE.USER, permissions: ctx.permissions.slice(),
      email: ctx.email, full_name: (rec && rec.name) || ctx.name,
      // WhatsApp, social discovery and the automation settings (one global setup): see SHARED_ACTIONS.
      shared_features: !ctx.tenancy || (Boolean(ctx.companyId) && ctx.companyId === Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID))),
      tenancy: Boolean(ctx.tenancy), landing: landing,
      company_id: ctx.companyId, company_name: ctx.companyName, company_role: ctx.companyRole, view_only: Boolean(ctx.viewOnly),
      workspaces: ctx.isSuper ? superAll.concat(spaces.filter(function (s) { return !superAll.some(function (a) { return a.company_id === s.company_id; }); })) : spaces,
    };
  },

  listCompanies(p, ctx) {
    Companies.requireSuper_(ctx);
    const status = Util.str((p || {}).status).toUpperCase();
    const members = Companies.memberships_();
    const leads = Companies.countBy_(CONFIG.SHEETS.LEADS);
    const users = Users.table_();
    return Companies.table_().filter(function (c) { return !status || c.status === status; }).map(function (c) {
      const admin = Companies.adminOf_(c, members, users);
      const adminRec = admin ? users.filter(function (u) { return u.email === admin.email; })[0] : null;
      return Companies.publicCompany_(c, {
        admin_email: admin ? admin.email : '', admin_name: adminRec ? adminRec.name : '',
        total_users: members.filter(function (m) { return m.companyId === c.companyId && m.status === 'ACTIVE'; }).length,
        total_leads: leads[c.companyId] || 0,
      });
    });
  },

  /** company_id -> number of rows in a tenant sheet (one unfiltered read, grouped). */
  countBy_(sheetName) {
    const counts = {};
    Tenant.runAll(function () {
      if (!Companies.sheetHas_(sheetName)) return;
      SheetsManager.readObjects(sheetName).forEach(function (r) { const k = Util.str(r.company_id); counts[k] = (counts[k] || 0) + 1; });
    });
    return counts;
  },

  getCompany(p, ctx) {
    Companies.requireSuper_(ctx);
    const c = Companies.byId_((p || {}).company_id);
    if (!c) throw apiError_('NOT_FOUND', 'Company not found.');
    const row = Companies.listCompanies({}, ctx).filter(function (x) { return x.company_id === c.companyId; })[0];
    return row || Companies.publicCompany_(c);
  },

  /**
   * createCompany: Creates the company, its administrator (account + membership) and marks it ACTIVE last.
   * A failed step removes what this call created. Calling again after a crash resumes the same PROVISIONING company.
   */
  createCompany(p, ctx) {
    Companies.requireSuper_(ctx);
    p = p || {};
    const name = Companies.cleanName_(p.company_name);
    const display = Util.str(p.display_name).replace(/\s+/g, ' ').trim().slice(0, 80);
    const logo = Companies.cleanLogo_(p.logo_url);
    const adminEmail = Users.cleanEmail_(p.admin_email);
    const adminName = Users.cleanName_(p.admin_name);
    const notes = Util.str(p.notes).slice(0, 500);
    const phone = Companies.cleanPhone_(p.phone), address = Companies.cleanAddress_(p.address);
    return DashboardAPI.withLock_(function () {
      Companies.ensureSheets_();
      const clash = Companies.table_().filter(function (c) { return Companies.normName_(c.name) === Companies.normName_(name) && c.status !== COMPANY_STATUS.PROVISIONING; })[0];
      if (clash) throw apiError_('DUPLICATE', 'A company with this name already exists.');
      const resume = Companies.table_().filter(function (c) { return Companies.normName_(c.name) === Companies.normName_(name) && c.status === COMPANY_STATUS.PROVISIONING; })[0];
      const id = resume ? resume.companyId : Companies.nextId_();
      const now = new Date();
      const createdMembership = [];
      if (!resume) {
        SheetsManager.appendObjects(CONFIG.SHEETS.COMPANIES, [{
          company_id: id, company_name: name, display_name: display || name, logo_url: logo, status: COMPANY_STATUS.PROVISIONING,
          primary_admin_user_id: '', created_at: now, updated_at: now, created_by: ctx.email, notes: notes, phone: phone, address: address,
        }]);
        Companies.invalidate_();
      }
      try {
        // The administrator's account: reuse an existing account, or add one (they sign in with Google and are recognised by this email).
        Users.ensureSheet_();
        Users.invalidate_();
        let rec = Users.byEmail_(adminEmail);
        if (!rec) {
          SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
            user_id: Util.shortId('USR'), full_name: adminName, email: adminEmail, role: ROLE.USER, account_status: ACCOUNT_STATUS.ACTIVE,
            permissions: USER_DEFAULT_PERMISSIONS.join(','), created_at: now, updated_at: now, last_login: '', google_sub: '',
          }]);
          Users.invalidate_();
          rec = Users.byEmail_(adminEmail);
        } else if (rec.status !== ACCOUNT_STATUS.ACTIVE) {
          throw apiError_('INVALID_INPUT', 'That account is deactivated. Choose another administrator or reactivate it first.');
        }
        const have = Companies.memberships_().filter(function (m) { return m.companyId === id && m.email === adminEmail; })[0];
        if (!have) {
          SheetsManager.appendObjects(CONFIG.SHEETS.MEMBERSHIPS, [{
            membership_id: Util.shortId('MEM'), company_id: id, user_id: rec.userId, user_email: adminEmail, company_role: COMPANY_ROLE.ADMIN,
            permissions: '', membership_status: 'ACTIVE', created_at: now, updated_at: now,
          }]);
          createdMembership.push(adminEmail);
          Companies.invalidate_();
        }
        const row = Companies.rows_(CONFIG.SHEETS.COMPANIES).filter(function (r) { return Util.str(r.company_id) === id; })[0];
        SheetsManager.updateRow(CONFIG.SHEETS.COMPANIES, row._row, { status: COMPANY_STATUS.ACTIVE, primary_admin_user_id: rec.userId, updated_at: new Date() });
        Companies.invalidate_();
      } catch (err) {
        // Roll back what this call added, so no half-built company is left behind.
        try {
          const mem = Companies.rows_(CONFIG.SHEETS.MEMBERSHIPS).filter(function (r) { return Util.str(r.company_id) === id; }).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
          mem.forEach(function (n) { SheetsManager.deleteRow(CONFIG.SHEETS.MEMBERSHIPS, n); });
          const row = Companies.rows_(CONFIG.SHEETS.COMPANIES).filter(function (r) { return Util.str(r.company_id) === id; })[0];
          if (row) SheetsManager.deleteRow(CONFIG.SHEETS.COMPANIES, row._row);
        } catch (undo) { console.error('Company rollback incomplete: ' + undo.message); }
        Companies.invalidate_();
        throw err;
      }
      Companies.log_(ctx, 'COMPANY_CREATED', 'Company "' + name + '" created', id, null, id);
      return Companies.getCompany({ company_id: id }, ctx);
    });
  },

  updateCompany(p, ctx) {
    Companies.requireSuper_(ctx);
    p = p || {};
    return DashboardAPI.withLock_(function () {
      SheetsManager.addMissingColumns(CONFIG.SHEETS.COMPANIES);   // newer columns (phone, address) on an existing sheet
      const c = Companies.byId_(p.company_id);
      if (!c) throw apiError_('NOT_FOUND', 'Company not found.');
      const fields = {};
      if (p.phone !== undefined) fields.phone = Companies.cleanPhone_(p.phone);
      if (p.address !== undefined) fields.address = Companies.cleanAddress_(p.address);
      if (p.company_name !== undefined) {
        const name = Companies.cleanName_(p.company_name);
        if (Companies.table_().some(function (x) { return x.companyId !== c.companyId && Companies.normName_(x.name) === Companies.normName_(name); })) throw apiError_('DUPLICATE', 'A company with this name already exists.');
        fields.company_name = name;
      }
      if (p.display_name !== undefined) fields.display_name = Util.str(p.display_name).replace(/\s+/g, ' ').trim().slice(0, 80);
      if (p.logo_url !== undefined) fields.logo_url = Companies.cleanLogo_(p.logo_url);
      if (p.notes !== undefined) fields.notes = Util.str(p.notes).slice(0, 500);
      if (p.admin_email !== undefined && Util.str(p.admin_email)) Companies.assignAdmin_(c, Users.cleanEmail_(p.admin_email), Users.cleanName_(p.admin_name));
      else if (Users.cleanName_(p.admin_name)) Companies.renameAdmin_(c, Users.cleanName_(p.admin_name));
      if (Object.keys(fields).length) {
        // Plain-text cells first, so "+91..." stays a phone number in a row written before the column existed.
        const sheet = SheetsManager.getSheet(CONFIG.SHEETS.COMPANIES), headers = SheetsManager.getHeaders(CONFIG.SHEETS.COMPANIES);
        SheetsManager.applyColumnFormats_(sheet, SheetsManager.getSchema(CONFIG.SHEETS.COMPANIES), headers, c._row, 1);
        SheetsManager.updateRow(CONFIG.SHEETS.COMPANIES, c._row, Object.assign({}, fields, { updated_at: new Date() }));
      }
      Companies.invalidate_();
      const before = { company_name: c.name, display_name: c.displayName, phone: c.phone, address: c.address, logo_url: c.logoUrl, notes: c.notes };
      const words = { company_name: 'name', display_name: 'display name', phone: 'phone', address: 'address', logo_url: 'logo', notes: 'notes' };
      const changed = Object.keys(fields).filter(function (k) { return words[k] && Util.str(fields[k]) !== Util.str(before[k]); }).map(function (k) { return words[k]; });
      if (p.admin_email !== undefined && Util.str(p.admin_email)) changed.push('administrator');
      else if (Util.str(p.admin_name)) changed.push('administrator name');
      Companies.log_(ctx, 'COMPANY_UPDATED', 'Company "' + (fields.company_name || c.name) + '" updated' + (changed.length ? ': ' + changed.join(', ') : ''), c.companyId, null, c.companyId);
      // No lead counts here: counting reads every lead, and an edit does not change them.
      return Companies.saved_(c.companyId);
    });
  },

  /** Makes this email the company's administrator: adds the account and membership if needed (the previous admin stays a member). */
  assignAdmin_(c, email, name) {
    Users.ensureSheet_(); Users.invalidate_();
    let rec = Users.byEmail_(email);
    const now = new Date();
    if (!rec) {
      SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
        user_id: Util.shortId('USR'), full_name: name, email: email, role: ROLE.USER, account_status: ACCOUNT_STATUS.ACTIVE,
        permissions: USER_DEFAULT_PERMISSIONS.join(','), created_at: now, updated_at: now, last_login: '', google_sub: '',
      }]);
      Users.invalidate_(); rec = Users.byEmail_(email);
    } else if (rec.status !== ACCOUNT_STATUS.ACTIVE) throw apiError_('INVALID_INPUT', 'That account is deactivated.');
    else if (name && name !== rec.name) Users.setFields_(email, { full_name: name });
    const m = Companies.memberships_().filter(function (x) { return x.companyId === c.companyId && x.email === email; })[0];
    if (m) SheetsManager.updateRow(CONFIG.SHEETS.MEMBERSHIPS, m._row, { company_role: COMPANY_ROLE.ADMIN, membership_status: 'ACTIVE', updated_at: now });
    else SheetsManager.appendObjects(CONFIG.SHEETS.MEMBERSHIPS, [{
      membership_id: Util.shortId('MEM'), company_id: c.companyId, user_id: rec.userId, user_email: email, company_role: COMPANY_ROLE.ADMIN,
      permissions: '', membership_status: 'ACTIVE', created_at: now, updated_at: now,
    }]);
    SheetsManager.updateRow(CONFIG.SHEETS.COMPANIES, c._row, { primary_admin_user_id: rec.userId, updated_at: now });
    Companies.invalidate_();
  },

  /** A new name for the current administrator, when the email stays the same. */
  renameAdmin_(c, name) {
    Users.invalidate_();
    const admin = Companies.adminOf_(c, Companies.memberships_(), Users.table_());
    const rec = admin ? Users.byEmail_(admin.email) : null;
    if (rec && rec.name !== name) Users.setFields_(rec.email, { full_name: name });
  },

  updateCompanyStatus(p, ctx) {
    Companies.requireSuper_(ctx);
    const status = Util.str((p || {}).status).toUpperCase();
    if (status !== COMPANY_STATUS.ACTIVE && status !== COMPANY_STATUS.INACTIVE) throw apiError_('INVALID_INPUT', 'Status must be ACTIVE or INACTIVE.');
    return DashboardAPI.withLock_(function () {
      const c = Companies.byId_(p.company_id);
      if (!c) throw apiError_('NOT_FOUND', 'Company not found.');
      if (status === COMPANY_STATUS.INACTIVE && c.companyId === Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID))) {
        throw apiError_('INVALID_INPUT', 'Creztio is the parent company and cannot be deactivated.');
      }
      if (c.status !== status) {
        SheetsManager.updateRow(CONFIG.SHEETS.COMPANIES, c._row, { status: status, updated_at: new Date() });   // data and history stay
        Companies.invalidate_();
        Companies.log_(ctx, status === COMPANY_STATUS.ACTIVE ? 'COMPANY_ACTIVATED' : 'COMPANY_DEACTIVATED',
          'Company "' + c.name + '" ' + (status === COMPANY_STATUS.ACTIVE ? 'activated' : 'deactivated'), c.companyId, null, c.companyId);
      }
      return Companies.saved_(c.companyId);
    });
  },

  /** The membership shown as the company's administrator: the chosen one (primary_admin_user_id), else any active admin. */
  adminOf_(c, members, users) {
    const admins = members.filter(function (m) { return m.companyId === c.companyId && m.role === COMPANY_ROLE.ADMIN && m.status === 'ACTIVE'; });
    const chosen = users.filter(function (u) { return u.userId && u.userId === c.adminUserId; })[0];
    return (chosen && admins.filter(function (m) { return m.email === chosen.email; })[0]) || admins[0];
  },

  /** A company just changed, with its administrator. The dashboard keeps the counts it already has. */
  saved_(id) {
    const company = Companies.byId_(id);
    const admin = Companies.adminOf_(company, Companies.memberships_(), Users.table_());
    const rec = admin ? Users.byEmail_(admin.email) : null;
    return Companies.publicCompany_(company, { admin_email: admin ? admin.email : '', admin_name: rec ? rec.name : '' });
  },

  /** True when scheduled work may run for this company (exists and ACTIVE). Legacy mode: always true. */
  mayRun(companyId) {
    if (!Companies.enabled()) return true;
    const c = Companies.byId_(companyId);
    return Boolean(c && c.status === COMPANY_STATUS.ACTIVE);
  },
};
