/**
 * Support.js
 * ---------------------------------------------------------------
 * Complaints and replies between users and Creztio. One conversation per account per company, one row per message.
 * "Desk" = who answers: the SUPER_ADMIN and Creztio's administrators. Everyone else sees only their own conversation.
 * The sheet is not a tenant sheet, so every read and write is filtered here.
 */
const Support = {
  MAX_LENGTH: 2000,

  isDesk_(ctx) {
    if (!Companies.enabled()) return Boolean(ctx.isAdmin);
    if (ctx.isSuper) return true;
    // Not ctx.isAdmin: that is also true for another company's administrator in their own workspace.
    const parentId = Util.str(Settings.get(MIGRATION_PROPS.COMPANY_ID));
    return Companies.workspacesFor_(ctx.email).some(function (w) { return w.company.companyId === parentId && w.membership.role === COMPANY_ROLE.ADMIN; });
  },

  threadId_(companyId, email) { return Util.str(companyId) + '|' + Util.str(email).toLowerCase(); },

  rows_() { return Companies.rows_(CONFIG.SHEETS.SUPPORT); },

  isFromSupport_(r) { return Util.str(r.from_support).toUpperCase() === 'TRUE'; },

  /** The rows this account may see. */
  visible_(ctx) {
    const rows = Support.rows_().filter(function (r) { return Util.str(r.thread_id); });
    if (Support.isDesk_(ctx)) return rows;
    const mine = Support.threadId_(ctx.companyId, ctx.email);
    return rows.filter(function (r) { return Util.str(r.thread_id) === mine; });
  },

  listSupportMessages(p, ctx) {
    const desk = Support.isDesk_(ctx);
    const names = {};
    Companies.table_().forEach(function (c) { names[c.companyId] = c.displayName; });
    const threads = {};
    let unread = 0;
    Support.visible_(ctx).forEach(function (r) {
      const id = Util.str(r.thread_id), mine = Support.isFromSupport_(r), at = Util.date(r.created_at);
      const t = threads[id] || (threads[id] = {
        thread_id: id, company_name: names[Util.str(r.company_id)] || '', user_email: Util.str(r.user_email), user_name: '', unread: 0, last_at: '', messages: [],
      });
      if (!mine) t.user_name = Util.str(r.sender_name);
      // Unread = written by the other side and not opened yet.
      if (mine !== desk && !r.read_at) { t.unread++; unread++; }
      const iso = at ? at.toISOString() : '';
      if (iso > t.last_at) t.last_at = iso;
      // Users see "Support", not which person at Creztio answered.
      t.messages.push({ message_id: Util.str(r.message_id), from_support: mine, sender_name: mine && !desk ? 'Support' : Util.str(r.sender_name), body: Util.str(r.body), created_at: iso });
    });
    const list = Object.keys(threads).map(function (k) { threads[k].messages = threads[k].messages.slice(-100); return threads[k]; })
      .sort(function (a, b) { return a.last_at < b.last_at ? 1 : -1; });
    return { desk: desk, unread: unread, threads: list };
  },

  /** A user writes to Creztio (params: message), or the desk replies (params: message, thread_id). Sender and company come from the session. */
  sendSupportMessage(p, ctx) {
    p = p || {};
    const body = Util.str(p.message).trim();
    if (!body) throw apiError_('INVALID_INPUT', 'Write a message first.');
    if (body.length > Support.MAX_LENGTH) throw apiError_('INVALID_INPUT', 'Keep the message under ' + Support.MAX_LENGTH + ' characters.');
    const desk = Support.isDesk_(ctx);
    return DashboardAPI.withLock_(function () {
      let companyId = ctx.companyId, owner = ctx.email;
      if (desk) {
        const first = Support.rows_().filter(function (r) { return Util.str(r.thread_id) === Util.str(p.thread_id); })[0];
        if (!first) throw apiError_('NOT_FOUND', 'Conversation not found.');
        companyId = Util.str(first.company_id);
        owner = Util.str(first.user_email).toLowerCase();
      } else if (Companies.enabled() && !companyId) {
        throw apiError_('COMPANY_REQUIRED', 'Choose a company workspace first.');
      }
      // Only when missing: ensureSheet_ reformats the whole tab.
      if (!Companies.sheetHas_(CONFIG.SHEETS.SUPPORT)) SheetsManager.ensureSheet_(SheetsManager.getSpreadsheet(), CONFIG.SHEETS.SUPPORT, CONFIG.SCHEMAS[CONFIG.SHEETS.SUPPORT]);
      const rec = Users.byEmail_(ctx.email);
      SheetsManager.appendObjects(CONFIG.SHEETS.SUPPORT, [{
        message_id: Util.shortId('MSG'), thread_id: Support.threadId_(companyId, owner), company_id: companyId, user_email: owner,
        sender_email: ctx.email, sender_name: (rec && rec.name) || ctx.name || ctx.email.split('@')[0],
        from_support: desk ? 'TRUE' : 'FALSE', body: body, created_at: new Date(), read_at: '',
      }]);
      return Support.listSupportMessages({}, ctx);
    });
  },

  /** Marks the other side's messages of one conversation as read. */
  markSupportRead(p, ctx) {
    const id = Util.str((p || {}).thread_id);
    const desk = Support.isDesk_(ctx);
    if (!desk && id !== Support.threadId_(ctx.companyId, ctx.email)) throw apiError_('FORBIDDEN', 'You do not have permission to do that.');
    return DashboardAPI.withLock_(function () {
      Support.rows_().forEach(function (r) {
        if (Util.str(r.thread_id) === id && Support.isFromSupport_(r) !== desk && !r.read_at) SheetsManager.updateRow(CONFIG.SHEETS.SUPPORT, r._row, { read_at: new Date() });
      });
      return Support.listSupportMessages({}, ctx);
    });
  },
};
