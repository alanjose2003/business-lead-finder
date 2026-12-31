/**
 * Config.js
 * ---------------------------------------------------------------
 * Central settings for Business Lead Finder, plus three helpers:
 *   - Util                 : small shared helper functions
 *   - Settings             : reads/writes Script Properties (secrets + automation settings)
 *   - ConfigurationManager : reads the "Search Config" sheet
 *
 * Only plain objects are defined here, nothing runs when the file loads,
 * so the order of files in the Apps Script editor does not matter.
 */

const SHEET_NAMES = Object.freeze({
  LEADS: 'Qualified Leads',
  REVIEW: 'Review Required',
  SEARCH_CONFIG: 'Search Config',
  LOGS: 'Execution Logs',
  INDEX: 'Processed Index',
  CUSTOM_STATUSES: 'User Lead Statuses',
  SAVED_FILTERS: 'Saved Filters',
  USERS: 'Users',
  FOLLOW_UPS: 'Follow-up Activity',
  COMPANIES: 'Companies',
  MEMBERSHIPS: 'Company Memberships',
  ACTIVITY_LOGS: 'Activity Logs',
  SUPPORT: 'Support Messages',
  // WhatsApp storage (WhatsApp.js): listed so the unused-tab cleanup never deletes them.
  WA_CONVERSATIONS: 'WA Conversations',
  WA_MESSAGES: 'WA Messages',
  WA_CONSENT: 'WA Consent',
  WA_CONTACTS: 'WA Contacts',
  WA_TEMPLATES: 'WA Templates',
});

const CONFIG = Object.freeze({
  APP_NAME: 'Business Lead Finder',
  SPREADSHEET_NAME: 'Business Lead Finder',
  TIMEZONE: 'Asia/Kolkata',
  DATE_FORMAT: 'yyyy-MM-dd HH:mm:ss',       // used by Utilities.formatDate
  SHEET_DATE_FORMAT: 'yyyy-mm-dd hh:mm:ss', // used for date cells in the sheet
  DEFAULT_COUNTRY: 'India',
  DEFAULT_MAX_RESULTS: 100,
  MAX_RESULTS_LIMIT: 500,
  ALL_RESULTS: 100000, // the "All results" choice: the search runs until the sources have no more
  MIN_RADIUS_METERS: 500,
  MAX_RADIUS_METERS: 50000,

  SHEETS: SHEET_NAMES,

  WEBSITE_STATUS: Object.freeze({
    FOUND: 'WEBSITE_FOUND',
    NONE: 'NO_WEBSITE_FOUND',
    NOT_VERIFIED: 'NOT_VERIFIED',
  }),

  LEAD_PRIORITY: Object.freeze({ HIGH: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW' }),

  LEAD_STATUSES: Object.freeze([
    'NEW', 'CONTACTED', 'FOLLOW_UP', 'INTERESTED', 'NOT_INTERESTED', 'CONVERTED', 'INVALID',
  ]),

  REVIEW_STATUSES: Object.freeze([
    'PENDING', 'CONFIRMED_NO_WEBSITE', 'HAS_WEBSITE', 'DISCARDED',
  ]),

  EXECUTION_STATUS: Object.freeze({
    RUNNING: 'RUNNING', SUCCESS: 'SUCCESS', PARTIAL: 'PARTIAL', FAILED: 'FAILED',
  }),

  // Schedule name -> hours between runs
  SCHEDULES: Object.freeze({
    HOURLY: 1, EVERY_2_HOURS: 2, EVERY_6_HOURS: 6, EVERY_12_HOURS: 12, DAILY: 24, WEEKLY: 168,
  }),

  // Script Property keys
  PROPS: Object.freeze({
    SPREADSHEET_ID: 'SPREADSHEET_ID',
    SCHEDULE: 'SCHEDULE',
    AUTOMATION_ENABLED: 'AUTOMATION_ENABLED',
    BATCH_SIZE: 'BATCH_SIZE',
    MAX_RUNTIME_SECONDS: 'MAX_RUNTIME_SECONDS',
    GEOAPIFY_API_KEY: 'GEOAPIFY_API_KEY', // secret: set by hand in Script Properties
    DAILY_CREDIT_BUDGET: 'DAILY_CREDIT_BUDGET',
    SEARCH_RADIUS_METERS: 'SEARCH_RADIUS_METERS',
    LEAD_SCORING_RULES: 'LEAD_SCORING_RULES', // optional JSON override, see LeadScoring.js
    USER_AGENT: 'USER_AGENT',
    ALLOWED_EMAILS: 'ALLOWED_EMAILS',     // legacy allowlist: these accounts become USER (never ADMIN) on first sign-in
    ADMIN_EMAILS: 'ADMIN_EMAILS',         // initial administrators (comma-separated); see Users.js
    GOOGLE_CLIENT_ID: 'GOOGLE_CLIENT_ID', // set in a later phase
    OVERTURE_PROJECT_ID: 'OVERTURE_PROJECT_ID',             // Google Cloud project for BigQuery (Overture.js)
    OVERTURE_ENABLED: 'OVERTURE_ENABLED',
    OVERTURE_DISCOVERY: 'OVERTURE_DISCOVERY', // 'false': use Overture only to fill gaps, not to find businesses
    OVERTURE_MAX_GB_PER_QUERY: 'OVERTURE_MAX_GB_PER_QUERY',
    OVERTURE_MONTHLY_GB: 'OVERTURE_MONTHLY_GB',
  }),

  // Defaults written to Script Properties by setup() if missing
  DEFAULT_PROPS: Object.freeze({
    SCHEDULE: 'EVERY_6_HOURS',
    AUTOMATION_ENABLED: 'false',
    BATCH_SIZE: '20',
    MAX_RUNTIME_SECONDS: '270', // stop at 4.5 min, safely under the 6-min limit
    DAILY_CREDIT_BUDGET: '2500', // Geoapify free plan gives 3,000/day; keep a safety margin
    SEARCH_RADIUS_METERS: '10000', // used when a city has no boundary in OpenStreetMap
    USER_AGENT: 'BusinessLeadFinder/1.0 (Google Apps Script)',
    OVERTURE_MAX_GB_PER_QUERY: '100', // compared with BigQuery's worst-case estimate; real use is far lower
    OVERTURE_MONTHLY_GB: '900', // BigQuery's free sandbox allows 1,024 GB a month
  }),

  // Sheet layouts. Columns are matched by header name, so order is flexible.
  SCHEMAS: Object.freeze({
    [SHEET_NAMES.LEADS]: {
      columns: [
        'business_id', 'business_name', 'category', 'phone', 'email', 'address',
        'city', 'district', 'state', 'country', 'website_url', 'website_status',
        'lead_priority', 'source', 'source_url', 'discovered_at', 'last_updated', 'lead_status',
        // Added in Phase 4 (appended, so existing data is not moved):
        'find_contact_url', 'verification_notes', 'social_links',
        // Added with the category list (appended; "source" is the discovery source):
        'main_category', 'subcategory', 'search_location', 'latitude', 'longitude', 'last_verified',
        // Added with follow-up reminders (appended). Dates without a time are yyyy-MM-dd text.
        'remarks', 'follow_up_date', 'alert_enabled', 'alert_email',
        'reminder_sent_for', 'reminder_sent_at', 'reminder_status', 'notification_status',
        // Added with user roles (appended): who the lead belongs to. Blank = not assigned yet (administrators only).
        'owner_email',
        // Added with team activity (appended): who started the search that found this business. Never changed afterwards.
        'discovered_by_user_id', 'discovered_by_name', 'discovered_by_email', 'discovery_execution_id', 'discovery_config_id',
        // Added with multi-company (appended): the company that owns the row. Blank = not assigned to a company yet (Creztio only).
        'company_id',
      ],
      dateColumns: ['discovered_at', 'last_updated', 'last_verified', 'reminder_sent_at'],
      numberColumns: [],
      listColumns: {
        lead_status: ['NEW', 'CONTACTED', 'FOLLOW_UP', 'INTERESTED', 'NOT_INTERESTED', 'CONVERTED', 'INVALID'],
        lead_priority: ['HIGH', 'MEDIUM', 'LOW'],
        alert_enabled: ['TRUE', 'FALSE'],
      },
    },
    [SHEET_NAMES.REVIEW]: {
      columns: [
        'business_id', 'business_name', 'category', 'phone', 'email', 'address',
        'city', 'district', 'state', 'country', 'website_url', 'website_status',
        'verification_notes', 'source', 'source_url', 'discovered_at', 'last_updated', 'review_status',
        // Added in Phase 4:
        'find_contact_url', 'social_links',
        // Added with the category list:
        'main_category', 'subcategory', 'search_location', 'latitude', 'longitude', 'last_verified',
        'owner_email',
        // Added with team activity (appended): who started the search that found this business. Never changed afterwards.
        'discovered_by_user_id', 'discovered_by_name', 'discovered_by_email', 'discovery_execution_id', 'discovery_config_id',
        // Added with multi-company (appended): the company that owns the row. Blank = not assigned to a company yet (Creztio only).
        'company_id',
      ],
      dateColumns: ['discovered_at', 'last_updated', 'last_verified'],
      numberColumns: [],
      listColumns: {
        review_status: ['PENDING', 'CONFIRMED_NO_WEBSITE', 'HAS_WEBSITE', 'DISCARDED'],
      },
    },
    [SHEET_NAMES.SEARCH_CONFIG]: {
      columns: [
        'config_id', 'business_category', 'target_city', 'target_district', 'target_state',
        'country', 'search_keywords', 'max_results', 'enabled', 'last_executed', 'next_execution',
        // Added with the category list (names from Categories.js, comma-separated):
        'main_categories', 'subcategories', 'radius_meters',
        'owner_email',
        // Added with multi-company (appended): the company that owns the row. Blank = not assigned to a company yet (Creztio only).
        'company_id',
      ],
      dateColumns: ['last_executed', 'next_execution'],
      numberColumns: ['max_results', 'radius_meters'],
      listColumns: { enabled: ['TRUE', 'FALSE'] },
    },
    [SHEET_NAMES.LOGS]: {
      columns: [
        'execution_id', 'execution_start', 'execution_end', 'category', 'location',
        'total_discovered', 'total_processed', 'websites_found', 'no_website_found',
        'review_required', 'new_leads_inserted', 'duplicates_skipped', 'failed_records',
        'execution_status', 'config_id', 'error_message',
        'category_breakdown', // added with the category list: results per subcategory and source
        'owner_email',        // added with user roles: the owner of the search that made this run
        // Added with multi-company (appended): the company that owns the row. Blank = not assigned to a company yet (Creztio only).
        'company_id',
      ],
      dateColumns: ['execution_start', 'execution_end'],
      numberColumns: [
        'total_discovered', 'total_processed', 'websites_found', 'no_website_found',
        'review_required', 'new_leads_inserted', 'duplicates_skipped', 'failed_records',
      ],
      listColumns: {},
    },
    [SHEET_NAMES.INDEX]: {
      // lat / lon added with Overture (appended): finds the same shop listed by both sources
      columns: ['business_id', 'business_name', 'website_status', 'website_url', 'config_id', 'checked_at', 'lat', 'lon', 'company_id', 'owner_email',
        // contact and category details, filled for businesses that have a website (appended)
        'phone', 'email', 'address', 'city', 'state', 'main_category', 'subcategory', 'category'],
      dateColumns: ['checked_at'],
      numberColumns: [],
      listColumns: {},
      hidden: true,
    },
    [SHEET_NAMES.CUSTOM_STATUSES]: {
      columns: [
        'user_email',
        'status',
        'created_at',
      ],
      dateColumns: ['created_at'],
      numberColumns: [],
      listColumns: {},
    },
    // Dashboard accounts and their roles (Users.js). Permissions: comma-separated names; ADMIN implies all.
    [SHEET_NAMES.USERS]: {
      columns: ['user_id', 'full_name', 'email', 'role', 'account_status', 'permissions', 'created_at', 'updated_at', 'last_login', 'google_sub'],
      dateColumns: ['created_at', 'updated_at', 'last_login'],
      numberColumns: [],
      listColumns: { role: ['SUPER_ADMIN', 'ADMIN', 'USER'], account_status: ['ACTIVE', 'INACTIVE'] },
    },
    // Multi-company (Companies.js). The company id is stable (COMP_001...); the name can change.
    [SHEET_NAMES.COMPANIES]: {
      columns: ['company_id', 'company_name', 'display_name', 'logo_url', 'status', 'primary_admin_user_id', 'created_at', 'updated_at', 'created_by', 'notes', 'phone', 'address', 'company_code'],
      dateColumns: ['created_at', 'updated_at'],
      numberColumns: [],
      listColumns: { status: ['PROVISIONING', 'ACTIVE', 'INACTIVE'] },
    },
    [SHEET_NAMES.MEMBERSHIPS]: {
      columns: ['membership_id', 'company_id', 'user_id', 'user_email', 'company_role', 'permissions', 'membership_status', 'created_at', 'updated_at', 'user_code', 'spreadsheet_id'],
      dateColumns: ['created_at', 'updated_at'],
      numberColumns: [],
      listColumns: { company_role: ['ADMIN', 'USER'], membership_status: ['ACTIVE', 'INACTIVE'] },
    },
    [SHEET_NAMES.SUPPORT]: {
      columns: ['message_id', 'thread_id', 'company_id', 'user_email', 'sender_email', 'sender_name', 'from_support', 'body', 'created_at', 'read_at'],
      dateColumns: ['created_at', 'read_at'],
      numberColumns: [],
      listColumns: {},
    },
    [SHEET_NAMES.ACTIVITY_LOGS]: {
      columns: ['activity_id', 'company_id', 'user_id', 'user_email', 'user_name', 'activity_type', 'description', 'related_entity_id', 'timestamp', 'metadata'],
      dateColumns: ['timestamp'],
      numberColumns: [],
      listColumns: {},
    },
    // One row per follow-up (FollowUpLog in TeamActivity.js): kept after it is completed, cancelled or moved, so the history stays.
    [SHEET_NAMES.FOLLOW_UPS]: {
      columns: [
        'follow_up_id', 'lead_id', 'business_name', 'category', 'phone', 'search_location',
        'discovered_by_user_id', 'discovered_by_name', 'discovered_by_email',
        'created_by_user_id', 'created_by_name', 'created_by_email',
        'assigned_to_user_id', 'assigned_to_name', 'assigned_to_email',
        'follow_up_date', 'follow_up_time', 'remark', 'state',
        'created_at', 'updated_at', 'completed_at', 'completed_by_user_id', 'completed_by_name', 'completed_by_email',
        'rescheduled_at', 'previous_follow_up_date', 'reschedule_count', 'cancelled_at',
        'company_id',
      ],
      dateColumns: ['created_at', 'updated_at', 'completed_at', 'rescheduled_at', 'cancelled_at'],
      numberColumns: ['reschedule_count'],
      listColumns: { state: ['OPEN', 'COMPLETED', 'CANCELLED'] },
    },
    // Per-user New Search filters (SavedFilters.js). filter_json holds the form values.
    [SHEET_NAMES.SAVED_FILTERS]: {
      columns: ['user_email', 'filter_id', 'name', 'filter_json', 'created_at', 'updated_at'],
      dateColumns: ['created_at', 'updated_at'],
      numberColumns: [],
      listColumns: {},
    },
  }),
});

/* ------------------------------------------------------------------ */
/* Util: small shared helpers                                          */
/* ------------------------------------------------------------------ */
const Util = {
  str(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  },

  bool(value) {
    if (value === true) return true;
    if (value === false || value === null || value === undefined) return false;
    return ['true', 'yes', 'y', '1', 'on'].indexOf(String(value).trim().toLowerCase()) !== -1;
  },

  int(value, fallback) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : fallback;
  },

  date(value) {
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (value === null || value === undefined || value === '') return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  },

  formatDate(date) {
    return date ? Utilities.formatDate(date, CONFIG.TIMEZONE, CONFIG.DATE_FORMAT) : '';
  },

  shortId(prefix) {
    return prefix + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  },

  /** Lower-case id for social profile and task rows, e.g. "stask_1a2b3c4d5e6f" (same style the dashboard's task ids use). */
  id(prefix) {
    return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  },

  /** First value that is not empty, as a trimmed string ('' if none). */
  firstNonEmpty() {
    for (let i = 0; i < arguments.length; i++) {
      const s = Util.str(arguments[i]);
      if (s) return s;
    }
    return '';
  },

  /** Short stable hash, e.g. for Script Property keys. */
  hash(text) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(text), Utilities.Charset.UTF_8);
    return bytes.map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); }).join('');
  },
};

/* ------------------------------------------------------------------ */
/* Settings: Script Properties (never stored in code or GitHub)        */
/* ------------------------------------------------------------------ */
const Settings = {
  /** Set only while a dashboard request runs (DashboardAPI.handle): each property is then fetched once. Long runs always read the live value. */
  memo_: null,

  get(key) {
    const memo = Settings.memo_;
    const value = memo && key in memo ? memo[key] : PropertiesService.getScriptProperties().getProperty(key);
    if (memo) memo[key] = value;
    if (value !== null && value !== '') return value;
    return Object.prototype.hasOwnProperty.call(CONFIG.DEFAULT_PROPS, key)
      ? CONFIG.DEFAULT_PROPS[key]
      : null;
  },

  getNumber(key, fallback) {
    const n = Number(Settings.get(key));
    return Number.isFinite(n) ? n : fallback;
  },

  getBoolean(key) {
    return Util.bool(Settings.get(key));
  },

  getList(key) {
    return Util.str(Settings.get(key))
      .split(',')
      .map(function (s) { return s.trim().toLowerCase(); })
      .filter(Boolean);
  },

  require(key) {
    const value = Settings.get(key);
    if (!value) {
      throw new Error('Missing Script Property "' + key +
        '". Add it in Apps Script: Project Settings → Script Properties.');
    }
    return value;
  },

  set(key, value) {
    if (Settings.memo_) delete Settings.memo_[key];
    PropertiesService.getScriptProperties().setProperty(key, String(value));
  },

  /** Writes any missing default properties. Never overwrites existing ones. */
  ensureDefaults() {
    const props = PropertiesService.getScriptProperties();
    const existing = props.getProperties();
    const missing = {};
    Object.keys(CONFIG.DEFAULT_PROPS).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(existing, key)) missing[key] = CONFIG.DEFAULT_PROPS[key];
    });
    if (Object.keys(missing).length) props.setProperties(missing, false);
    return Object.keys(missing);
  },
};

/* ------------------------------------------------------------------ */
/* ConfigurationManager: reads the "Search Config" sheet               */
/* ------------------------------------------------------------------ */
const ConfigurationManager = {
  /** All non-blank config rows, normalised. Assigns a config_id where missing. */
  getAllConfigs() {
    const sheetName = CONFIG.SHEETS.SEARCH_CONFIG;
    const rows = SheetsManager.readObjects(sheetName);
    const configs = [];

    rows.forEach(function (row) {
      const hasContent = Util.str(row.business_category) || Util.str(row.target_city) ||
        Util.str(row.target_district) || Util.str(row.target_state);
      if (!hasContent) return;

      if (!Util.str(row.config_id)) {
        row.config_id = Util.shortId('CFG');
        SheetsManager.updateRow(sheetName, row._row, { config_id: row.config_id });
      }
      configs.push(ConfigurationManager.normalize_(row));
    });
    // Background runs (no company selected) only ever work on searches of an ACTIVE company; a search with no company
    // waits for the parent to assign it, and an inactive company's searches stop generating leads.
    if (Tenant.current_ === null && Companies.enabled()) return configs.filter(function (c) { return c.companyId && Companies.mayRun(c.companyId); });
    return configs;
  },

  /** Enabled configs with no validation errors. */
  getEnabledConfigs() {
    return ConfigurationManager.getAllConfigs().filter(function (c) {
      return c.enabled && c.errors.length === 0;
    });
  },

  /** Enabled configs whose next_execution is empty or in the past, oldest first. */
  getDueConfigs(now) {
    const nowMs = (now || new Date()).getTime();
    return ConfigurationManager.getEnabledConfigs()
      .filter(function (c) { return !c.nextExecution || c.nextExecution.getTime() <= nowMs; })
      .sort(function (a, b) {
        const ta = a.nextExecution ? a.nextExecution.getTime() : 0;
        const tb = b.nextExecution ? b.nextExecution.getTime() : 0;
        return ta - tb;
      });
  },

  getConfigById(configId) {
    const id = Util.str(configId);
    return ConfigurationManager.getAllConfigs().find(function (c) { return c.configId === id; }) || null;
  },

  /** Records a run. Looks the row up by config_id so it is safe if rows were moved. */
  markExecuted(configId, executedAt, nextExecution) {
    return SheetsManager.updateRowByKey(CONFIG.SHEETS.SEARCH_CONFIG, 'config_id', configId, {
      last_executed: executedAt,
      next_execution: nextExecution,
    });
  },

  /**
   * Next run time based on the SCHEDULE Script Property.
   * startedAt: when the finished job started (optional). Time-driven triggers fire at
   * about the same minute each interval, so "finish time + interval" was always a few
   * minutes after the next trigger: that trigger found nothing due and an hourly
   * search ran only every second hour. The next run is therefore counted from the
   * job's start, less a margin for trigger timing (15 min, or a quarter of the
   * interval), but never sooner than half an interval after the job ended.
   */
  computeNextExecution(fromDate, startedAt) {
    const schedule = Settings.get(CONFIG.PROPS.SCHEDULE);
    const hours = CONFIG.SCHEDULES[schedule] || CONFIG.SCHEDULES.EVERY_6_HOURS;
    const interval = hours * 60 * 60 * 1000;
    const end = (fromDate || new Date()).getTime();
    const start = startedAt && startedAt <= end ? startedAt : end;
    const margin = Math.min(15 * 60 * 1000, interval / 4);
    return new Date(Math.max(start + interval - margin, end + interval / 2));
  },

  /** After the schedule changes: brings enabled searches planned later than one new interval forward. */
  capNextExecution(now) {
    const latest = ConfigurationManager.computeNextExecution(now);
    ConfigurationManager.getEnabledConfigs().forEach(function (c) {
      if (c.nextExecution && c.nextExecution.getTime() > latest.getTime()) {
        SheetsManager.updateRowByKey(CONFIG.SHEETS.SEARCH_CONFIG, 'config_id', c.configId, { next_execution: latest });
      }
    });
  },

  validate(config) {
    const errors = [];
    if (!config.category && !config.subcategories.length) errors.push('choose categories, or type a business_category');
    if (config.unknownCategories.length) {
      errors.push('unknown categories: ' + config.unknownCategories.join(', ') + ' (use the names from the dashboard list)');
    }
    if (config.radiusMeters && (config.radiusMeters < CONFIG.MIN_RADIUS_METERS || config.radiusMeters > CONFIG.MAX_RADIUS_METERS)) {
      errors.push('radius_meters must be empty or between ' + CONFIG.MIN_RADIUS_METERS + ' and ' + CONFIG.MAX_RADIUS_METERS);
    }
    if (!config.city && !config.district && !config.state) {
      errors.push('set at least one of target_city, target_district or target_state');
    }
    return errors;
  },

  normalize_(row) {
    const maxResults = Util.int(row.max_results, CONFIG.DEFAULT_MAX_RESULTS);
    const config = {
      row: row._row,
      configId: Util.str(row.config_id),
      category: Util.str(row.business_category),
      city: Util.str(row.target_city),
      district: Util.str(row.target_district),
      state: Util.str(row.target_state),
      country: Util.str(row.country) || CONFIG.DEFAULT_COUNTRY,
      keywords: Util.str(row.search_keywords).split(',')
        .map(function (s) { return s.trim(); })
        .filter(Boolean),
      maxResults: maxResults >= CONFIG.ALL_RESULTS ? CONFIG.ALL_RESULTS : Math.min(Math.max(maxResults, 1), CONFIG.MAX_RESULTS_LIMIT),
      enabled: Util.bool(row.enabled),
      lastExecuted: Util.date(row.last_executed),
      nextExecution: Util.date(row.next_execution),
      radiusMeters: Math.max(Util.int(row.radius_meters, 0), 0),
      ownerEmail: Util.str(row.owner_email).toLowerCase(),
      companyId: Util.str(row.company_id),
    };
    // Category list (main_categories / subcategories columns). Empty: the
    // free-text business_category is searched, as before.
    const selection = Categories.expand(row.main_categories, row.subcategories);
    config.mainCategories = selection.mains;
    config.subcategories = selection.subs;
    config.allCategories = selection.all;
    config.unknownCategories = selection.unknown;
    if (selection.subs.length) config.category = Categories.label(selection); // always matches the list
    config.locationLabel = [config.city, config.district, config.state, config.country]
      .filter(Boolean).join(', ');
    config.errors = ConfigurationManager.validate(config);
    return config;
  },
};
