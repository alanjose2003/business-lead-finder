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
 *   notification_status  '' (unread), READ or DONE, for the current follow_up_date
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

/** Time-driven trigger (hourly): sends due reminder emails. */
function runFollowUpReminders() {
  const result = FollowUps.run();
  console.log('Follow-up reminders: ' + JSON.stringify(result));
}

const FollowUps = {
  /** Today in the app's time zone, as yyyy-MM-dd. */
  today_() {
    return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  },

  /** A sheet value as yyyy-MM-dd ('' if empty or not a date). Sheets may turn the text into a Date. */
  dateOnly(value) {
    if (value instanceof Date) {
      return isNaN(value.getTime()) ? '' : Utilities.formatDate(value, CONFIG.TIMEZONE, 'yyyy-MM-dd');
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
    if (!prefs.enabled || !prefs.dashboard) return { today: today, unread: 0, items: [], disabled: true };
    const items = SheetsManager.readObjects(CONFIG.SHEETS.LEADS)
      .filter(function (r) {
        const date = FollowUps.dateOnly(r.follow_up_date);
        return FollowUps.alertOn(r.alert_enabled) && date && date <= today &&
          Util.str(r.alert_email).toLowerCase() === me && Util.str(r.notification_status) !== 'DONE';
      })
      .map(function (r) {
        const date = FollowUps.dateOnly(r.follow_up_date);
        return {
          business_id: Util.str(r.business_id),
          business_name: Util.str(r.business_name),
          category: Util.firstNonEmpty(r.subcategory, r.main_category, r.category),
          phone: Util.str(r.phone),
          follow_up_date: date,
          remarks: Util.str(r.remarks),
          overdue: date < today,
          read: Util.str(r.notification_status) === 'READ',
          reminder_status: Util.str(r.reminder_status),
        };
      })
      .sort(function (a, b) { return a.follow_up_date < b.follow_up_date ? -1 : a.follow_up_date > b.follow_up_date ? 1 : 0; });
    return { today: today, unread: items.filter(function (i) { return !i.read; }).length, items: items };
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
      SheetsManager.updateRow(CONFIG.SHEETS.LEADS, row._row, { notification_status: status });
      return FollowUps.listDue(email);
    });
  },

  /**
   * Sends one reminder email per lead per follow-up date. Run by the hourly trigger.
   * A failed send is recorded and tried again next hour.
   */
  run() {
    const result = { checked: 0, due: 0, sent: 0, failed: 0, skipped: 0 };
    const lock = LockService.getDocumentLock() || LockService.getScriptLock();
    if (!lock.tryLock(30000)) { result.skipped = -1; return result; } // busy: next hour tries again
    try {
      const name = CONFIG.SHEETS.LEADS;
      const headers = SheetsManager.getHeaders(name);
      if (headers.indexOf('follow_up_date') === -1) return result; // setupFollowUpReminders() not run yet
      SheetsManager.addMissingColumns(name);

      const today = FollowUps.today_();
      const allowed = Settings.getList(CONFIG.PROPS.ALLOWED_EMAILS);
      const rows = SheetsManager.readObjects(name);
      result.checked = rows.length;
      const prefsFor = {};
      const emailOn = function (owner) {
        if (!(owner in prefsFor)) prefsFor[owner] = FollowUps.prefs_(owner);
        return prefsFor[owner].enabled && prefsFor[owner].email;
      };

      rows.forEach(function (r) {
        const date = FollowUps.dateOnly(r.follow_up_date);
        if (!FollowUps.alertOn(r.alert_enabled) || !date || date > today) return;
        if (FollowUps.dateOnly(r.reminder_sent_for) === date) return; // already sent for this date
        const to = Util.str(r.alert_email).toLowerCase();
        if (!to || !emailOn(to)) return; // no owner, or the owner turned email reminders off in Settings
        result.due++;

        // Only dashboard users may receive reminders.
        if (!to || allowed.indexOf(to) === -1) {
          result.skipped++;
          SheetsManager.updateRow(name, r._row, {
            reminder_status: 'FAILED: ' + (to ? to + ' is not an allowed dashboard user' : 'no recipient'),
            reminder_sent_at: new Date(),
          });
          return;
        }
        if (MailApp.getRemainingDailyQuota() < 1) {
          result.failed++;
          SheetsManager.updateRow(name, r._row, { reminder_status: 'FAILED: daily email quota used up, will retry', reminder_sent_at: new Date() });
          return;
        }
        try {
          MailApp.sendEmail({ to: to, subject: FollowUps.subject_(r), body: FollowUps.body_(r, date), name: CONFIG.APP_NAME });
          result.sent++;
          SheetsManager.updateRow(name, r._row, { reminder_sent_for: date, reminder_sent_at: new Date(), reminder_status: 'SENT' });
        } catch (err) {
          result.failed++;
          console.error('Reminder email failed for ' + r.business_id + ': ' + err.message);
          SheetsManager.updateRow(name, r._row, {
            reminder_status: 'FAILED: ' + Http.redact(String(err.message)).slice(0, 200), reminder_sent_at: new Date(),
          });
        }
      });
      return result;
    } finally {
      lock.releaseLock();
    }
  },

  subject_(r) {
    return ('Follow-up Reminder – ' + Util.str(r.business_name)).replace(/[\r\n]+/g, ' ').slice(0, 200);
  },

  body_(r, date) {
    const parts = date.split('-').map(Number);
    const shown = Utilities.formatDate(new Date(parts[0], parts[1] - 1, parts[2], 12), CONFIG.TIMEZONE, 'd MMM yyyy');
    const line = function (label, value) { return label + ': ' + (Util.str(value) || '—'); };
    return [
      'Hello,',
      '',
      'This is a reminder to follow up with the following business:',
      '',
      line('Business Name', r.business_name),
      line('Category', Util.firstNonEmpty(r.subcategory, r.main_category, r.category)),
      line('Phone Number', r.phone),
      line('Follow-up Date', shown),
      line('Remarks', r.remarks),
      '',
      'Please open your Business Lead Finder dashboard to review the lead and continue your follow-up.',
      '',
      'Regards,',
      'Business Lead Finder',
    ].join('\n');
  },
};
