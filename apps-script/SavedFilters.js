/**
 * Saved filters: named Overview filter selections (category, location, lead
 * status, priority, website, qualification) each user can reuse.
 *
 * Stored in the "Saved Filters" sheet (created on first save), one row per
 * filter: user_email, filter_id, name, filter_json, created_at, updated_at.
 * Every action works only on rows whose user_email is the verified sign-in
 * email, so one user never sees or changes another user's filters.
 * Saving or deleting a filter never touches leads, searches or logs.
 */

const SAVED_FILTER_LIMIT = 50;
const SAVED_FILTER_NAME_MAX = 60;

const SavedFilters = {
  list(email) {
    const userEmail = DashboardAPI.userEmail_(email);
    return SavedFilters.rows_(userEmail)
      .map(SavedFilters.toApi_)
      .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  },

  /**
   * params: name, filter, overwrite (replace an existing filter with the same name),
   *         filter_id (edit that filter: rename it, and update its values when filter is given).
   */
  save(p, email) {
    const userEmail = DashboardAPI.userEmail_(email);
    const name = Util.str(p.name).replace(/\s+/g, ' ').trim();
    if (!name) throw apiError_('INVALID_INPUT', 'Enter a name for the filter.');
    if (name.length > SAVED_FILTER_NAME_MAX) {
      throw apiError_('INVALID_INPUT', 'Use a name of at most ' + SAVED_FILTER_NAME_MAX + ' characters.');
    }
    const editId = Util.str(p.filter_id).trim();
    const keepValues = editId && (p.filter === undefined || p.filter === null);   // rename only
    const filter = SavedFilters.clean_(p.filter);
    if (!keepValues && !Object.keys(filter).some(function (k) { return filter[k]; })) {   // a discovery object counts too
      throw apiError_('INVALID_INPUT', 'Choose at least one filter before saving.');
    }
    const json = JSON.stringify(filter);

    return DashboardAPI.withLock_(function () {
      SavedFilters.sheet_(true);
      const mine = SavedFilters.rows_(userEmail);
      const same = mine.filter(function (r) { return Util.str(r.name).toLowerCase() === name.toLowerCase(); })[0];
      const now = new Date();
      let id;
      if (editId) {
        const row = mine.filter(function (r) { return Util.str(r.filter_id) === editId; })[0];
        if (!row) throw apiError_('NOT_FOUND', 'That saved filter no longer exists.');
        if (same && same !== row) {
          throw apiError_('DUPLICATE', 'You already have a saved filter named "' + Util.str(same.name) + '".');
        }
        id = editId;
        const fields = { name: name, updated_at: now };
        if (!keepValues) fields.filter_json = json;
        SheetsManager.updateRow(CONFIG.SHEETS.SAVED_FILTERS, row._row, fields);
      } else if (same) {
        if (p.overwrite !== true) {
          throw apiError_('DUPLICATE', 'You already have a saved filter named "' + Util.str(same.name) + '".');
        }
        id = Util.str(same.filter_id);
        SheetsManager.updateRow(CONFIG.SHEETS.SAVED_FILTERS, same._row, { name: name, filter_json: json, updated_at: now });
      } else {
        if (mine.length >= SAVED_FILTER_LIMIT) {
          throw apiError_('LIMIT', 'You can keep up to ' + SAVED_FILTER_LIMIT + ' saved filters. Delete one first.');
        }
        id = Util.shortId('SF');
        SheetsManager.appendObjects(CONFIG.SHEETS.SAVED_FILTERS, [{
          user_email: userEmail, filter_id: id, name: name, filter_json: json, created_at: now, updated_at: now,
        }]);
      }
      const filters = SavedFilters.list(userEmail);
      return { saved: filters.filter(function (f) { return f.filter_id === id; })[0], filters: filters };
    });
  },

  /** Deletes one of the signed-in user's filters, nothing else. */
  remove(p, email) {
    const userEmail = DashboardAPI.userEmail_(email);
    const id = Util.str(p.filter_id).trim();
    if (!id) throw apiError_('INVALID_INPUT', 'Missing filter_id.');
    return DashboardAPI.withLock_(function () {
      const row = SavedFilters.rows_(userEmail).filter(function (r) { return Util.str(r.filter_id) === id; })[0];
      if (!row) throw apiError_('NOT_FOUND', 'That saved filter no longer exists.');
      SheetsManager.deleteRow(CONFIG.SHEETS.SAVED_FILTERS, row._row);
      return { filter_id: id, filters: SavedFilters.list(userEmail) };
    });
  },

  /* ------------------------- internals ------------------------- */

  sheet_(create) {
    const name = CONFIG.SHEETS.SAVED_FILTERS;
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

  rows_(userEmail) {
    if (!SavedFilters.sheet_(false)) return [];
    return SheetsManager.readObjects(CONFIG.SHEETS.SAVED_FILTERS).filter(function (r) {
      return Util.str(r.user_email).toLowerCase() === userEmail && Util.str(r.filter_id);
    });
  },

  toApi_(r) {
    let filter = {};
    try { filter = SavedFilters.clean_(JSON.parse(Util.str(r.filter_json) || '{}')); } catch (err) { filter = SavedFilters.clean_({}); }
    const iso = function (d) { return d instanceof Date && !isNaN(d.getTime()) ? d.toISOString() : Util.str(d); };
    return { filter_id: Util.str(r.filter_id), name: Util.str(r.name), filter: filter, created_at: iso(r.created_at), updated_at: iso(r.updated_at) };
  },

  /** Keeps only the Overview filter fields, with limits; anything else is dropped. */
  clean_(f) {
    f = f && typeof f === 'object' ? f : {};
    const text = function (v, max) { return Util.str(v).trim().slice(0, max); };
    const pick = function (v, allowed) { v = Util.str(v); return allowed.indexOf(v) !== -1 ? v : ''; };
    const out = {
      main_category: text(f.main_category, 120),
      subcategory: text(f.subcategory, 120),
      city: text(f.city, 120),
      status: text(f.status, 60),
      priority: pick(Util.str(f.priority).toUpperCase(), ['HIGH', 'MEDIUM', 'LOW']),
      website: pick(f.website, ['with', 'without']),
      group: pick(f.group, ['qualified', 'review', 'website']),
    };
    const by = text(f.discovered_by, 120).toLowerCase();
    if (by) out.discovered_by = by; // optional, so older saved filters stay as they were
    const discovery = SavedFilters.cleanDiscovery_(f.discovery);
    if (discovery) out.discovery = discovery;
    return out;
  },

  /**
   * The search (discovery) part of a saved filter: the same fields as a search config in the
   * dashboard form. Kept only when something is chosen; anything unknown is dropped.
   */
  cleanDiscovery_(d) {
    if (!d || typeof d !== 'object') return null;
    const text = function (v, max) { return Util.str(v).trim().slice(0, max); };
    const list = function (v) {
      return (Array.isArray(v) ? v : []).map(function (x) { return text(x, 80); }).filter(Boolean).slice(0, 300);
    };
    const digits = function (v, max) { const s = text(v, 12); return /^\d+(\.\d+)?$/.test(s) ? s : ''; };
    const out = {
      config_id: text(d.config_id, 40),
      custom: d.custom === true,
      business_category: text(d.business_category, 120),
      search_keywords: text(d.search_keywords, 200),
      all: d.all === true,
      mains: list(d.mains),
      subs: list(d.subs),
      target_city: text(d.target_city, 120),
      target_district: text(d.target_district, 120),
      target_state: text(d.target_state, 120),
      country: text(d.country, 80),
      radius_km: digits(d.radius_km),
      max_results: digits(d.max_results),
      enabled: d.enabled === true,
      place_id: text(d.place_id, 80),
    };
    const chosen = out.business_category || out.all || out.subs.length || out.target_city || out.target_district || out.target_state
      || out.place_id || out.radius_km || out.enabled || (out.max_results && out.max_results !== '100');
    return chosen ? out : null;
  },
};
