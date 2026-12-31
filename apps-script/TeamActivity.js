/**
 * TeamActivity.js
 * ---------------------------------------------------------------
 * Administrator monitoring of the whole team: who discovered which leads, and who follows up.
 *
 * Discovery attribution
 *   Every lead and review item found by a search carries discovered_by_* (the owner of the search that found it),
 *   discovery_execution_id and discovery_config_id. They are written once, by the run, and never changed later.
 *   Rows from before this feature have none of them: they are "Unattributed" and no owner is invented.
 *   A business that was already known is skipped by the duplicate check, so the first discoverer stays. The skip is
 *   counted per run (duplicates_skipped in Execution Logs, which carries the run owner) and shown as "Duplicate attempts".
 *
 * Follow-ups
 *   The follow-up date, remark and reminder stay on the lead row exactly as before (that is what the Remark box,
 *   the calendar and the reminder emails use). FollowUpLog adds a history in the "Follow-up Activity" sheet: one
 *   row per follow-up, kept after it is completed, cancelled or moved. It is updated from the same place the lead
 *   is saved (DashboardAPI.updateLead_), so there is one system, not two.
 *
 *   Status is worked out when asked, never stored, so "Missed" is right even when nobody opens the dashboard:
 *     Completed / Cancelled   the stored state
 *     Missed                  open, and its date is before today (a date-only follow-up is missed only after its day ends)
 *     Due Today               open, and its date is today
 *     Rescheduled             open, moved at least once, and its new date is after today
 *     Upcoming                open, never moved, and its date is after today
 *   "Today" is the business day in CONFIG.TIMEZONE. A follow-up has a date only (follow_up_time stays blank).
 *
 *   Completion % = Completed / (Completed + Missed + Due Today) for one person. Cancelled and not-yet-due follow-ups
 *   are left out, so someone is not marked down for work that is not due yet.
 *
 *   Active user = signed in, discovered a lead, started a run, or changed a follow-up in the last 7 days.
 *
 * Every action here is for administrators only (checked again in requireAdmin_, on top of the permission map).
 */

const FOLLOW_STATUS = Object.freeze({
  UPCOMING: 'UPCOMING', DUE_TODAY: 'DUE_TODAY', MISSED: 'MISSED', COMPLETED: 'COMPLETED', RESCHEDULED: 'RESCHEDULED', CANCELLED: 'CANCELLED',
});
const ACTIVE_DAYS = 7;

/* ------------------------------------------------------------------ */
/* Follow-up history                                                   */
/* ------------------------------------------------------------------ */
const FollowUpLog = {
  today_() { return FollowUps.today_(); },

  sheetExists_() {
    const sheet = SheetsManager.getSpreadsheet().getSheetByName(CONFIG.SHEETS.FOLLOW_UPS);
    return Boolean(sheet && sheet.getLastColumn() > 0);
  },

  /** Creates the sheet on first use and fills it from the follow-ups that already exist on leads (once). */
  ensureSheet_() {
    const name = CONFIG.SHEETS.FOLLOW_UPS;
    if (FollowUpLog.sheetExists_()) { SheetsManager.addMissingColumns(name); return false; }
    SheetsManager.ensureSheet_(SheetsManager.getSpreadsheet(), name, CONFIG.SCHEMAS[name]);
    FollowUpLog.backfill_();
    return true;
  },

  rows_() { return FollowUpLog.sheetExists_() ? SheetsManager.readObjects(CONFIG.SHEETS.FOLLOW_UPS) : []; },

  /** { id, name, email } of an account (blank when unknown). The name is the stored one, else the part before @. */
  who_(email) {
    const e = Util.str(email).toLowerCase();
    if (!e) return { id: '', name: '', email: '' };
    const rec = Users.byEmail_(e);
    return { id: rec ? rec.userId : '', name: (rec && rec.name) || e.split('@')[0], email: e };
  },

  snapshot_(lead) {
    const by = Util.str(lead.discovered_by_email).toLowerCase();
    return {
      lead_id: Util.str(lead.business_id), business_name: Util.str(lead.business_name),
      category: Util.firstNonEmpty(lead.subcategory, lead.main_category, lead.category),
      phone: Util.str(lead.phone), search_location: Util.firstNonEmpty(lead.search_location, lead.city),
      discovered_by_user_id: Util.str(lead.discovered_by_user_id), discovered_by_name: Util.str(lead.discovered_by_name), discovered_by_email: by,
    };
  },

  newRow_(lead, date, remark, actorEmail, createdAt) {
    const who = FollowUpLog.who_(actorEmail);
    return Object.assign(FollowUpLog.snapshot_(lead), {
      follow_up_id: Util.shortId('FU'),
      created_by_user_id: who.id, created_by_name: who.name, created_by_email: who.email,
      assigned_to_user_id: who.id, assigned_to_name: who.name, assigned_to_email: who.email, // for now the person who sets it; the columns allow reassignment later
      follow_up_date: date, follow_up_time: '', remark: Util.str(remark), state: 'OPEN',
      created_at: createdAt || new Date(), updated_at: new Date(), reschedule_count: 0,
    });
  },

  /** Records for follow-ups that already sit on leads (before this sheet existed). Safe to run twice. */
  backfill_() {
    const have = {};
    FollowUpLog.rows_().forEach(function (r) { if (Util.str(r.state) === 'OPEN') have[Util.str(r.lead_id)] = true; });
    const out = [];
    UserFiles.wholeCompany(function () { return SheetsManager.readObjects(CONFIG.SHEETS.LEADS); }).forEach(function (lead) {
      const date = FollowUps.dateOnly(lead.follow_up_date);
      const id = Util.str(lead.business_id);
      if (!date || have[id]) return;
      const row = FollowUpLog.newRow_(lead, date, lead.remarks, Util.str(lead.alert_email), Util.date(lead.last_updated));
      if (/^DONE/.test(Util.str(lead.notification_status))) {
        const who = FollowUpLog.who_(Util.str(lead.alert_email));
        Object.assign(row, { state: 'COMPLETED', completed_at: Util.date(lead.last_updated) || new Date(), completed_by_user_id: who.id, completed_by_name: who.name, completed_by_email: who.email });
      }
      out.push(row);
    });
    if (out.length) SheetsManager.appendObjects(CONFIG.SHEETS.FOLLOW_UPS, out);
    return out.length;
  },

  /**
   * Keeps the history in step with a lead save. before/after are the lead row before and after (after has the new
   * follow_up_date, remarks and notification_status). Never throws: the lead save must not fail because of this.
   * Call inside the lock that saved the lead.
   */
  sync_(before, after, actorEmail) {
    try {
      const oldDate = FollowUps.dateOnly(before.follow_up_date), newDate = FollowUps.dateOnly(after.follow_up_date);
      const doneNow = /^DONE/.test(Util.str(after.notification_status)) && !/^DONE/.test(Util.str(before.notification_status));
      const remarkChanged = Util.str(after.remarks) !== Util.str(before.remarks);
      if (oldDate === newDate && !doneNow && !remarkChanged) return;
      FollowUpLog.ensureSheet_();
      const id = Util.str(after.business_id);
      const name = CONFIG.SHEETS.FOLLOW_UPS;
      let open = FollowUpLog.rows_().filter(function (r) { return Util.str(r.lead_id) === id && Util.str(r.state) === 'OPEN'; })[0] || null;
      const now = new Date();
      const actor = FollowUpLog.who_(actorEmail);

      if (newDate !== oldDate) {
        if (!newDate) {
          if (open) SheetsManager.updateRow(name, open._row, { state: 'CANCELLED', cancelled_at: now, updated_at: now });
        } else if (open) {
          SheetsManager.updateRow(name, open._row, {
            follow_up_date: newDate, previous_follow_up_date: FollowUps.dateOnly(open.follow_up_date), rescheduled_at: now,
            reschedule_count: Util.int(open.reschedule_count, 0) + 1, remark: Util.str(after.remarks), updated_at: now,
          });
        } else {
          SheetsManager.appendObjects(name, [FollowUpLog.newRow_(after, newDate, after.remarks, actorEmail)]);
        }
        return;
      }
      const known = FollowUpLog.rows_().some(function (r) { return Util.str(r.lead_id) === id && FollowUps.dateOnly(r.follow_up_date) === newDate; });
      if (!open && newDate && !known) {
        // A follow-up that existed before the history: start its record now (whoever set the reminder created it).
        const row = FollowUpLog.newRow_(after, newDate, before.remarks, Util.str(before.alert_email) || actorEmail, Util.date(before.last_updated));
        SheetsManager.appendObjects(name, [row]);
        open = FollowUpLog.rows_().filter(function (r) { return Util.str(r.follow_up_id) === row.follow_up_id; })[0] || null;
      }
      if (!open) return;
      if (doneNow) {
        SheetsManager.updateRow(name, open._row, {
          state: 'COMPLETED', completed_at: now, completed_by_user_id: actor.id, completed_by_name: actor.name, completed_by_email: actor.email,
          remark: Util.str(after.remarks), updated_at: now,
        });
      } else if (remarkChanged) {
        SheetsManager.updateRow(name, open._row, { remark: Util.str(after.remarks), updated_at: now });
      }
    } catch (err) {
      console.error('Follow-up history not updated: ' + err.message);
    } finally {
      TeamActivity.bump_();
    }
  },

  /** A lead was deleted: its open follow-up is cancelled (the record stays). */
  cancelForLeads_(ids, actorEmail) {
    try {
      if (!FollowUpLog.sheetExists_()) return;
      const wanted = {};
      ids.forEach(function (i) { wanted[Util.str(i)] = true; });
      const now = new Date();
      FollowUpLog.rows_().forEach(function (r) {
        if (Util.str(r.state) === 'OPEN' && wanted[Util.str(r.lead_id)]) {
          SheetsManager.updateRow(CONFIG.SHEETS.FOLLOW_UPS, r._row, { state: 'CANCELLED', cancelled_at: now, updated_at: now });
        }
      });
    } catch (err) { console.error('Follow-up history not updated: ' + err.message); } finally { TeamActivity.bump_(); }
  },

  /** The status to show, worked out now. */
  statusOf_(rec, today) {
    const state = Util.str(rec.state);
    if (state === 'COMPLETED') return FOLLOW_STATUS.COMPLETED;
    if (state === 'CANCELLED') return FOLLOW_STATUS.CANCELLED;
    const date = FollowUps.dateOnly(rec.follow_up_date);
    if (!date) return FOLLOW_STATUS.UPCOMING;
    if (date < today) return FOLLOW_STATUS.MISSED;
    if (date === today) return FOLLOW_STATUS.DUE_TODAY;
    return Util.int(rec.reschedule_count, 0) > 0 ? FOLLOW_STATUS.RESCHEDULED : FOLLOW_STATUS.UPCOMING;
  },

  daysBetween_(from, to) {
    const a = Date.parse(from + 'T00:00:00Z'), b = Date.parse(to + 'T00:00:00Z');
    return isNaN(a) || isNaN(b) ? 0 : Math.round((b - a) / 86400000);
  },

  toApi_(r, today, lead) {
    const status = FollowUpLog.statusOf_(r, today);
    const date = FollowUps.dateOnly(r.follow_up_date);
    const iso = function (v) { return v instanceof Date ? v.toISOString() : Util.str(v); };
    return {
      follow_up_id: Util.str(r.follow_up_id), lead_id: Util.str(r.lead_id), business_name: Util.str(r.business_name),
      category: Util.str(r.category), phone: Util.str(r.phone), location: Util.str(r.search_location),
      discovered_by_name: Users.displayName_(r.discovered_by_email, r.discovered_by_name), discovered_by_email: Util.str(r.discovered_by_email).toLowerCase(),
      created_by_name: Users.displayName_(r.created_by_email, r.created_by_name), created_by_email: Util.str(r.created_by_email).toLowerCase(),
      assigned_to_name: Users.displayName_(r.assigned_to_email, r.assigned_to_name), assigned_to_email: Util.str(r.assigned_to_email).toLowerCase(),
      follow_up_date: date, follow_up_time: Util.str(r.follow_up_time), remark: Util.str(r.remark),
      status: status, state: Util.str(r.state),
      created_at: iso(r.created_at), updated_at: iso(r.updated_at), completed_at: iso(r.completed_at),
      completed_by_name: Users.displayName_(r.completed_by_email, r.completed_by_name), completed_by_email: Util.str(r.completed_by_email).toLowerCase(),
      rescheduled_at: iso(r.rescheduled_at), previous_follow_up_date: FollowUps.dateOnly(r.previous_follow_up_date),
      reschedule_count: Util.int(r.reschedule_count, 0), cancelled_at: iso(r.cancelled_at),
      days_overdue: status === FOLLOW_STATUS.MISSED ? FollowUpLog.daysBetween_(date, today) : 0,
      lead_status: lead ? Util.str(lead.lead_status) : '', latest_remark: lead ? Util.str(lead.remarks) : Util.str(r.remark),
    };
  },
};

/* ------------------------------------------------------------------ */
/* Team activity                                                       */
/* ------------------------------------------------------------------ */
const TeamActivity = {
  UNATTRIBUTED: '__none__',

  requireAdmin_(ctx) {
    if (!ctx || !ctx.isAdmin) throw apiError_('FORBIDDEN', 'Team activity is available to administrators only.');
  },

  /** discovered_by_* and run ids for a lead or review row found by a search. Blank person when the search has no owner. */
  attribution_(config, job) {
    const owner = config ? Util.str(config.ownerEmail).toLowerCase() : '';
    const who = FollowUpLog.who_(owner);
    return {
      discovered_by_user_id: who.id, discovered_by_name: who.name, discovered_by_email: who.email,
      discovery_execution_id: job ? Util.str(job.executionId) : '', discovery_config_id: config ? Util.str(config.configId) : '',
    };
  },

  /* ----- cache: results are kept for a minute and dropped when a lead, follow-up or run changes ----- */
  version_() { return CacheService.getScriptCache().get('blf_team_ver') || '0'; },
  bump_() { try { CacheService.getScriptCache().put('blf_team_ver', String(Date.now()), 21600); } catch (err) { /* ignore */ } },
  cached_(name, params, compute) {
    const cache = CacheService.getScriptCache();
    const key = 'blf_team_' + Auth.sha256_(name + '|' + String(Tenant.current_) + '|' + UserFiles.reader_ + '|' + TeamActivity.version_() + '|' + JSON.stringify(params)).slice(0, 40);
    const hit = cache.get(key);
    if (hit) { try { return JSON.parse(hit); } catch (err) { /* recompute */ } }
    const value = compute();
    try { cache.put(key, JSON.stringify(value), 60); } catch (err) { /* too large to cache */ }
    return value;
  },

  /* ----- dates ----- */
  dayOf_(value) { return FollowUps.dateOnly(value); },
  addDays_(ymd, n) { return new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); },

  /** { from, to } business days ('' = open) from range ('today' | 'yesterday' | 'last7' | 'last30' | 'custom'), from, to. */
  range_(p) {
    const today = FollowUpLog.today_();
    const r = Util.str(p.range);
    if (r === 'today') return { from: today, to: today };
    if (r === 'yesterday') { const y = TeamActivity.addDays_(today, -1); return { from: y, to: y }; }
    if (r === 'last7') return { from: TeamActivity.addDays_(today, -6), to: today };
    if (r === 'last30') return { from: TeamActivity.addDays_(today, -29), to: today };
    if (r === 'thismonth') return { from: today.slice(0, 8) + '01', to: today };
    if (r === 'lastmonth') {
      const first = today.slice(0, 8) + '01';
      const last = TeamActivity.addDays_(first, -1);
      return { from: last.slice(0, 8) + '01', to: last };
    }
    if (r === 'custom') return { from: FollowUps.validDate_(Util.str(p.from)) ? Util.str(p.from) : '', to: FollowUps.validDate_(Util.str(p.to)) ? Util.str(p.to) : '' };
    return { from: '', to: '' };
  },

  /* ----- discovery ----- */

  /** Every lead and review item as one list, with who found it. */
  discoveryRows_() {
    const S = CONFIG.WEBSITE_STATUS;
    const shape = function (r, kind) {
      const by = Util.str(r.discovered_by_email).toLowerCase();
      const hasSite = DashboardAPI.hasWebsite_(r) || Util.str(r.review_status) === 'HAS_WEBSITE' || Util.str(r.website_status) === S.FOUND;
      return {
        kind: kind, id: Util.str(r.business_id), name: Util.str(r.business_name),
        category: Util.firstNonEmpty(r.subcategory, r.category), main_category: Util.str(r.main_category),
        location: Util.firstNonEmpty(r.search_location, r.city), city: Util.str(r.city), phone: Util.str(r.phone),
        website_url: Util.str(r.website_url), has_site: hasSite, priority: Util.str(r.lead_priority),
        status: kind === 'qualified' ? Util.str(r.lead_status) : Util.str(r.review_status),
        review_pending: kind === 'review' && (Util.str(r.review_status) === 'PENDING' || !Util.str(r.review_status)),
        day: TeamActivity.dayOf_(r.discovered_at), discovered_at: r.discovered_at instanceof Date ? r.discovered_at.toISOString() : Util.str(r.discovered_at),
        source: Util.str(r.source), execution_id: Util.str(r.discovery_execution_id), config_id: Util.str(r.discovery_config_id),
        owner_email: Util.str(r.owner_email).toLowerCase(), by_email: by, by_name: Users.displayName_(by, r.discovered_by_name),
      };
    };
    return SheetsManager.readObjects(CONFIG.SHEETS.LEADS).map(function (r) { return shape(r, 'qualified'); })
      .concat(SheetsManager.readObjects(CONFIG.SHEETS.REVIEW).map(function (r) { return shape(r, 'review'); }));
  },

  /** Applies the discovery filters (user, dates, category, location, source, lead status, website). */
  filterDiscovery_(rows, p, range) {
    const eq = function (a, b) { return Util.str(a).toLowerCase() === Util.str(b).toLowerCase(); };
    const user = Util.str(p.user).toLowerCase();
    const loc = Util.str(p.location).toLowerCase();
    return rows.filter(function (r) {
      if (user === TeamActivity.UNATTRIBUTED ? r.by_email : (user && r.by_email !== user)) return false;
      if (range.from && (!r.day || r.day < range.from)) return false;
      if (range.to && (!r.day || r.day > range.to)) return false;
      if (p.category && !eq(r.main_category, p.category) && !eq(r.category, p.category)) return false;
      if (loc && r.location.toLowerCase().indexOf(loc) === -1 && r.city.toLowerCase().indexOf(loc) === -1) return false;
      if (p.source && !eq(r.source, p.source)) return false;
      if (p.status && (r.kind !== 'qualified' || !eq(r.status, p.status))) return false;
      if (p.website === 'with' && !r.has_site) return false;
      if (p.website === 'without' && r.has_site) return false;
      return true;
    });
  },

  roster_() {
    const people = Users.people_().map(function (u) { return { email: u.email, name: u.name || u.email.split('@')[0], role: u.role, status: u.status, lastLogin: u.lastLogin }; });
    return people;
  },

  tally_(rows) {
    const t = { total: 0, qualified: 0, review: 0, with_website: 0, without_website: 0, latest: '' };
    rows.forEach(function (r) {
      t.total++;
      if (r.kind === 'qualified') t.qualified++; else if (r.review_pending) t.review++;
      if (r.has_site) t.with_website++; else t.without_website++;
      if (r.discovered_at > t.latest) t.latest = r.discovered_at;
    });
    return t;
  },

  /** getAdminTeamActivity: params user, range, from, to, category, location, source, status, website. */
  getAdminTeamActivity(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = p || {};
    return TeamActivity.cached_('team', p, function () {
      const range = TeamActivity.range_(p);
      const today = FollowUpLog.today_();
      const all = TeamActivity.discoveryRows_();
      const rows = TeamActivity.filterDiscovery_(all, p, range);
      const logs = SheetsManager.readObjects(CONFIG.SHEETS.LOGS);
      const inRange = function (l) {
        const d = TeamActivity.dayOf_(l.execution_start);
        return (!range.from || (d && d >= range.from)) && (!range.to || (d && d <= range.to));
      };
      const runs = {}, dupes = {};
      logs.filter(inRange).forEach(function (l) {
        const o = Util.str(l.owner_email).toLowerCase();
        runs[o] = (runs[o] || 0) + 1; dupes[o] = (dupes[o] || 0) + (Number(l.duplicates_skipped) || 0);
      });

      const byUser = {};
      rows.forEach(function (r) { (byUser[r.by_email] = byUser[r.by_email] || []).push(r); });
      const roster = TeamActivity.roster_();
      const known = {}; roster.forEach(function (u) { known[u.email] = true; });
      const entries = roster.map(function (u) { return { email: u.email, name: u.name, role: u.role, account_status: u.status, last_login: u.lastLogin }; });
      Object.keys(byUser).forEach(function (e) { if (e && !known[e]) entries.push({ email: e, name: e.split('@')[0], role: 'USER', account_status: 'INACTIVE', last_login: '' }); });
      entries.push({ email: '', name: 'Unattributed', role: '', account_status: '', last_login: '' });

      const users = entries.map(function (u) {
        const t = TeamActivity.tally_(byUser[u.email] || []);
        return {
          email: u.email, name: u.name, role: u.role, account_status: u.account_status,
          total: t.total, qualified: t.qualified, review_required: t.review, with_website: t.with_website, without_website: t.without_website,
          latest_discovery: t.latest, executions: runs[u.email] || 0, duplicate_attempts: dupes[u.email] || 0,
        };
      }).filter(function (u) { return u.email || u.total > 0; })
        .sort(function (a, b) { return b.total - a.total || (a.name < b.name ? -1 : 1); });

      // Active users: independent of the filters, always the last ACTIVE_DAYS days.
      const since = TeamActivity.addDays_(today, -(ACTIVE_DAYS - 1));
      const activeSet = {};
      roster.forEach(function (u) { if (u.status === 'ACTIVE' && TeamActivity.dayOf_(u.lastLogin) >= since && u.lastLogin) activeSet[u.email] = true; });
      all.forEach(function (r) { if (r.by_email && r.day >= since) activeSet[r.by_email] = true; });
      logs.forEach(function (l) { const o = Util.str(l.owner_email).toLowerCase(); if (o && TeamActivity.dayOf_(l.execution_start) >= since) activeSet[o] = true; });
      FollowUpLog.rows_().forEach(function (f) {
        const d = TeamActivity.dayOf_(f.updated_at), e = Util.str(f.created_by_email).toLowerCase();
        if (e && d >= since) activeSet[e] = true;
      });
      roster.forEach(function (u) { if (u.status !== 'ACTIVE') delete activeSet[u.email]; });

      // Chart: leads per day for the busiest people in the period (default: the last 14 days).
      const cFrom = range.from || TeamActivity.addDays_(range.to || today, -13), cTo = range.to || today;
      const days = [];
      for (let d = cFrom; d <= cTo && days.length < 62; d = TeamActivity.addDays_(d, 1)) days.push(d);
      const index = {}; days.forEach(function (d, i) { index[d] = i; });
      const series = users.filter(function (u) { return u.total > 0; }).slice(0, 6).map(function (u) {
        const counts = days.map(function () { return 0; });
        (byUser[u.email] || []).forEach(function (r) { if (r.day in index) counts[index[r.day]]++; });
        return { email: u.email, name: u.name, counts: counts };
      });

      const todayRows = TeamActivity.filterDiscovery_(all, Object.assign({}, p), { from: today, to: today });
      const t = TeamActivity.tally_(rows);
      const distinct = function (f) { return all.map(f).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort(); };
      return {
        range: range,
        summary: {
          total_users: roster.length, active_users: Object.keys(activeSet).length, active_days: ACTIVE_DAYS,
          total_leads: t.total, leads_today: todayRows.length, qualified: t.qualified, review_required: t.review,
        },
        users: users,
        chart: { days: days, series: series },
        filter_options: {
          categories: distinct(function (r) { return r.main_category; }),
          locations: distinct(function (r) { return r.city; }),
          sources: distinct(function (r) { return r.source; }),
          statuses: CONFIG.LEAD_STATUSES,
        },
      };
    });
  },

  /** getUserDiscoveryDetails: one person's leads, page by page. params: email ('' = unattributed), the discovery filters, page, pageSize. */
  getUserDiscoveryDetails(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = p || {};
    const email = Util.str(p.email).toLowerCase();
    const range = TeamActivity.range_(p);
    const search = Util.str(p.search).toLowerCase();
    const dir = p.sortDir === 'asc' ? 1 : -1;
    const sortKey = ['name', 'status', 'category', 'location', 'priority'].indexOf(Util.str(p.sortBy)) !== -1 ? Util.str(p.sortBy) : 'discovered_at';
    const rows = TeamActivity.filterDiscovery_(TeamActivity.discoveryRows_(), Object.assign({}, p, { user: p.all === true ? '' : (email || TeamActivity.UNATTRIBUTED) }), range)
      .filter(function (r) {
        if (p.kind === 'qualified' && r.kind !== 'qualified') return false;
        if (p.kind === 'review' && !(r.kind === 'review' && r.review_pending)) return false;
        return !search || [r.name, r.phone, r.category, r.location, r.website_url].join(' ').toLowerCase().indexOf(search) !== -1;
      })
      .sort(function (a, b) { const x = String(a[sortKey] || '').toLowerCase(), y = String(b[sortKey] || '').toLowerCase(); return x === y ? 0 : (x > y ? 1 : -1) * dir; });
    const pageSize = Math.min(Math.max(Util.int(p.pageSize, 25), 1), 100);
    const page = Math.max(Util.int(p.page, 1), 1);
    return { total: rows.length, page: page, pageSize: pageSize, items: rows.slice((page - 1) * pageSize, page * pageSize) };
  },

  /** getUserActivityDetails: everything else about one person: totals, timeline, runs, searches and follow-ups. */
  getUserActivityDetails(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    const email = Util.str((p || {}).email).toLowerCase();
    return TeamActivity.cached_('user', { email: email }, function () {
      const today = FollowUpLog.today_();
      const mine = TeamActivity.discoveryRows_().filter(function (r) { return r.by_email === email; });
      const t = TeamActivity.tally_(mine);
      const timelineFrom = TeamActivity.addDays_(today, -29);
      const perDay = {};
      mine.forEach(function (r) { if (r.day >= timelineFrom) perDay[r.day] = (perDay[r.day] || 0) + 1; });
      const timeline = [];
      for (let d = timelineFrom; d <= today; d = TeamActivity.addDays_(d, 1)) timeline.push({ date: d, count: perDay[d] || 0 });

      const executions = SheetsManager.readObjects(CONFIG.SHEETS.LOGS)
        .filter(function (l) { return Util.str(l.owner_email).toLowerCase() === email; })
        .sort(function (a, b) { return (Util.date(b.execution_start) || 0) - (Util.date(a.execution_start) || 0); })
        .slice(0, 100).map(DashboardAPI.clean_);
      const configs = ConfigurationManager.getAllConfigs().filter(function (c) { return c.ownerEmail === email; }).map(function (c) {
        return { config_id: c.configId, category: c.category, location: c.locationLabel, enabled: c.enabled, last_executed: c.lastExecuted };
      });

      const leadsById = {};
      SheetsManager.readObjects(CONFIG.SHEETS.LEADS).forEach(function (l) { leadsById[Util.str(l.business_id)] = l; });
      const recs = FollowUpLog.rows_().filter(function (r) { return Util.str(r.assigned_to_email).toLowerCase() === email || Util.str(r.created_by_email).toLowerCase() === email; });
      const api = recs.map(function (r) { return FollowUpLog.toApi_(r, today, leadsById[Util.str(r.lead_id)]); });
      const by = function (s) { return api.filter(function (x) { return x.status === s; }); };
      return {
        email: email, name: (Users.byEmail_(email) || {}).name || email.split('@')[0],
        discovery: { total: t.total, qualified: t.qualified, review_required: t.review, with_website: t.with_website, without_website: t.without_website, latest: t.latest },
        timeline: timeline, executions: executions, configs: configs,
        followups: {
          missed: by(FOLLOW_STATUS.MISSED).sort(function (a, b) { return a.follow_up_date < b.follow_up_date ? -1 : 1; }).slice(0, 200),
          completed: by(FOLLOW_STATUS.COMPLETED).sort(function (a, b) { return a.completed_at < b.completed_at ? 1 : -1; }).slice(0, 200),
          all: api.sort(function (a, b) { return a.follow_up_date < b.follow_up_date ? 1 : -1; }).slice(0, 300),
        },
      };
    });
  },

  /* ----- lead discovery analytics (one consolidated response; the other actions slice it) ----- */

  MIN_SAMPLE: 5, // rate rankings (qualification rate, missed rate) need at least this many leads / follow-ups, else "insufficient data"

  ymdAdd_(ymd, n) { return TeamActivity.addDays_(ymd, n); },
  mondayOf_(ymd) { const d = new Date(Date.parse(ymd + 'T00:00:00Z')); return TeamActivity.addDays_(ymd, -((d.getUTCDay() + 6) % 7)); },

  /** The chart's x-axis: hourly for one day, daily up to 62 days, weekly up to about 13 months, then monthly. Empty buckets are real zeros. */
  buckets_(range, rows) {
    const today = FollowUpLog.today_();
    let from = range.from, to = range.to || today;
    if (!from) { from = rows.reduce(function (m, r) { return r.day && (!m || r.day < m) ? r.day : m; }, '') || to; }
    if (from > to) { const t = from; from = to; to = t; }
    const span = FollowUpLog.daysBetween_(from, to) + 1;
    const keys = [], labels = [];
    let unit, keyOf;
    if (span === 1) {
      unit = 'hour';
      for (let h = 0; h < 24; h++) { const k = ('0' + h).slice(-2); keys.push(k); labels.push(k + ':00'); }
      keyOf = function (r) { const d = Util.date(r.discovered_at); return d ? Utilities.formatDate(d, CONFIG.TIMEZONE, 'HH') : ''; };
    } else if (span <= 62) {
      unit = 'day';
      for (let d = from; d <= to; d = TeamActivity.addDays_(d, 1)) { keys.push(d); labels.push(d); }
      keyOf = function (r) { return r.day; };
    } else if (span <= 400) {
      unit = 'week';
      for (let d = TeamActivity.mondayOf_(from); d <= to && keys.length < 120; d = TeamActivity.addDays_(d, 7)) { keys.push(d); labels.push(d); }
      keyOf = function (r) { return r.day ? TeamActivity.mondayOf_(r.day) : ''; };
    } else {
      unit = 'month';
      for (let d = from.slice(0, 7) + '-01'; d <= to && keys.length < 120; d = TeamActivity.addDays_(d.slice(0, 7) + '-28', 4).slice(0, 7) + '-01') { keys.push(d.slice(0, 7)); labels.push(d.slice(0, 7)); }
      keyOf = function (r) { return r.day ? r.day.slice(0, 7) : ''; };
    }
    return { unit: unit, keys: keys, labels: labels, keyOf: keyOf, from: from, to: to };
  },

  inRange_(day, range) { return Boolean(day) && (!range.from || day >= range.from) && (!range.to || day <= range.to); },

  /** Per-person numbers for one set of discovery rows. */
  tallyPerson_(rows) {
    const t = { total: 0, qualified: 0, review_required: 0, other_reviewed: 0, with_website: 0, without_website: 0, latest: '', perDay: {} };
    rows.forEach(function (r) {
      t.total++;
      if (r.kind === 'qualified') t.qualified++; else if (r.review_pending) t.review_required++; else t.other_reviewed++;
      if (r.has_site) t.with_website++; else t.without_website++;
      if (r.discovered_at > t.latest) t.latest = r.discovered_at;
      if (r.day) t.perDay[r.day] = (t.perDay[r.day] || 0) + 1;
    });
    const days = Object.keys(t.perDay);
    t.active_days = days.length;
    t.best = days.reduce(function (b, d) { return t.perDay[d] > b.count ? { date: d, count: t.perDay[d] } : b; }, { date: '', count: 0 });
    return t;
  },

  listParam_(v) {
    const list = Array.isArray(v) ? v : Util.str(v).split(',');
    return list.map(function (s) { return Util.str(s).trim().toLowerCase(); }).filter(Boolean).slice(0, 50);
  },

  /**
   * getLeadDiscoveryAnalytics: params range (today | yesterday | last7 | last30 | thismonth | lastmonth | custom | '' = all time), from, to,
   * users (emails; "__none__" = Unattributed), category, location, source.
   *
   * Definitions (also returned as "definitions"):
   *  - A unique lead is one business: a row of Qualified Leads or Review Required, counted once by its business_id. Duplicate finds are skipped by the
   *    pipeline and shown only as "duplicate attempts" in the run counts, never as leads.
   *  - Discovered on = the lead's discovered_at day, in the business time zone. Attributed = it carries discovered_by_*; older leads are Unattributed
   *    and are shown apart (never in the contribution percentages).
   *  - Qualified = the lead is in Qualified Leads now. Review Required = in Review Required, still pending. Other reviewed = review items already
   *    decided (has website / discarded). The three add up to the total, so rates always use a complete denominator. A lead confirmed from review keeps
   *    its discoverer, so it counts as qualified from then on.
   *  - Follow-ups: created by created_at day, completed by completed_at day, missed = open and past due right now (not tied to the date filter).
   */
  getLeadDiscoveryAnalytics(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = p || {};
    return TeamActivity.cached_('lda', p, function () { return TeamActivity.analytics_(p); });
  },

  analytics_(p) {
    const today = FollowUpLog.today_();
    const range = TeamActivity.range_(p);
    const sel = TeamActivity.listParam_(p.users);
    const seen = {};
    const all = TeamActivity.discoveryRows_().filter(function (r) { const k = r.id; if (!k || seen[k]) return false; seen[k] = true; return true; });
    const base = TeamActivity.filterDiscovery_(all, { category: p.category, location: p.location, source: p.source }, { from: '', to: '' })
      .filter(function (r) { return !sel.length || sel.indexOf(r.by_email || '__none__') !== -1; });
    const rows = base.filter(function (r) { return !range.from && !range.to ? true : TeamActivity.inRange_(r.day, range); });

    // Previous period of the same length (only when the period has both ends).
    let previous = null;
    if (range.from && range.to) {
      const len = FollowUpLog.daysBetween_(range.from, range.to) + 1;
      const pTo = TeamActivity.addDays_(range.from, -1), pFrom = TeamActivity.addDays_(pTo, -(len - 1));
      previous = { from: pFrom, to: pTo, total: base.filter(function (r) { return TeamActivity.inRange_(r.day, { from: pFrom, to: pTo }); }).length };
    }

    const byUser = {};
    rows.forEach(function (r) { (byUser[r.by_email] = byUser[r.by_email] || []).push(r); });
    const roster = TeamActivity.roster_();
    const names = {}; roster.forEach(function (u) { names[u.email] = u; });
    const keys = {};
    roster.filter(function (u) { return !sel.length || sel.indexOf(u.email) !== -1; }).forEach(function (u) { if (u.status === 'ACTIVE' || byUser[u.email]) keys[u.email] = true; });
    Object.keys(byUser).forEach(function (e) { if (e) keys[e] = true; });

    // Runs of each owner in the period, and the follow-up numbers.
    const logs = SheetsManager.readObjects(CONFIG.SHEETS.LOGS);
    const runs = {}, dupes = {};
    logs.forEach(function (l) {
      if ((range.from || range.to) && !TeamActivity.inRange_(TeamActivity.dayOf_(l.execution_start), range)) return;
      const o = Util.str(l.owner_email).toLowerCase();
      runs[o] = (runs[o] || 0) + 1; dupes[o] = (dupes[o] || 0) + (Number(l.duplicates_skipped) || 0);
    });
    const fu = {};
    const fget = function (e) { return fu[e] = fu[e] || { created: 0, completed: 0, missed: 0 }; };
    if (FollowUpLog.sheetExists_()) {
      FollowUpLog.rows_().forEach(function (r) {
        const cBy = Util.str(r.created_by_email).toLowerCase(), doneBy = Util.str(r.completed_by_email).toLowerCase(), asg = Util.str(r.assigned_to_email).toLowerCase();
        const open = !(range.from || range.to);
        if (cBy && (open || TeamActivity.inRange_(TeamActivity.dayOf_(r.created_at), range))) fget(cBy).created++;
        if (Util.str(r.state) === 'COMPLETED' && doneBy && (open || TeamActivity.inRange_(TeamActivity.dayOf_(r.completed_at), range))) fget(doneBy).completed++;
        if (asg && FollowUpLog.statusOf_(r, today) === FOLLOW_STATUS.MISSED) fget(asg).missed++;
      });
    }

    const attributedTotal = rows.filter(function (r) { return r.by_email; }).length;
    const users = Object.keys(keys).map(function (e) {
      const t = TeamActivity.tallyPerson_(byUser[e] || []);
      const f = fu[e] || { created: 0, completed: 0, missed: 0 };
      const denomMissed = f.completed + f.missed;
      return {
        email: e, name: (names[e] && names[e].name) || e.split('@')[0], role: (names[e] && names[e].role) || 'USER',
        account_status: (names[e] && names[e].status) || 'INACTIVE', last_login: (names[e] && names[e].lastLogin) || '',
        total: t.total, qualified: t.qualified, review_required: t.review_required, other_reviewed: t.other_reviewed,
        with_website: t.with_website, without_website: t.without_website,
        qualification_rate: t.total ? Math.round(t.qualified * 1000 / t.total) / 10 : null,
        contribution_percent: attributedTotal ? Math.round(t.total * 1000 / attributedTotal) / 10 : 0,
        executions: runs[e] || 0, duplicate_attempts: dupes[e] || 0,
        active_days: t.active_days, avg_per_active_day: t.active_days ? Math.round(t.total * 10 / t.active_days) / 10 : 0,
        best_day: t.best, latest_discovery: t.latest,
        followups_created: f.created, followups_completed: f.completed, followups_missed: f.missed,
        missed_rate: denomMissed ? Math.round(f.missed * 1000 / denomMissed) / 10 : null, missed_rate_sample: denomMissed,
      };
    }).sort(function (a, b) { return b.total - a.total || (a.name < b.name ? -1 : 1); });

    const un = TeamActivity.tallyPerson_(byUser[''] || []);
    const bk = TeamActivity.buckets_(range, rows);
    const idx = {}; bk.keys.forEach(function (k, i) { idx[k] = i; });
    const series = users.filter(function (u) { return u.total > 0; }).slice(0, 8).map(function (u) {
      const counts = bk.keys.map(function () { return 0; });
      (byUser[u.email] || []).forEach(function (r) { const k = bk.keyOf(r); if (k in idx) counts[idx[k]]++; });
      return { email: u.email, name: u.name, counts: counts };
    });

    const active = users.filter(function (u) { return u.total > 0; });
    const todayRows = base.filter(function (r) { return r.day === today; });
    const t = TeamActivity.tallyPerson_(rows);
    const distinct = function (f) { return all.map(f).filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort(); };
    const change = previous && previous.total > 0 ? Math.round((rows.length - previous.total) * 1000 / previous.total) / 10 : null;
    return {
      range: range, buckets: { unit: bk.unit, keys: bk.keys, labels: bk.labels },
      summary: {
        total_unique: rows.length, attributed_total: attributedTotal, qualified: t.qualified, review_required: t.review_required, other_reviewed: t.other_reviewed,
        qualification_rate: rows.length ? Math.round(t.qualified * 1000 / rows.length) / 10 : null,
        active_discoverers: active.filter(function (u) { return u.email; }).length,
        top_performer: active[0] ? { email: active[0].email, name: active[0].name, total: active[0].total } : null,
        avg_per_active: active.length ? Math.round(attributedTotal * 10 / active.filter(function (u) { return u.email; }).length) / 10 : 0,
        leads_today: todayRows.length, period_total: rows.length,
        previous_total: previous ? previous.total : null, change_percent: change, previous: previous ? { from: previous.from, to: previous.to } : null,
      },
      users: users, unattributed: { total: un.total, qualified: un.qualified, review_required: un.review_required, other_reviewed: un.other_reviewed },
      trend: series,
      min_sample: TeamActivity.MIN_SAMPLE,
      filter_options: {
        users: roster.map(function (u) { return { email: u.email, name: u.name }; }),
        categories: distinct(function (r) { return r.main_category; }), locations: distinct(function (r) { return r.city; }), sources: distinct(function (r) { return r.source; }),
        statuses: CONFIG.LEAD_STATUSES,
      },
      definitions: {
        unique: 'One business counted once (Qualified Leads + Review Required). Duplicate finds are never counted as leads.',
        qualified: 'In Qualified Leads now. Review required = still waiting in Review Required. Other reviewed = review items already decided.',
        qualification_rate: 'Qualified / total unique leads of that person.',
        contribution: 'Person total / total attributed leads. Unattributed leads are shown apart and left out.',
        followups: 'Created by creation date, completed by completion date, missed = overdue right now.',
        min_sample: 'Rate rankings need at least ' + TeamActivity.MIN_SAMPLE + ' leads (or follow-ups); below that the rate is flagged as insufficient data.',
      },
    };
  },

  /* thin slices of the consolidated response, kept as separate actions for callers that want only one part */
  getLeadDiscoveryTrend(p, ctx) { const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx); return { range: a.range, buckets: a.buckets, series: a.trend }; },
  getTeamContributionAnalytics(p, ctx) {
    const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx);
    return { attributed_total: a.summary.attributed_total, unattributed: a.unattributed, users: a.users.filter(function (u) { return u.email && u.total > 0; }).map(function (u) { return { email: u.email, name: u.name, total: u.total, contribution_percent: u.contribution_percent }; }) };
  },
  getLeadQualityAnalytics(p, ctx) {
    const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx);
    return { definitions: a.definitions, unattributed: a.unattributed, users: a.users.filter(function (u) { return u.total > 0; }).map(function (u) { return { email: u.email, name: u.name, total: u.total, qualified: u.qualified, review_required: u.review_required, other_reviewed: u.other_reviewed, qualification_rate: u.qualification_rate }; }) };
  },
  getTeamLeaderboard(p, ctx) { const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx); return { min_sample: a.min_sample, users: a.users }; },
  getDiscoveryFollowUpComparison(p, ctx) {
    const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx);
    return { definitions: a.definitions.followups, users: a.users.map(function (u) { return { email: u.email, name: u.name, leads: u.total, followups_created: u.followups_created, followups_completed: u.followups_completed, followups_missed: u.followups_missed }; }) };
  },

  /** getUserDiscoveryAnalytics: one person's numbers and their own trend, for the same filters. params: email ('' = Unattributed) + the analytics filters. */
  getUserDiscoveryAnalytics(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = Object.assign({}, p || {});
    const email = Util.str(p.email).toLowerCase();
    p.users = [email || '__none__'];
    const a = TeamActivity.getLeadDiscoveryAnalytics(p, ctx);
    const user = a.users.filter(function (u) { return u.email === email; })[0] || null;
    return {
      range: a.range, buckets: a.buckets, definitions: a.definitions, email: email,
      user: user || { email: email, name: email ? email.split('@')[0] : 'Unattributed', total: a.unattributed.total, qualified: a.unattributed.qualified, review_required: a.unattributed.review_required, other_reviewed: a.unattributed.other_reviewed },
      trend: (a.trend[0] || { counts: a.buckets.keys.map(function () { return 0; }) }).counts,
      unattributed: !email,
    };
  },

  /**
   * getDailyLeadGeneration (Overview graph): unique newly discovered leads per business day.
   * params: start_date, end_date (yyyy-MM-dd, at most 400 days), compare (default true), user (administrators only: an email, "__none__" = Unattributed, '' = everyone).
   * A person who is not an administrator always gets only the leads attributed to their own account, whatever "user" says.
   * A lead counts once (by business_id) on the day it was first discovered; edits, status changes and repeat finds never add to it.
   * metric 'converted': counts only leads whose status is CONVERTED (still by the day they were found; no conversion date is kept).
   *   A non-administrator gets the converted leads they own, the same ones the Overview card counts.
   *   filters (with metric 'converted' only): the Overview filter, applied exactly as the cards apply it.
   * Qualified = in Qualified Leads now; reviewRequired = anything still or once in Review Required.
   */
  getDailyLeadGeneration(p, email, ctx) {
    p = p || {};
    const admin = Boolean(ctx && ctx.isAdmin);
    const me = Util.str(email).toLowerCase();
    const start = Util.str(p.start_date), end = Util.str(p.end_date);
    if (!FollowUps.validDate_(start) || !FollowUps.validDate_(end)) throw apiError_('INVALID_INPUT', 'Choose a valid start and end date.');
    if (start > end) throw apiError_('INVALID_INPUT', 'The end date cannot be before the start date.');
    const len = FollowUpLog.daysBetween_(start, end) + 1;
    if (len > 400) throw apiError_('INVALID_INPUT', 'Choose a range of at most 400 days.');
    const compare = p.compare !== false && p.compare !== 'false';
    const scope = admin ? Util.str(p.user).toLowerCase() : me; // never taken from the browser for a non-administrator
    const converted = Util.str(p.metric).toLowerCase() === 'converted';
    const filters = converted && p.filters ? DashboardAPI.overviewFilters_(p.filters) : null;
    const filtering = Boolean(filters) && Object.keys(filters).some(function (k) { return filters[k]; });
    return TeamActivity.cached_('daily', { start: start, end: end, compare: compare, scope: scope, admin: admin, converted: converted, filters: filtering ? filters : null }, function () {
      let keep = null; // business_id -> true for the leads that pass the filter
      if (filtering) {
        keep = {};
        if (!filters.group || filters.group === 'qualified') {
          DashboardAPI.filter_(SheetsManager.readObjects(CONFIG.SHEETS.LEADS).map(DashboardAPI.withCategory_), filters)
            .forEach(function (r) { keep[Util.str(r.business_id)] = true; });
        }
      }
      const seen = {};
      const all = TeamActivity.discoveryRows_().filter(function (r) { const k = r.id; if (!k || seen[k]) return false; seen[k] = true; return Boolean(r.day) && (!converted || (r.kind === 'qualified' && r.status.toUpperCase() === 'CONVERTED')); });
      const mine = all.filter(function (r) {
        if (keep && !keep[r.id]) return false;
        if (!admin) return (converted ? r.owner_email : r.by_email) === me;
        if (!scope) return true;
        return scope === TeamActivity.UNATTRIBUTED ? !r.by_email : r.by_email === scope;
      });
      const count = function (from, to) {
        const out = {}; let total = 0;
        mine.forEach(function (r) {
          if (r.day < from || r.day > to) return;
          const d = out[r.day] = out[r.day] || { total: 0, qualified: 0, review: 0 };
          d.total++; total++;
          if (r.kind === 'qualified') d.qualified++; else d.review++;
        });
        return { by: out, total: total };
      };
      const cur = count(start, end);
      const pEnd = TeamActivity.addDays_(start, -1), pStart = TeamActivity.addDays_(pEnd, -(len - 1));
      const prev = compare ? count(pStart, pEnd) : null;
      const series = [];
      let best = { date: '', count: 0 };
      for (let i = 0; i < len; i++) {
        const d = TeamActivity.addDays_(start, i);
        const c = cur.by[d] || { total: 0, qualified: 0, review: 0 };
        const pd = compare ? ((prev.by[TeamActivity.addDays_(pStart, i)] || {}).total || 0) : null;
        series.push({ date: d, total: c.total, qualified: c.qualified, reviewRequired: c.review, previousPeriod: pd, previousDate: compare ? TeamActivity.addDays_(pStart, i) : '' });
        if (c.total > best.count) best = { date: d, count: c.total };
      }
      let growth = null;
      if (compare) {
        if (prev.total > 0) growth = { kind: 'percent', value: Math.round((cur.total - prev.total) * 1000 / prev.total) / 10 };
        else growth = { kind: cur.total > 0 ? 'new' : 'none', value: null };
      }
      // Per person per day (for the detail panel). A non-administrator only ever has their own row.
      const idx = {}; series.forEach(function (s, i) { idx[s.date] = i; });
      const per = {};
      mine.forEach(function (r) {
        if (!(r.day in idx)) return;
        const e = r.by_email;
        const row = per[e] = per[e] || { email: e, name: e ? Users.displayName_(e, r.by_name) : 'Unattributed', counts: series.map(function () { return 0; }), total: 0 };
        row.counts[idx[r.day]]++; row.total++;
      });
      const people = Object.keys(per).map(function (e) { return per[e]; }).sort(function (a, b) { return b.total - a.total || (a.name < b.name ? -1 : 1); });
      const today = FollowUpLog.today_();
      const inScope = all.filter(function (r) { return r.day >= start && r.day <= end; });
      const attributed = inScope.filter(function (r) { return r.by_email; }).length;
      const out = {
        period: { start_date: start, end_date: end, days: len, timezone: CONFIG.TIMEZONE, previous: compare ? { start_date: pStart, end_date: pEnd, total: prev.total } : null },
        summary: {
          total: cur.total, daily_average: Math.round(cur.total * 100 / len) / 100, growth: growth,
          today: (mine.filter(function (r) { return r.day === today; })).length, best_day: best.count ? best : null,
        },
        series: series, people: people,
        scope: admin ? (scope || 'all') : 'self',
        metric: converted ? 'converted' : 'found',
        filtered: filtering,
      };
      if (admin) {
        out.attribution_coverage = { attributed: attributed, unattributed: inScope.length - attributed };
        out.users = TeamActivity.roster_().map(function (u) { return { email: u.email, name: u.name }; });
      }
      return out;
    });
  },

  /* ----- follow-ups (admin) ----- */

  /** Everything the admin follow-up views need from one read: records with their lead. */
  followRecords_() {
    const today = FollowUpLog.today_();
    FollowUpLog.ensureSheet_();
    const leadsById = {};
    SheetsManager.readObjects(CONFIG.SHEETS.LEADS).forEach(function (l) { leadsById[Util.str(l.business_id)] = l; });
    return FollowUpLog.rows_().map(function (r) { return FollowUpLog.toApi_(r, today, leadsById[Util.str(r.lead_id)]); });
  },

  followFilter_(items, p) {
    const range = { from: '', to: '' };
    if (FollowUps.validDate_(Util.str(p.from))) range.from = Util.str(p.from);
    if (FollowUps.validDate_(Util.str(p.to))) range.to = Util.str(p.to);
    const preset = TeamActivity.range_(p);
    if (!range.from && !range.to && p.range && p.range !== 'custom') { range.from = preset.from; range.to = preset.to; }
    const search = Util.str(p.search).toLowerCase();
    const eq = function (a, b) { return Util.str(a).toLowerCase() === Util.str(b).toLowerCase(); };
    const loc = Util.str(p.location).toLowerCase();
    const nobody = function (v, want) { return want === TeamActivity.UNATTRIBUTED ? !v : eq(v, want); };
    return items.filter(function (f) {
      if (p.status && f.status !== p.status) return false;
      if (p.date && f.follow_up_date !== p.date) return false;
      if (range.from && f.follow_up_date < range.from) return false;
      if (range.to && f.follow_up_date > range.to) return false;
      if (p.category && !eq(f.category, p.category)) return false;
      if (loc && f.location.toLowerCase().indexOf(loc) === -1) return false;
      if (p.user && !eq(f.assigned_to_email, p.user)) return false;
      if (p.assigned_to && !eq(f.assigned_to_email, p.assigned_to)) return false;
      if (p.created_by && !eq(f.created_by_email, p.created_by)) return false;
      if (p.discovered_by && !nobody(f.discovered_by_email, Util.str(p.discovered_by).toLowerCase())) return false;
      if (search) {
        const hay = [f.business_name, f.assigned_to_name, f.created_by_name, f.assigned_to_email, f.phone, f.lead_id, f.follow_up_id].join(' ').toLowerCase();
        if (hay.indexOf(search) === -1 && hay.replace(/\D/g, '').indexOf(search.replace(/\D/g, '') || '\u0000') === -1) return false;
      }
      return true;
    });
  },

  followSort_(items, sort) {
    const asc = function (key) { return function (a, b) { return a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0; }; };
    const desc = function (key) { return function (a, b) { return a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0; }; };
    const map = {
      oldest_missed: asc('follow_up_date'), newest_missed: desc('follow_up_date'), nearest_upcoming: asc('follow_up_date'),
      latest_completed: desc('completed_at'), user: asc('assigned_to_name'), date: desc('follow_up_date'),
    };
    return items.sort(map[sort] || asc('follow_up_date'));
  },

  counts_(items) {
    const c = { total: items.length, upcoming: 0, due_today: 0, completed: 0, missed: 0, rescheduled: 0, cancelled: 0 };
    items.forEach(function (f) {
      const k = f.status === FOLLOW_STATUS.DUE_TODAY ? 'due_today' : f.status.toLowerCase();
      c[k]++;
    });
    return c;
  },

  /** getAdminFollowUpOverview: summary cards, the missed badge and the per-person performance table. params: range, from, to. */
  getAdminFollowUpOverview(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = p || {};
    return TeamActivity.cached_('fover', p, function () {
      const all = TeamActivity.followRecords_();
      const items = TeamActivity.followFilter_(all, { range: p.range, from: p.from, to: p.to });
      return {
        summary: TeamActivity.counts_(items),
        missed_now: all.filter(function (f) { return f.status === FOLLOW_STATUS.MISSED; }).length, // the badge: never narrowed by a date filter
        people: TeamActivity.performance_(items),
      };
    });
  },

  performance_(items) {
    const people = {};
    const get = function (email, name) { return people[email] = people[email] || { email: email, name: name || email.split('@')[0], created: 0, assigned_open: 0, upcoming: 0, due_today: 0, completed: 0, missed: 0, rescheduled: 0, cancelled: 0 }; };
    items.forEach(function (f) {
      if (f.created_by_email) get(f.created_by_email, f.created_by_name).created++;
      if (!f.assigned_to_email) return;
      const u = get(f.assigned_to_email, f.assigned_to_name);
      if (f.status === FOLLOW_STATUS.UPCOMING) u.upcoming++;
      else if (f.status === FOLLOW_STATUS.DUE_TODAY) u.due_today++;
      else if (f.status === FOLLOW_STATUS.COMPLETED) u.completed++;
      else if (f.status === FOLLOW_STATUS.MISSED) u.missed++;
      else if (f.status === FOLLOW_STATUS.RESCHEDULED) u.rescheduled++;
      else if (f.status === FOLLOW_STATUS.CANCELLED) u.cancelled++;
      if (f.state === 'OPEN') u.assigned_open++;
    });
    return Object.keys(people).map(function (e) {
      const u = people[e];
      const base = u.completed + u.missed + u.due_today; // see the file header: cancelled and not-yet-due are left out
      u.completion_percent = base ? Math.round(u.completed * 100 / base) : null;
      return u;
    }).sort(function (a, b) { return b.missed - a.missed || b.created - a.created; });
  },

  /** listAdminFollowUps: filters, search and sort (see followFilter_ / followSort_), page, pageSize. */
  listAdminFollowUps(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    p = p || {};
    const items = TeamActivity.followSort_(TeamActivity.followFilter_(TeamActivity.followRecords_(), p), Util.str(p.sort));
    const pageSize = Math.min(Math.max(Util.int(p.pageSize, 25), 1), 100);
    const page = Math.max(Util.int(p.page, 1), 1);
    return { total: items.length, page: page, pageSize: pageSize, items: items.slice((page - 1) * pageSize, page * pageSize) };
  },

  /** getMissedFollowUps: the missed ones, oldest first unless asked otherwise. */
  getMissedFollowUps(p, ctx) {
    return TeamActivity.listAdminFollowUps(Object.assign({ sort: 'oldest_missed' }, p || {}, { status: FOLLOW_STATUS.MISSED }), ctx);
  },

  getUserFollowUpPerformance(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    return TeamActivity.getAdminFollowUpOverview(p, ctx).people;
  },

  /** getAdminFollowUpAlerts: the bell for administrators: what is due today and what has been missed, with the person responsible. */
  getAdminFollowUpAlerts(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    return TeamActivity.cached_('alerts', {}, function () {
      const all = TeamActivity.followRecords_();
      const missed = all.filter(function (f) { return f.status === FOLLOW_STATUS.MISSED; }).sort(function (a, b) { return a.follow_up_date < b.follow_up_date ? -1 : 1; });
      const due = all.filter(function (f) { return f.status === FOLLOW_STATUS.DUE_TODAY; });
      const slim = function (f) { return { follow_up_id: f.follow_up_id, lead_id: f.lead_id, business_name: f.business_name, assigned_to_name: f.assigned_to_name, follow_up_date: f.follow_up_date, days_overdue: f.days_overdue, status: f.status }; };
      return { missed_count: missed.length, due_today_count: due.length, missed: missed.slice(0, 15).map(slim), due_today: due.slice(0, 15).map(slim) };
    });
  },

  /**
   * getTeamActivityFeed: the latest happenings, newest first. Finds are grouped per run and person ("N leads found");
   * follow-ups show when they were created, completed, moved or cancelled. params: limit (default 25, at most 60). Administrators only.
   */
  getTeamActivityFeed(p, ctx) {
    TeamActivity.requireAdmin_(ctx);
    const limit = Math.min(Math.max(Util.int((p || {}).limit, 25), 1), 60);
    return TeamActivity.cached_('feed', { limit: limit }, function () {
      const events = [];
      const iso = function (v) { const d = Util.date(v); return d ? d.toISOString() : ''; };
      const groups = {};
      TeamActivity.discoveryRows_().forEach(function (r) {
        if (!r.by_email || !r.discovered_at) return;
        const key = r.by_email + '|' + (r.execution_id || r.day);
        const g = groups[key] = groups[key] || { email: r.by_email, name: r.by_name, count: 0, at: '', category: r.category, location: r.location, first: r.id, kind: r.kind };
        g.count++; if (r.discovered_at > g.at) g.at = r.discovered_at;
      });
      Object.keys(groups).forEach(function (k) {
        const g = groups[k];
        events.push({ type: 'leads_found', at: g.at, person_email: g.email, person_name: g.name, count: g.count, title: g.category, detail: g.location, lead_id: g.count === 1 && g.kind === 'qualified' ? g.first : '' });
      });
      if (FollowUpLog.sheetExists_()) {
        FollowUpLog.rows_().forEach(function (r) {
          const base = { title: Util.str(r.business_name), lead_id: Util.str(r.lead_id), detail: FollowUps.dateOnly(r.follow_up_date) };
          const add = function (type, when, email) {
            const at = iso(when); if (!at) return;
            const e = Util.str(email).toLowerCase();
            events.push(Object.assign({ type: type, at: at, person_email: e, person_name: Users.displayName_(e, '') }, base));
          };
          add('followup_created', r.created_at, r.created_by_email);
          add('followup_completed', r.completed_at, r.completed_by_email);
          add('followup_rescheduled', r.rescheduled_at, r.assigned_to_email);
          add('followup_cancelled', r.cancelled_at, r.assigned_to_email);
        });
      }
      events.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
      return { events: events.slice(0, limit) };
    });
  },

  /* ----- follow-ups (people working their own leads) ----- */

  /** The open or most recent record of a follow-up id, with the lead the caller must own. */
  needRecord_(p, ctx) {
    const id = Util.str(p.follow_up_id);
    const rec = id ? FollowUpLog.rows_().filter(function (r) { return Util.str(r.follow_up_id) === id; })[0] : null;
    if (!rec) throw apiError_('NOT_FOUND', 'Follow-up not found.');
    DashboardAPI.getRow_(CONFIG.SHEETS.LEADS, Util.str(rec.lead_id), true, ctx); // NOT_FOUND unless this account owns the lead
    return rec;
  },

  apiRecord_(leadId) {
    const today = FollowUpLog.today_();
    const rows = FollowUpLog.rows_().filter(function (r) { return Util.str(r.lead_id) === Util.str(leadId); });
    const open = rows.filter(function (r) { return Util.str(r.state) === 'OPEN'; })[0] || rows[rows.length - 1];
    return open ? FollowUpLog.toApi_(open, today, null) : null;
  },

  /** createFollowUp: business_id, follow_up_date, remark (optional). One open follow-up per lead. */
  createFollowUp(p, email, ctx) {
    const id = Util.str(p.business_id);
    FollowUpLog.ensureSheet_();
    const open = FollowUpLog.rows_().filter(function (r) { return Util.str(r.lead_id) === id && Util.str(r.state) === 'OPEN'; })[0];
    if (open) throw apiError_('DUPLICATE', 'This lead already has an open follow-up. Reschedule it instead.');
    DashboardAPI.updateLead_({ business_id: id, follow_up_date: p.follow_up_date, remarks: p.remark }, email, ctx);
    return TeamActivity.apiRecord_(id);
  },

  /** updateFollowUp: follow_up_id with remark and/or follow_up_date. */
  updateFollowUp(p, email, ctx) {
    const rec = TeamActivity.needRecord_(p, ctx);
    if (Util.str(rec.state) !== 'OPEN') throw apiError_('INVALID_INPUT', 'Only an open follow-up can be changed.');
    const change = { business_id: Util.str(rec.lead_id) };
    if (p.remark !== undefined) change.remarks = p.remark;
    if (p.follow_up_date !== undefined) change.follow_up_date = p.follow_up_date;
    DashboardAPI.updateLead_(change, email, ctx);
    return TeamActivity.apiRecord_(rec.lead_id);
  },

  rescheduleFollowUp(p, email, ctx) {
    if (!Util.str(p.follow_up_date)) throw apiError_('INVALID_INPUT', 'Choose the new follow-up date.');
    return TeamActivity.updateFollowUp({ follow_up_id: p.follow_up_id, follow_up_date: p.follow_up_date }, email, ctx);
  },

  cancelFollowUp(p, email, ctx) {
    const rec = TeamActivity.needRecord_(p, ctx);
    if (Util.str(rec.state) !== 'OPEN') throw apiError_('INVALID_INPUT', 'Only an open follow-up can be cancelled.');
    DashboardAPI.updateLead_({ business_id: Util.str(rec.lead_id), follow_up_date: '' }, email, ctx);
    return TeamActivity.apiRecord_(rec.lead_id);
  },

  completeFollowUp(p, email, ctx) {
    const rec = TeamActivity.needRecord_(p, ctx);
    if (Util.str(rec.state) !== 'OPEN') throw apiError_('INVALID_INPUT', 'This follow-up is already finished.');
    return DashboardAPI.withLock_(function () {
      const lead = DashboardAPI.getRow_(CONFIG.SHEETS.LEADS, Util.str(rec.lead_id), true, ctx);
      const after = Object.assign({}, lead, { notification_status: 'DONE|' + FollowUps.today_() });
      SheetsManager.updateRow(CONFIG.SHEETS.LEADS, lead._row, { notification_status: after.notification_status });
      FollowUpLog.sync_(lead, after, email);
      return TeamActivity.apiRecord_(rec.lead_id);
    });
  },
};

/* ------------------------------------------------------------------ */
/* Run from the Apps Script editor                                     */
/* ------------------------------------------------------------------ */

/** Creates the Follow-up Activity sheet and fills it from the follow-ups already on leads. Safe to run again (it adds only what is missing). */
function setupTeamActivity() {
  Users.ensureOwnerColumns_(); // adds the discovered_by_* columns too
  const created = FollowUpLog.ensureSheet_();
  const added = created ? 0 : FollowUpLog.backfill_();
  TeamActivity.bump_();
  Logger.log('Team activity ready. Follow-up Activity sheet ' + (created ? 'created and filled from existing follow-ups' : 'already there; ' + added + ' missing follow-up(s) added') + '.');
}
