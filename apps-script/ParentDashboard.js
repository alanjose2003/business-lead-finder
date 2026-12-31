/**
 * ParentDashboard.js
 * ---------------------------------------------------------------
 * Figures for the parent company (CREZTIO). SUPER_ADMIN only (Companies.PARENT_ACTIONS, checked again here).
 * Each company is counted inside Tenant.run(companyId) with the same functions its own dashboard uses,
 * so the numbers match what that company sees.
 */
const ParentDashboard = {
  /** A qualified lead someone marked CONVERTED. */
  isConverted_(r) { return r.kind === 'qualified' && r.status.toUpperCase() === 'CONVERTED'; },

  /** One company's lead and follow-up figures. */
  figures_(companyId) {
    const memo = SheetsManager.memo_, key = 'figures|' + companyId;   // one request may need the same company more than once
    if (memo && memo[key]) return memo[key];
    const figures = Tenant.run(companyId, function () {
      const today = FollowUpLog.today_();
      const month = today.slice(0, 7);
      const seen = {};
      const leads = TeamActivity.discoveryRows_().filter(function (r) { if (!r.id || seen[r.id]) return false; seen[r.id] = true; return true; });
      const follow = TeamActivity.followRecords_();
      return {
        leads: leads, follow: follow,
        total_leads: leads.length,
        converted_leads: leads.filter(ParentDashboard.isConverted_).length,
        leads_today: leads.filter(function (r) { return r.day === today; }).length,
        leads_month: leads.filter(function (r) { return String(r.day || '').slice(0, 7) === month; }).length,
        open_follow_ups: follow.filter(function (f) { return f.state === 'OPEN'; }).length,
        missed_follow_ups: follow.filter(function (f) { return f.status === FOLLOW_STATUS.MISSED; }).length,
      };
    });
    if (memo) memo[key] = figures;
    return figures;
  },

  company_(id) {
    const c = Companies.byId_(id);
    if (!c) throw apiError_('NOT_FOUND', 'Company not found.');
    return c;
  },

  logs_(companyId) {
    return Companies.rows_(CONFIG.SHEETS.ACTIVITY_LOGS)
      .filter(function (r) { return !companyId || Util.str(r.company_id) === companyId; })
      .map(function (r) {
        const t = Util.date(r.timestamp);
        return {
          activity_id: Util.str(r.activity_id), company_id: Util.str(r.company_id), user_email: Util.str(r.user_email),
          user_name: Util.str(r.user_name), activity_type: Util.str(r.activity_type), description: Util.str(r.description),
          timestamp: t ? t.toISOString() : '',
        };
      })
      .sort(function (a, b) { return a.timestamp < b.timestamp ? 1 : -1; });
  },

  named_(rows) {
    const names = {};
    Companies.table_().forEach(function (c) { names[c.companyId] = c.displayName; });
    return rows.map(function (r) { return Object.assign(r, { company_name: names[r.company_id] || '' }); });
  },

  /**
   * Every company and the totals. With start_date and end_date (and due_date: how far ahead follow-ups count) the answer also
   * has `period`: the parent company's own figures for those days, so the whole page comes from one request.
   */
  getParentOverview(p, ctx) {
    Companies.requireSuper_(ctx);
    p = p || {};
    const last = {};
    Companies.rows_(CONFIG.SHEETS.ACTIVITY_LOGS).forEach(function (r) {
      const id = Util.str(r.company_id), t = Util.date(r.timestamp), iso = t ? t.toISOString() : '';
      if (iso > (last[id] || '')) last[id] = iso;
    });
    const companies = Companies.listCompanies({}, ctx).map(function (c) {
      const f = ParentDashboard.figures_(c.company_id);
      return Object.assign(c, {
        total_leads: f.total_leads, converted_leads: f.converted_leads, leads_today: f.leads_today, leads_month: f.leads_month,
        open_follow_ups: f.open_follow_ups, missed_follow_ups: f.missed_follow_ups, last_activity: last[c.company_id] || '',
      });
    });
    const sum = function (key) { return companies.reduce(function (n, c) { return n + c[key]; }, 0); };
    // The parent (CREZTIO) is the company that owns the original data. It is also a company using the product, so company counts include it.
    const parentId = Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID));
    companies.forEach(function (c) { c.is_parent = c.company_id === parentId; });
    companies.sort(function (a, b) { return (b.is_parent ? 1 : 0) - (a.is_parent ? 1 : 0); });
    const own = companies.filter(function (c) { return c.is_parent; })[0] || { total_leads: 0, leads_month: 0 };
    const list = ParentDashboard.people_();
    // Each person counts once: an administrator anywhere is an admin, everyone else a user.
    const active = {};
    list.forEach(function (m) { if (m.status === ACCOUNT_STATUS.ACTIVE) active[m.email] = active[m.email] || m.role === ROLE.ADMIN; });
    const emails = Object.keys(active);
    const admins = emails.filter(function (e) { return active[e]; }).length;
    return {
      period: Util.str(p.start_date) && own.company_id ? ParentDashboard.period_(own.company_id, p, ctx) : undefined,
      summary: {
        parent_company_id: own.company_id || '',
        companies: companies.length,
        active_companies: companies.filter(function (c) { return c.status === COMPANY_STATUS.ACTIVE; }).length,
        users: emails.length, admins: admins, members: emails.length - admins,
        total_leads: own.total_leads, leads_today: sum('leads_today'), leads_month: own.leads_month,
        open_follow_ups: sum('open_follow_ups'), missed_follow_ups: sum('missed_follow_ups'),
      },
      companies: companies,
      people: list,
    };
  },

  /** One row per person per company. Only the fields named here leave the Users sheet. */
  people_() {
    const accounts = {};
    Users.table_().forEach(function (u) { accounts[u.email] = u; });
    return Companies.memberships_().filter(function (m) { return accounts[m.email]; }).map(function (m) {
      const u = accounts[m.email];
      return {
        company_id: m.companyId, email: u.email, full_name: u.name,
        role: m.role === COMPANY_ROLE.ADMIN ? ROLE.ADMIN : ROLE.USER,
        status: m.status === 'ACTIVE' && u.status === ACCOUNT_STATUS.ACTIVE ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.INACTIVE,
        last_login: u.lastLogin,
      };
    });
  },

  period_(companyId, p, ctx) {
    const range = { start_date: p.start_date, end_date: p.end_date, target_company_id: companyId };
    const due = Util.str(p.due_date) || Util.str(p.end_date);
    return {
      leads: ParentDashboard.getParentPerformance(range, ctx),
      users: ParentDashboard.getParentPerformance(Object.assign({ by: 'user' }, range), ctx),
      follow_ups: TeamActivity.counts_(TeamActivity.followFilter_(ParentDashboard.figures_(companyId).follow, { from: Util.str(p.start_date), to: due })),
    };
  },

  /** Daily values per company. params: start_date, end_date, metric ('leads' | 'follow_ups_completed'), target_company_id. */
  getParentPerformance(p, ctx) {
    Companies.requireSuper_(ctx);
    p = p || {};
    const start = Util.str(p.start_date), end = Util.str(p.end_date);
    if (!FollowUps.validDate_(start) || !FollowUps.validDate_(end) || start > end) throw apiError_('INVALID_INPUT', 'Choose a valid start and end date.');
    const len = FollowUpLog.daysBetween_(start, end) + 1;
    if (len > 400) throw apiError_('INVALID_INPUT', 'Choose a range of at most 400 days.');
    const metric = Util.str(p.metric) === 'follow_ups_completed' ? 'follow_ups_completed' : 'leads';
    const only = Util.str(p.target_company_id);
    const dates = [], index = {};
    for (let i = 0; i < len; i++) { const d = TeamActivity.addDays_(start, i); dates.push(d); index[d] = i; }
    if (Util.str(p.by) === 'user') return ParentDashboard.userSeries_(only, dates, index, metric);
    const companies = only ? [ParentDashboard.company_(only)] : Companies.table_();
    return {
      dates: dates, metric: metric,
      series: companies.map(function (c) {
        const f = ParentDashboard.figures_(c.companyId);
        const values = dates.map(function () { return 0; });
        const days = metric === 'leads' ? f.leads.map(function (r) { return r.day; })
          : f.follow.filter(function (x) { return x.status === FOLLOW_STATUS.COMPLETED; }).map(function (x) { return FollowUps.dateOnly(x.completed_at); });
        days.forEach(function (d) { if (d in index) values[index[d]]++; });
        return {
          company_id: c.companyId, name: c.displayName, values: values, total: values.reduce(function (a, b) { return a + b; }, 0),
          converted: f.leads.filter(function (r) { return r.day in index && ParentDashboard.isConverted_(r); }).length,   // found in the period, converted since
        };
      }),
    };
  },

  /** One series per member of one company (the parent when none is named). Only that company's rows are counted. */
  userSeries_(companyId, dates, index, metric) {
    const c = ParentDashboard.company_(companyId || Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID)));
    const f = ParentDashboard.figures_(c.companyId);
    let members = Tenant.run(c.companyId, function () { return Users.people_(); });
    // Creztio's own graph compares its users only; its administrators get no line.
    if (c.companyId === Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID))) members = members.filter(function (u) { return u.role !== ROLE.ADMIN; });
    const perDay = function (days) {
      const values = dates.map(function () { return 0; });
      days.forEach(function (d) { if (d in index) values[index[d]]++; });
      return values;
    };
    const total = function (values) { return values.reduce(function (a, b) { return a + b; }, 0); };
    const series = members.map(function (u) {
      const mine = f.leads.filter(function (r) { return r.by_email === u.email; });
      const leads = perDay(mine.map(function (r) { return r.day; }));
      const won = perDay(mine.filter(ParentDashboard.isConverted_).map(function (r) { return r.day; }));   // on the day the lead was found
      const done = perDay(f.follow.filter(function (x) {
        return x.status === FOLLOW_STATUS.COMPLETED && Util.str(x.completed_by_email || x.assigned_to_email).toLowerCase() === u.email;
      }).map(function (x) { return FollowUps.dateOnly(x.completed_at); }));
      const values = metric === 'leads' ? leads : done;
      return {
        company_id: u.email, name: u.name || u.email.split('@')[0], role: u.role, active: u.status === ACCOUNT_STATUS.ACTIVE,
        leads: leads, follow_ups: done, values: values, total: total(values),
        converted: total(won), converted_days: won,
      };
    }).filter(function (s) { return s.active || total(s.leads) || total(s.follow_ups); })
      .sort(function (a, b) { return a.company_id < b.company_id ? -1 : 1; });   // a stable order, so each person keeps their colour
    return { dates: dates, metric: metric, company: c.displayName, series: series };
  },

  getCompanyDetail(p, ctx) {
    Companies.requireSuper_(ctx);
    const c = ParentDashboard.company_((p || {}).target_company_id);
    const f = ParentDashboard.figures_(c.companyId);
    const users = Tenant.run(c.companyId, function () {
      const follow = {};
      TeamActivity.performance_(f.follow).forEach(function (u) { follow[u.email] = u; });
      return Users.people_().map(function (u) {
        const w = follow[u.email] || {};
        return {
          user_id: u.userId, email: u.email, full_name: u.name, role: u.role, account_status: u.status, last_login: u.lastLogin,
          leads: f.leads.filter(function (r) { return r.by_email === u.email; }).length,
          follow_ups_completed: w.completed || 0, follow_ups_missed: w.missed || 0, completion_percent: w.completion_percent === undefined ? null : w.completion_percent,
        };
      }).sort(function (a, b) { return b.leads - a.leads; });
    });
    const runs = Tenant.run(c.companyId, function () {
      return SheetsManager.readObjects(CONFIG.SHEETS.LOGS).map(function (l) {
        const t = Util.date(l.execution_start);
        return { execution_id: Util.str(l.execution_id), started: t ? t.toISOString() : '', status: Util.str(l.execution_status), run_by: Util.str(l.owner_email), new_leads: Util.int(l.new_leads_inserted, 0) };
      }).sort(function (a, b) { return a.started < b.started ? 1 : -1; }).slice(0, 10);
    });
    return {
      company: Companies.getCompany({ company_id: c.companyId }, ctx),
      summary: {
        total_leads: f.total_leads, leads_today: f.leads_today, leads_month: f.leads_month,
        open_follow_ups: f.open_follow_ups, missed_follow_ups: f.missed_follow_ups,
      },
      users: users, runs: runs, activities: ParentDashboard.logs_(c.companyId).slice(0, 15),
    };
  },

  /** params: target_company_id (optional), page, pageSize. Newest first. */
  listActivities(p, ctx) {
    Companies.requireSuper_(ctx);
    p = p || {};
    const rows = ParentDashboard.logs_(Util.str(p.target_company_id));
    const pageSize = Math.min(Math.max(Util.int(p.pageSize, 25), 1), 100);
    const page = Math.max(Util.int(p.page, 1), 1);
    return { total: rows.length, page: page, pageSize: pageSize, items: ParentDashboard.named_(rows.slice((page - 1) * pageSize, page * pageSize)) };
  },
};
