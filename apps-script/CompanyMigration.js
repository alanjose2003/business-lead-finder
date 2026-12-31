/**
 * CompanyMigration.js
 * ---------------------------------------------------------------
 * Moves an existing single-company installation to the multi-company model (Companies.js). Run from the editor:
 *
 *   1. Script Properties:  SUPER_ADMIN_EMAIL        the Google account that becomes the Creztio parent administrator
 *                          INITIAL_COMPANY_NAME     the company that owns all the existing data and accounts
 *   2. previewMultiCompanyMigration()   changes nothing; logs exactly what would be done.
 *   3. runMultiCompanyMigration()       makes a backup copy of the spreadsheet, then applies it. Safe to run again (idempotent).
 *
 * What it does: creates the company (COMP_001), makes SUPER_ADMIN_EMAIL a SUPER_ADMIN (and a company administrator, so day-to-day work
 * continues), gives every existing account a membership (ADMIN stays ADMIN, USER stays USER, with its permissions), and stamps
 * company_id on every existing lead, review row, search, execution, processed-index row and follow-up that has none.
 * Nothing is deleted or overwritten: ids, dates, statuses, remarks, follow-up dates, owners and discovery attribution stay as they were.
 * Deploy order: backend -> website AND desktop app rebuild (all still work the old way until the company exists) -> preview -> run.
 * Both must be updated BEFORE running this: old copies send no company, so the owner would be locked out.
 */
const MIGRATION_PROPS = Object.freeze({ SUPER: 'SUPER_ADMIN_EMAIL', COMPANY: 'INITIAL_COMPANY_NAME', COMPANY_ID: 'INITIAL_COMPANY_ID' });

const CompanyMigration = {
  settings_() {
    const email = Util.str(Settings.get(MIGRATION_PROPS.SUPER)).toLowerCase();
    const name = Util.str(Settings.get(MIGRATION_PROPS.COMPANY)).replace(/\s+/g, ' ').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set the Script Property ' + MIGRATION_PROPS.SUPER + ' to the Google account of the Creztio owner.');
    if (name.length < 2) throw new Error('Set the Script Property ' + MIGRATION_PROPS.COMPANY + ' to the name of the company that owns the existing data.');
    return { email: email, name: name };
  },

  /**
   * The company that owns the old data: by the id stored on the first run (so a later rename cannot create a second one),
   * else by name. When companies exist and neither matches, stop rather than guess.
   */
  initialCompany_(name) {
    if (!Companies.sheetHas_(CONFIG.SHEETS.COMPANIES)) return null;
    const all = Companies.table_();
    const storedId = Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID));
    const hit = all.filter(function (c) { return c.companyId === storedId; })[0] ||
      all.filter(function (c) { return Companies.normName_(c.name) === Companies.normName_(name); })[0];
    if (!hit && all.length) throw new Error('Companies already exist and none is "' + name + '". Set INITIAL_COMPANY_ID to the company that owns the old data.');
    return hit || null;
  },

  /** Emails from the old allowlists that have no account yet (they would otherwise lose access). */
  unlisted_(users) {
    const have = {};
    users.forEach(function (u) { have[u.email] = true; });
    const out = [];
    const add = function (list, role) {
      list.forEach(function (e) { if (!have[e]) { have[e] = true; out.push({ email: e, role: role }); } });
    };
    add(Settings.getList(CONFIG.PROPS.ADMIN_EMAILS), ROLE.ADMIN);
    add(Settings.getList(CONFIG.PROPS.ALLOWED_EMAILS), ROLE.USER);
    return out;
  },

  /** Accounts that need a membership of the initial company: those in no company at all, plus the parent account. */
  needsMembership_(users, companyId, superEmail) {
    const any = {}, here = {};
    if (Companies.sheetHas_(CONFIG.SHEETS.MEMBERSHIPS)) {
      Companies.memberships_().forEach(function (m) { any[m.email] = true; if (m.companyId === companyId) here[m.email] = true; });
    }
    return users.filter(function (u) { return u.email === superEmail ? !here[u.email] : !any[u.email]; });
  },

  /** What would change, without changing anything. */
  plan_() {
    const s = CompanyMigration.settings_();
    const existing = CompanyMigration.initialCompany_(s.name);
    const users = Users.sheetExists_() ? Users.table_() : [];
    const unstamped = {};
    Tenant.runAll(function () {
      Tenant.sheets_().forEach(function (name) {
        if (!Companies.sheetHas_(name)) { unstamped[name] = 0; return; }
        const hasCol = SheetsManager.getHeaders(name).indexOf('company_id') !== -1;
        unstamped[name] = SheetsManager.readAll_(name).filter(function (r) { return !hasCol || !Util.str(r.company_id); }).length;
      });
    });
    return {
      company: { name: existing ? existing.name : s.name, id: existing ? existing.companyId : '(new: COMP_001 or next free)', exists: Boolean(existing) },
      super_admin: s.email, accounts: users.length,
      accounts_to_create: CompanyMigration.unlisted_(users).map(function (u) { return u.email + ' (' + u.role + ')'; }),
      accounts_to_membership: CompanyMigration.needsMembership_(users, existing ? existing.companyId : '', s.email).map(function (u) { return u.email + ' -> ' + (u.email === s.email ? 'SUPER_ADMIN + company ADMIN' : 'company ' + (u.role === ROLE.ADMIN ? 'ADMIN' : 'USER')); }),
      rows_to_stamp: unstamped,
    };
  },

  /** Gives every row that holds data and has no company the given one. Returns sheet name -> rows changed. */
  stamp_(companyId) {
    const stamped = {};
    Tenant.runAll(function () {
      Tenant.sheets_().forEach(function (name) {
        if (!Companies.sheetHas_(name)) return;
        const headers = SheetsManager.getHeaders(name);
        const col = headers.indexOf('company_id');
        const sheet = SheetsManager.getSheet(name);
        const last = sheet.getLastRow();
        if (col === -1 || last < 2) { stamped[name] = 0; return; }
        const range = sheet.getRange(2, col + 1, last - 1, 1);
        let n = 0;
        // Only rows that hold data get an id (an empty row stays empty).
        const anyData = sheet.getRange(2, 1, last - 1, Math.min(headers.length, 3)).getValues();
        const values = range.getValues().map(function (r, i) {
          const hasData = anyData[i].some(function (v) { return v !== '' && v !== null; });
          if (hasData && !Util.str(r[0])) { n++; return [companyId]; }
          return [r[0]];
        });
        if (n) range.setValues(values);
        stamped[name] = n;
      });
    });
    return stamped;
  },

  apply_() {
    const s = CompanyMigration.settings_();
    return DashboardAPI.withLock_(function () {
      if (Runner.running_() || Runner.jobs_().length) throw new Error('A search run is in progress. Wait for it to finish (or stop it), then run this again.');
      const plan = CompanyMigration.plan_();
      // 1. Backup copy of the whole spreadsheet (in the same Drive folder as the original).
      const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd HHmm');
      const backup = SheetsManager.getSpreadsheet().copy('Business Lead Finder (backup before multi-company ' + stamp + ')');
      // 2. Sheets and columns.
      Companies.ensureSheets_();
      Users.ensureSheet_();
      Users.invalidate_();
      const now = new Date();
      // 3. The company's id is reserved now; its row is written LAST. Until that row exists nothing is filtered, so a
      //    failure or time-out part-way leaves the dashboard working as before, and running again finishes the job.
      const existing = CompanyMigration.initialCompany_(s.name);
      const company = { companyId: existing ? existing.companyId : (Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID)) || Companies.nextId_()), name: existing ? existing.name : s.name };
      Settings.set(MIGRATION_PROPS.COMPANY_ID, company.companyId);
      // Old allowlist emails that never signed in get an account first.
      CompanyMigration.unlisted_(Users.table_()).forEach(function (u) {
        SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
          user_id: Util.shortId('USR'), full_name: '', email: u.email, role: u.role, account_status: ACCOUNT_STATUS.ACTIVE,
          permissions: u.role === ROLE.ADMIN ? '' : USER_DEFAULT_PERMISSIONS.join(','), created_at: now, updated_at: now, last_login: '', google_sub: '',
        }]);
        Users.invalidate_();
      });
      // 4. The parent account.
      let sup = Users.byEmail_(s.email);
      if (!sup) {
        SheetsManager.appendObjects(CONFIG.SHEETS.USERS, [{
          user_id: Util.shortId('USR'), full_name: '', email: s.email, role: ROLE.SUPER_ADMIN, account_status: ACCOUNT_STATUS.ACTIVE,
          permissions: '', created_at: now, updated_at: now, last_login: '', google_sub: '',
        }]);
      } else if (sup.role !== ROLE.SUPER_ADMIN) {
        Users.setFields_(s.email, { role: ROLE.SUPER_ADMIN, permissions: '' });
      }
      Users.invalidate_();
      // 5. Memberships for every account (never duplicated).
      const rows = [];
      CompanyMigration.needsMembership_(Users.table_(), company.companyId, s.email).forEach(function (u) {
        const isSuperAcct = u.email === s.email;
        rows.push({
          membership_id: Util.shortId('MEM'), company_id: company.companyId, user_id: u.userId, user_email: u.email,
          company_role: isSuperAcct || u.role === ROLE.ADMIN ? COMPANY_ROLE.ADMIN : COMPANY_ROLE.USER,
          permissions: isSuperAcct || u.role === ROLE.ADMIN ? '' : u.permissions.join(','),
          membership_status: u.status === ACCOUNT_STATUS.ACTIVE ? 'ACTIVE' : 'INACTIVE', created_at: now, updated_at: now,
        });
      });
      if (rows.length) SheetsManager.appendObjects(CONFIG.SHEETS.MEMBERSHIPS, rows);
      Companies.invalidate_();
      // 6. Stamp company_id on rows that have none (unfiltered read: this runs as the system).
      const stamped = CompanyMigration.stamp_(company.companyId);
      // 7. The company itself, then anything added while this ran.
      if (!existing) {
        SheetsManager.appendObjects(CONFIG.SHEETS.COMPANIES, [{
          company_id: company.companyId, company_name: s.name, display_name: s.name, logo_url: '', status: COMPANY_STATUS.ACTIVE,
          primary_admin_user_id: '', created_at: now, updated_at: now, created_by: s.email, notes: 'Created by the multi-company migration; owns all data that existed before.',
        }]);
        Companies.invalidate_();
        const later = CompanyMigration.stamp_(company.companyId);
        Object.keys(later).forEach(function (k) { stamped[k] += later[k]; });
      }
      Companies.log_(Users.noAccess_(s.email), 'MIGRATION_APPLIED', 'Existing data assigned to "' + company.name + '"', company.companyId, { rows: stamped }, company.companyId);
      return { backup_url: backup.getUrl(), company_id: company.companyId, memberships_added: rows.length, rows_stamped: stamped, plan: plan };
    });
  },
};

/** Editor: shows what the migration would do. Changes nothing. */
function previewMultiCompanyMigration() {
  Logger.log(JSON.stringify(CompanyMigration.plan_(), null, 2));
}

/** Editor: backs up the spreadsheet, then migrates. Safe to run twice. */
function runMultiCompanyMigration() {
  const r = CompanyMigration.apply_();
  Logger.log('Backup: ' + r.backup_url);
  Logger.log('Company ' + r.company_id + ': ' + r.memberships_added + ' memberships added. Rows stamped: ' + JSON.stringify(r.rows_stamped));
}
