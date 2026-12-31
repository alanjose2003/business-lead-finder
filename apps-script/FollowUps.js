/**
 * FollowUps.js
 * ---------------------------------------------------------------
 * Remarks, follow-up dates and reminders for Qualified Leads.
 *
 * Stored on the lead's own row (Qualified Leads sheet, matched by business_id):
 *   remarks              free text
 *   follow_up_date       yyyy-MM-dd (date only, CONFIG.TIMEZONE)
 *   alert_enabled        '' (follows the owner's settings), TRUE, or FALSE (turned off for this lead)
 *   alert_email          who set the follow-up date (verified sign-in email): owns the reminder
 *   reminder_sent_for    the follow_up_date a reminder email was sent for (stops duplicates)
 *   reminder_sent_at     when the last send was tried
 *   reminder_status      SENT, or FAILED: <reason>
 *   notification_status  '' (unread), READ or DONE|yyyy-MM-dd (done on that day), for the current follow_up_date
 *
 * Each user's Follow-up Notification Settings (Settings page) are kept in Script
 * Properties under FOLLOWUP_PREFS:<email>: a master switch plus dashboard and email
 * options. Turning the master switch off stops new notifications and emails;
 * turning it on again never re-enables a lead whose alert_enabled is FALSE.
 *
 * Emails are sent by an hourly time-driven trigger (runFollowUpReminders), so
 * they go out even when nobody has the dashboard open.
 *
 * One-time setup: run setupFollowUpReminders() from the Apps Script editor
 * (authorizes sending email and installs the hourly trigger).
 */

const FOLLOW_UP_HANDLER = 'runFollowUpReminders';
const FOLLOW_UP_LAST_RUN = 'FOLLOW_UP_LAST_RUN'; // script property: when the hourly trigger last finished
const MAX_REMARKS_LENGTH = 2000;
const DATE_ONLY_FIELDS = ['follow_up_date', 'reminder_sent_for'];
const FOLLOW_UP_PREFS_PREFIX = 'FOLLOWUP_PREFS:';
const FOLLOW_UP_PREFS_DEFAULT = { enabled: true, dashboard: true, email: true };

/** Run once from the editor: adds the sheet columns, authorizes email and installs the trigger. */
function setupFollowUpReminders() {
  const ss = SheetsManager.getSpreadsheet();
  const name = CONFIG.SHEETS.LEADS;
  Logger.log('Sheet  ' + SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]));
  // Reading the quota makes Apps Script ask for permission to send email now.
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
  Logger.log(FollowUps.ensureTrigger() ? 'Hourly reminder trigger installed.' : 'Hourly reminder trigger already installed.');
}

/**
 * Run from the editor to test Gmail sending on its own: sends one sample follow-up alert to the Google
 * account you are running it with (never to a lead) and logs success or the exact error. If this email
 * arrives, sending works and the problem is in the lead's settings (run diagnoseFollowUps); if it fails,
 * the log says what to fix (usually the send-email permission).
 */
function sendTestFollowUpEmail() {
  const to = Util.str(Session.getEffectiveUser().getEmail()).toLowerCase();
  if (!to) { Logger.log('Could not read your Google account email. Run this from the Apps Script editor while signed in.'); return; }
  const sample = {
    business_name: 'Sample Business (test)', category: 'Test category', phone: '+91 00000 00000',
    city: 'Kochi', lead_status: 'FOLLOW_UP', lead_priority: 'HIGH', remarks: 'This is only a test of the follow-up email.',
  };
  try {
    MailApp.sendEmail({ to: to, subject: FollowUps.subject_(sample, FollowUps.today_()), body: FollowUps.body_(sample, FollowUps.today_()), name: CONFIG.APP_NAME });
    Logger.log('Test email sent to ' + to + '. Emails left today: ' + MailApp.getRemainingDailyQuota() + '. Check Inbox, Spam and Sent.');
  } catch (err) {
    Logger.log('Sending FAILED: ' + err.message);
  }
}

/**
 * Run from the editor when a reminder email does not arrive. Sends nothing: for every lead that has a
 * follow-up date it logs whether an email would go out now, and if not, exactly why.
 */
function diagnoseFollowUps() {
  const today = FollowUps.today_();
  const allowed = Users.allowedEmails();
  const triggers = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === FOLLOW_UP_HANDLER; }).length;
  Logger.log('Today: ' + today + ' | hourly trigger installed: ' + (triggers ? 'yes' : 'NO (run setupFollowUpReminders)') +
    ' | emails left today: ' + MailApp.getRemainingDailyQuota() + ' | allowed users: ' + allowed.length);
  let n = 0;
  SheetsManager.readObjects(CONFIG.SHEETS.LEADS).forEach(function (r) {
    if (!FollowUps.dateOnly(r.follow_up_date)) return;
    n++;
    Logger.log(Util.str(r.business_id) + ' ' + Util.str(r.business_name) + ' | date ' + FollowUps.dateOnly(r.follow_up_date) +
      ' | to ' + (Util.str(r.alert_email) || '(none)') + ' | ' + FollowUps.explain_(r, today, allowed));
  });
  if (!n) Logger.log('No lead has a follow-up date.');
}

/** Time-driven trigger (hourly): sends due reminder emails. */
function runFollowUpReminders() {
  const result = FollowUps.run();
  PropertiesService.getScriptProperties().setProperty(FOLLOW_UP_LAST_RUN, String(Date.now()));
  console.log('Follow-up reminders: ' + JSON.stringify(result));
}

const FollowUps = {
  /** The day of a moment in CONFIG.TIMEZONE (India: always UTC+5:30). Worked out here because Utilities.formatDate is slow when called for every lead. */
  dayOf_(date) { return new Date(date.getTime() + 19800000).toISOString().slice(0, 10); },

  /** Today in the app's time zone, as yyyy-MM-dd. */
  today_() {
    return FollowUps.dayOf_(new Date());
  },

  /** A sheet value as yyyy-MM-dd ('' if empty or not a date). Sheets may turn the text into a Date. */
  dateOnly(value) {
    if (value instanceof Date) {
      return isNaN(value.getTime()) ? '' : FollowUps.dayOf_(value);
    }
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(Util.str(value).trim());
    return m ? m[1] : '';
  },

  /** True for a real calendar date in yyyy-MM-dd form. */
  validDate_(text) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const parts = text.split('-').map(Number);
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return d.getUTCFullYear() === parts[0] && d.getUTCMonth() === parts[1] - 1 && d.getUTCDate() === parts[2];
  },

  /** A lead's alert is on unless it was turned off for that lead. */
  alertOn(value) {
    return Util.str(value).toUpperCase() !== 'FALSE';
  },

  prefsKey_(email) {
    return FOLLOW_UP_PREFS_PREFIX + Util.str(email).toLowerCase();
  },

  /** The user's notification settings (defaults: everything on). */
  prefs_(email) {
    const out = Object.assign({}, FOLLOW_UP_PREFS_DEFAULT);
    const raw = Settings.get(FollowUps.prefsKey_(email));
    if (!raw) return out;
    try {
      const saved = JSON.parse(raw);
      Object.keys(out).forEach(function (k) { if (typeof saved[k] === 'boolean') out[k] = saved[k]; });
    } catch (err) {
      console.error('Unreadable notification settings; using defaults.');
    }
    return out;
  },

  /** getNotificationSettings: the signed-in user's settings. Reminders go to the sign-in email. */
  getSettings(email) {
    return Object.assign(FollowUps.prefs_(email), { recipient: Util.str(email).toLowerCase() });
  },

  /** updateNotificationSettings: params enabled, dashboard, email (booleans; omitted = unchanged). */
  updateSettings(p, email) {
    const prefs = FollowUps.prefs_(email);
    let changed = false;
    Object.keys(prefs).forEach(function (k) {
      if (p[k] === undefined) return;
      if (typeof p[k] !== 'boolean' && ['true', 'false'].indexOf(Util.str(p[k]).toLowerCase()) === -1) {
        throw apiError_('INVALID_INPUT', k + ' must be true or false.');
      }
      prefs[k] = Util.bool(p[k]);
      changed = true;
    });
    if (!changed) throw apiError_('INVALID_INPUT', 'Nothing to update.');
    Settings.set(FollowUps.prefsKey_(email), JSON.stringify(prefs));
    if (prefs.enabled && prefs.email) {
      try { FollowUps.ensureTrigger(); } catch (err) { console.error('Reminder trigger not installed: ' + err.message); }
    }
    return FollowUps.getSettings(email);
  },

  /** Installs the hourly trigger if it is missing. Returns true when it was added. */
  ensureTrigger() {
    const exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === FOLLOW_UP_HANDLER; });
    if (exists) return false;
    ScriptApp.newTrigger(FOLLOW_UP_HANDLER).timeBased().everyHours(1).create();
    return true;
  },

  /**
   * Checks remarks / follow_up_date / alert_enabled from an updateLead request
   * and returns the cells to write. `current` is the lead row, `email` the signed-in user.
   */
  fieldsFromRequest(p, current, email) {
    const out = {};
    if (p.remarks !== undefined) {
      const remarks = Util.str(p.remarks).replace(/\r\n?/g, '\n').trim();
      if (remarks.length > MAX_REMARKS_LENGTH) {
        throw apiError_('INVALID_INPUT', 'Remarks can be at most ' + MAX_REMARKS_LENGTH + ' characters.');
      }
      out.remarks = remarks;
    }

    const savedDate = FollowUps.dateOnly(current.follow_up_date);
    let date = savedDate;
    if (p.follow_up_date !== undefined) {
      date = Util.str(p.follow_up_date).trim();
      if (date && !FollowUps.validDate_(date)) throw apiError_('INVALID_INPUT', 'Follow-up date is not a valid date.');
      // A saved date that is already overdue may stay; a new date cannot be in the past.
      if (date && date !== savedDate && date < FollowUps.today_()) {
        throw apiError_('INVALID_INPUT', 'Choose today or a later date for the follow-up.');
      }
      out.follow_up_date = date;
      if (date !== savedDate) {
        // New date: its notification starts unread and a new reminder email is allowed
        // (reminder_sent_for still holds the old date).
        out.notification_status = '';
        out.reminder_status = '';
      }
    }

    // The alert is controlled from Settings. A lead turned off on its own (FALSE) stays
    // off until a new follow-up date is chosen. alert_enabled is still accepted from
    // older dashboards.
    const wasOn = FollowUps.alertOn(current.alert_enabled);
    if (p.alert_enabled !== undefined) {
      const asked = Util.bool(p.alert_enabled);
      if (asked && !date) throw apiError_('INVALID_INPUT', 'Choose a follow-up date to turn the alert on.');
      out.alert_enabled = asked ? 'TRUE' : 'FALSE';
    } else if (date !== savedDate) {
      out.alert_enabled = ''; // a new date follows the user's notification settings
    }
    const on = Boolean(date) && (out.alert_enabled !== undefined ? FollowUps.alertOn(out.alert_enabled) : wasOn);
    // Whoever sets the follow-up date owns its reminder.
    if (on && (date !== savedDate || !wasOn || !Util.str(current.alert_email))) {
      out.alert_email = Util.str(email).toLowerCase();
    }
    return out;
  },

  /** Due follow-ups (alert on, date today or earlier, not done) for the signed-in user's alerts. */
  listDue(email) {
    const me = Util.str(email).toLowerCase();
    const today = FollowUps.today_();
    const prefs = FollowUps.prefs_(me);
    if (!prefs.enabled || !prefs.dashboard) return { today: today, unread: 0, items: [], done: [], disabled: true };
    // The user's follow-ups that are due (today or earlier); finished ones go to `done` (notification history).
    const mine = SheetsManager.readObjects(CONFIG.SHEETS.LEADS)
      .filter(function (r) {
        const date = FollowUps.dateOnly(r.follow_up_date);
        return FollowUps.alertOn(r.alert_enabled) && date && date <= today &&
          Util.str(r.alert_email).toLowerCase() === me;
      });
    const toItem = function (r) {
      const date = FollowUps.dateOnly(r.follow_up_date);
      return {
        business_id: Util.str(r.business_id),
        business_name: Util.str(r.business_name),
        category: Util.firstNonEmpty(r.subcategory, r.main_category, r.category),
        phone: Util.str(r.phone),
        follow_up_date: date,
        remarks: Util.str(r.remarks),
        overdue: date < today,
        read: Util.str(r.notification_status) === 'READ' || /^DONE/.test(Util.str(r.notification_status)),
        reminder_status: Util.str(r.reminder_status),
      };
    };
    const byDate = function (a, b) { return a.follow_up_date < b.follow_up_date ? -1 : a.follow_up_date > b.follow_up_date ? 1 : 0; };
    // History keeps a finished follow-up for one week after it was marked done; then it drops out on its own.
    const cutoff = Utilities.formatDate(new Date(Date.now() - 7 * 24 * 3600 * 1000), CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const isDone = function (r) { return /^DONE/.test(Util.str(r.notification_status)); };
    const doneOn = function (r) { return Util.str(r.notification_status).split('|')[1] || FollowUps.dateOnly(r.follow_up_date); }; // plain DONE (older rows): its follow-up date
    const done = mine.filter(function (r) { return isDone(r) && doneOn(r) >= cutoff; })
      .map(toItem).sort(byDate);
    const items = mine.filter(function (r) { return !isDone(r); })
      .map(toItem)
      .sort(byDate);
    return { today: today, unread: items.filter(function (i) { return !i.read; }).length, items: items, done: done };
  },

  /**
   * The notification_status to write when the owner of a due follow-up changes the lead (new remarks or
   * status), or '' when nothing should change. A new follow-up date starts a fresh, unread notification
   * instead, so it is not marked done here.
   */
  autoDone_(current, p, followUp, email) {
    const date = FollowUps.dateOnly(current.follow_up_date);
    if (!date || date > FollowUps.today_() || !FollowUps.alertOn(current.alert_enabled)) return '';
    if (Util.str(current.alert_email).toLowerCase() !== Util.str(email).toLowerCase()) return '';
    if (/^DONE/.test(Util.str(current.notification_status))) return '';
    if (followUp.notification_status !== undefined) return '';   // new date: a new notification
    const remarks = p.remarks !== undefined && followUp.remarks !== undefined && followUp.remarks !== Util.str(current.remarks);
    const status = p.lead_status !== undefined && Util.str(p.lead_status) !== Util.str(current.lead_status);
    return remarks || status ? 'DONE|' + FollowUps.today_() : '';
  },

  /** Marks one of the signed-in user's notifications READ or DONE. params: business_id, status */
  setNotification(p, email) {
    const id = Util.str(p.business_id);
    const status = Util.str(p.status).toUpperCase();
    if (!id) throw apiError_('INVALID_INPUT', 'business_id is required.');
    if (['READ', 'DONE'].indexOf(status) === -1) throw apiError_('INVALID_INPUT', 'status must be READ or DONE.');
    return DashboardAPI.withLock_(function () {
      const row = DashboardAPI.getRow_(CONFIG.SHEETS.LEADS, id, true);
      if (Util.str(row.alert_email).toLowerCase() !== Util.str(email).toLowerCase()) {
        throw apiError_('FORBIDDEN', 'This reminder belongs to another user.');
      }
      const mark = status === 'DONE' ? 'DONE|' + FollowUps.today_() : status;
      SheetsManager.updateRow(CONFIG.SHEETS.LEADS, row._row, { notification_status: mark });
      if (status === 'DONE') FollowUpLog.sync_(row, Object.assign({}, row, { notification_status: mark }), email);
      return FollowUps.listDue(email);
    });
  },

  /**
   * Sends one reminder email per lead per follow-up date. Run by the hourly trigger.
   * A failed send is recorded and tried again next hour.
   */
  run(waitMs) {
    const result = { checked: 0, due: 0, sent: 0, failed: 0, skipped: 0 };
    const name = CONFIG.SHEETS.LEADS;
    const headers = SheetsManager.getHeaders(name);
    if (headers.indexOf('follow_up_date') === -1) return result; // setupFollowUpReminders() not run yet
    SheetsManager.addMissingColumns(name);

    const today = FollowUps.today_();
    const allowed = Users.allowedEmails();
    const rows = SheetsManager.readObjects(name);
    result.checked = rows.length;
    const prefsFor = {};
    const emailOn = function (owner) {
      if (!(owner in prefsFor)) prefsFor[owner] = FollowUps.prefs_(owner);
      return prefsFor[owner].enabled && prefsFor[owner].email;
    };
    const due = function (r) {
      const date = FollowUps.dateOnly(r.follow_up_date);
      if (!FollowUps.alertOn(r.alert_enabled) || !date || date > today) return '';
      return FollowUps.dateOnly(r.reminder_sent_for) === date ? '' : date; // already sent for this date
    };

    rows.forEach(function (r) {
      if (result.skipped === -1 || !due(r)) return;
      const to = Util.str(r.alert_email).toLowerCase();
      if (!to || !emailOn(to)) return; // no owner, or the owner turned email reminders off in Settings
      // One lock per reminder, so searches and dashboard changes get their turn between two emails.
      try {
        WriteLock.run(function () {
          // Only the file that holds this lead: reading every user's file here would keep their saves waiting.
          const file = UserFiles.decode_(r._row).id;
          const fresh = SheetsManager.readOne_(name, file).filter(function (x) {
            return Util.str(x.business_id) === Util.str(r.business_id) && Util.str(x.company_id) === Util.str(r.company_id);
          })[0];
          if (fresh && file) fresh._row = UserFiles.encode_(file, fresh._row);
          if (!fresh || !due(fresh) || Util.str(fresh.alert_email).toLowerCase() !== to) return; // changed meanwhile
          result.due++;
          FollowUps.deliver_(fresh, due(fresh), to, allowed, result);
        }, waitMs || 30000);
      } catch (err) {
        if (err.code !== 'BUSY') throw err;
        result.skipped = -1;   // next hour tries again
      }
    });
    return result;
  },

  /** Plain-words verdict for one lead: would the hourly job email it now, and if not, why. */
  explain_(r, today, allowed) {
    const date = FollowUps.dateOnly(r.follow_up_date);
    if (!date) return 'no follow-up date';
    if (!FollowUps.alertOn(r.alert_enabled)) return 'NOT SENT: the alert is turned off for this lead (alert_enabled = FALSE)';
    if (date > today) return 'waiting: the date is in the future, the email goes out on ' + date;
    if (FollowUps.dateOnly(r.reminder_sent_for) === date) return 'already sent for this date (' + (Util.str(r.reminder_status) || 'SENT') + ')';
    const to = Util.str(r.alert_email).toLowerCase();
    if (!to) return 'NOT SENT: alert_email is empty, so nobody owns this reminder (set the date again from the dashboard)';
    const prefs = FollowUps.prefs_(to);
    if (!prefs.enabled) return 'NOT SENT: Follow-up alerts are OFF for ' + to + ' (Scheduler page)';
    if (!prefs.email) return 'NOT SENT: Email notifications are OFF for ' + to + ' (Scheduler page)';
    if (allowed.indexOf(to) === -1) return 'NOT SENT: ' + to + ' is not in the ALLOWED_EMAILS script property';
    if (!Companies.mayReceive_(to, r.company_id)) return 'NOT SENT: ' + to + ' is not an active member of this lead\'s company';
    return 'DUE: will be emailed by the next hourly run' + (Util.str(r.reminder_status) ? ' (last try: ' + Util.str(r.reminder_status) + ')' : '');
  },

  /**
   * Keeps reminders working without anyone running setup by hand: while the dashboard is open it
   * re-installs the hourly trigger if it is missing (at most every 6 hours). Only when that trigger has
   * not finished a run for two hours does the dashboard request send the due reminders itself (checked
   * at most every 10 minutes per company), so nobody waits for it in normal use. Never throws.
   */
  keepAlive_() {
    const cache = CacheService.getScriptCache();
    try {
      if (!cache.get('fu_trigger')) {
        cache.put('fu_trigger', '1', 21600);
        FollowUps.ensureTrigger();
      }
    } catch (err) { console.error('Reminder trigger not installed: ' + err.message); }
    try {
      const key = 'fu_sweep|' + String(Tenant.current_);
      if (!cache.get(key)) {
        cache.put(key, '1', 600);
        const last = Number(PropertiesService.getScriptProperties().getProperty(FOLLOW_UP_LAST_RUN)) || 0;
        if (Date.now() - last > 2 * 3600 * 1000) UserFiles.wholeCompany(function () { FollowUps.run(2000); }); // colleagues' reminders too
      }
    } catch (err) { console.error('Reminder sweep failed: ' + err.message); }
  },

  /** Sends the reminder for one lead and records the outcome on its row (SENT, or FAILED: reason, retried next hour). */
  deliver_(r, date, to, allowed, result) {
    const name = CONFIG.SHEETS.LEADS;
    // Only dashboard users may receive reminders.
    if (!to || allowed.indexOf(to) === -1) {
      result.skipped++;
      SheetsManager.updateRow(name, r._row, {
        reminder_status: 'FAILED: ' + (to ? to + ' is not an allowed dashboard user' : 'no recipient'),
        reminder_sent_at: new Date(),
      });
      return;
    }
    // With companies on, the recipient must still be an active member of the lead's own (active) company.
    if (!Companies.mayReceive_(to, r.company_id)) {
      result.skipped++;
      SheetsManager.updateRow(name, r._row, { reminder_status: 'FAILED: ' + to + ' is not an active member of this lead\'s company', reminder_sent_at: new Date() });
      return;
    }
    // Reminders are for the dashboard user only: never to the lead's own address (it is only shown as a detail).
    if (Util.str(r.email).trim().toLowerCase() === to) {
      result.skipped++;
      SheetsManager.updateRow(name, r._row, { reminder_status: 'FAILED: the recipient is the lead\'s own email address, not sent', reminder_sent_at: new Date() });
      return;
    }
    try {
      // Reading the quota is the first call that needs the "send email" permission: a missing permission
      // used to throw here, before anything was written, so the row showed no status at all.
      if (MailApp.getRemainingDailyQuota() < 1) {
        result.failed++;
        SheetsManager.updateRow(name, r._row, { reminder_status: 'FAILED: daily email quota used up, will retry', reminder_sent_at: new Date() });
        return;
      }
      MailApp.sendEmail({ to: to, subject: FollowUps.subject_(r, date), body: FollowUps.body_(r, date), name: CONFIG.APP_NAME });
      result.sent++;
      SheetsManager.updateRow(name, r._row, { reminder_sent_for: date, reminder_sent_at: new Date(), reminder_status: 'SENT' });
    } catch (err) {
      result.failed++;
      console.error('Reminder email failed for ' + r.business_id + ': ' + err.message);
      SheetsManager.updateRow(name, r._row, {
        reminder_status: 'FAILED: ' + Http.redact(String(err.message)).slice(0, 200), reminder_sent_at: new Date(),
      });
    }
  },

  /**
   * Called right after a lead is saved with a new follow-up date: when that date is today or earlier
   * the reminder is sent now instead of waiting for the hourly job. `r` is the lead row as saved.
   * Never throws (the lead is already saved); a failed send is recorded and retried by the hourly job.
   */
  sendNow_(r) {
    try {
      const date = FollowUps.dateOnly(r.follow_up_date);
      if (!date || date > FollowUps.today_() || !FollowUps.alertOn(r.alert_enabled)) return;
      if (FollowUps.dateOnly(r.reminder_sent_for) === date) return;
      const to = Util.str(r.alert_email).toLowerCase();
      const prefs = to ? FollowUps.prefs_(to) : null;
      if (!prefs || !prefs.enabled || !prefs.email) return;
      FollowUps.deliver_(r, date, to, Users.allowedEmails(), { sent: 0, failed: 0, skipped: 0 });
    } catch (err) {
      console.error('Immediate reminder not sent: ' + err.message);
    }
  },

  /** Subject: "Follow-up Alert" for a follow-up due today, "Missed Follow-up" for an overdue one. */
  subject_(r, date) {
    const missed = Boolean(date) && date < FollowUps.today_();
    return ((missed ? 'Missed Follow-up – ' : 'Follow-up Alert – ') + Util.str(r.business_name)).replace(/[\r\n]+/g, ' ').slice(0, 200);
  },

  /** The email body. Two formats: today's follow-up alert and a missed follow-up reminder. Empty optional details are left out. */
  body_(r, date) {
    const shownOf = function (d) {
      const t = d.split('-').map(Number);
      return Utilities.formatDate(new Date(t[0], t[1] - 1, t[2], 12), CONFIG.TIMEZONE, 'd MMM yyyy');
    };
    const shown = shownOf(date);
    const missed = date < FollowUps.today_();
    const line = function (label, value) { return label + ': ' + (Util.str(value) || '—'); };
    const optional = function (label, value) { return Util.str(value) ? [label + ': ' + Util.str(value)] : []; };
    const place = [r.city, r.district, r.state].map(Util.str).filter(function (v, i, all) { return v && all.indexOf(v) === i; }).join(', ');
    const humanize = function (v) { return Util.str(v).replace(/_/g, ' ').toLowerCase().replace(/^./, function (c) { return c.toUpperCase(); }); };
    const days = missed ? Math.round((Date.parse(FollowUps.today_() + 'T12:00:00Z') - Date.parse(date + 'T12:00:00Z')) / 86400000) : 0;
    const head = missed
      ? ['MISSED FOLLOW-UP', '', 'Hello,', '', 'This follow-up was due on ' + shown + ' (' + days + (days === 1 ? ' day' : ' days') + ' ago) and has not been completed yet.', '', 'Lead details:']
      : ['FOLLOW-UP ALERT', '', 'Hello,', '', 'You have a follow-up scheduled for today:', '', 'Lead details:'];
    const closing = missed
      ? ['Please contact this lead as soon as you can, then add a remark or update the status in your Business Lead Finder dashboard to close it.']
      : ['Please open your Business Lead Finder dashboard to review the lead and continue your follow-up.'];
    return [].concat(
      head,
      [line('Business Name', r.business_name),
        line('Category', Util.firstNonEmpty(r.subcategory, r.main_category, r.category)),
        line('Phone Number', r.phone)],
      optional('Email', r.email),
      optional('Address', r.address),
      optional('Location', place),
      optional('Website', r.website_url),
      optional('Lead Status', humanize(r.lead_status)),
      optional('Priority', humanize(r.lead_priority)),
      [line(missed ? 'Due Date' : 'Follow-up Date', shown), line('Remarks', r.remarks), ''],
      closing,
      ['', 'Regards,', 'Business Lead Finder']
    ).join('\n');
  },
};
