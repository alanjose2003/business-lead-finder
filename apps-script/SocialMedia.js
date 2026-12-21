/**
 * SocialMedia.js
 * ---------------------------------------------------------------
 * Manages Google Sheets persistence for Playwright-based social media
 * profile discovery:
 *   - Social_Media_Profiles
 *   - Social_Discovery_Tasks
 *
 * Uses business_id as the foreign key to Qualified Leads / Review Required /
 * Processed Index without modifying unrelated lead columns.
 */

const SOCIAL_PLATFORMS = Object.freeze([
  'instagram', 'facebook', 'linkedin', 'youtube', 'tiktok', 'twitter', 'pinterest',
]);

const SOCIAL_VERIFICATION_STATUSES = Object.freeze([
  'Verified', 'Needs Review', 'Not Found', 'Discovery Failed',
]);

const SOCIAL_TASK_STATUSES = Object.freeze([
  'Queued', 'Processing', 'Completed', 'Failed', 'Cancelled',
]);

const SocialMedia = {
  /** Lazily creates the social sheets if setup() has not been re-run yet. */
  ensureSheets() {
    const ss = SheetsManager.getSpreadsheet();
    [CONFIG.SHEETS.SOCIAL_PROFILES, CONFIG.SHEETS.SOCIAL_TASKS].forEach(function (name) {
      if (!ss.getSheetByName(name)) {
        SheetsManager.ensureSheet_(ss, name, CONFIG.SCHEMAS[name]);
      }
    });
  },

  /** Summary counts for the Social Media Discovery dashboard cards. */
  getSummary() {
    SocialMedia.ensureSheets();
    const profiles = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES);
    const tasks = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_TASKS);

    const processedBusinesses = {};
    const businessesWithProfiles = {};
    let discovered = 0;
    let verified = 0;
    let needsReview = 0;
    let notFound = 0;

    profiles.forEach(function (p) {
      const bid = Util.str(p.business_id);
      if (bid) processedBusinesses[bid] = true;
      const status = Util.str(p.verification_status);
      const url = Util.str(p.profile_url);
      if (url && status !== 'Not Found' && status !== 'Discovery Failed') {
        discovered++;
        if (bid) businessesWithProfiles[bid] = true;
      }
      if (status === 'Verified') verified++;
      else if (status === 'Needs Review') needsReview++;
      else if (status === 'Not Found') notFound++;
    });

    let failedTasks = 0;
    let activeTasks = 0;
    tasks.forEach(function (t) {
      const bid = Util.str(t.business_id);
      const status = Util.str(t.task_status);
      if (bid && (status === 'Completed' || status === 'Failed')) processedBusinesses[bid] = true;
      if (status === 'Failed') failedTasks++;
      if (status === 'Queued' || status === 'Processing') activeTasks++;
    });

    let businessesWithNoProfiles = 0;
    Object.keys(processedBusinesses).forEach(function (bid) {
      if (!businessesWithProfiles[bid]) businessesWithNoProfiles++;
    });

    return {
      total_businesses_processed: Object.keys(processedBusinesses).length,
      profiles_discovered: discovered,
      verified_profiles: verified,
      needs_review: needsReview,
      businesses_not_found: businessesWithNoProfiles,
      not_found_records: notFound,
      failed_tasks: failedTasks,
      active_tasks: activeTasks,
    };
  },

  /** Lists Social_Media_Profiles with optional filters. */
  listProfiles(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const bid = Util.str(p.business_id);
    const platform = Util.str(p.platform).toLowerCase();
    const status = Util.str(p.verification_status);
    const search = Util.str(p.search).toLowerCase();

    return SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES)
      .filter(function (row) {
        if (bid && Util.str(row.business_id) !== bid) return false;
        if (platform && Util.str(row.platform).toLowerCase() !== platform) return false;
        if (status && Util.str(row.verification_status) !== status) return false;
        if (search) {
          const hay = [row.business_name, row.profile_url, row.username, row.platform, row.business_id]
            .map(Util.str).join(' ').toLowerCase();
          if (hay.indexOf(search) === -1) return false;
        }
        return true;
      })
      .map(SocialMedia.formatProfile_);
  },

  /** Lists Social_Discovery_Tasks newest-first. */
  listTasks(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const bid = Util.str(p.business_id);
    const status = Util.str(p.task_status);
    const rows = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_TASKS)
      .filter(function (row) {
        if (bid && Util.str(row.business_id) !== bid) return false;
        if (status && Util.str(row.task_status) !== status) return false;
        return true;
      })
      .map(SocialMedia.formatTask_);
    rows.sort(function (a, b) {
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
    return rows;
  },

  /** Looks up a business record across Qualified Leads, Review Required, and Processed Index. */
  getBusinessRecord(businessId) {
    const id = Util.str(businessId);
    if (!id) throw apiError_('INVALID_INPUT', 'business_id is required.');

    const fromLeads = SheetsManager.readObjects(CONFIG.SHEETS.LEADS).find(function (r) {
      return Util.str(r.business_id) === id;
    });
    if (fromLeads) return SocialMedia.toBusinessInput_(fromLeads, 'Qualified Leads');

    const fromReview = SheetsManager.readObjects(CONFIG.SHEETS.REVIEW).find(function (r) {
      return Util.str(r.business_id) === id;
    });
    if (fromReview) return SocialMedia.toBusinessInput_(fromReview, 'Review Required');

    const fromIndex = SheetsManager.readObjects(CONFIG.SHEETS.INDEX).find(function (r) {
      return Util.str(r.business_id) === id;
    });
    if (fromIndex) return SocialMedia.toBusinessInput_(fromIndex, 'Processed Index');

    throw apiError_('NOT_FOUND', 'Business not found: ' + id);
  },

  /** Lists businesses from Qualified Leads and Review Required with their latest social discovery state. */
  listBusinesses(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const search = Util.str(p.search).toLowerCase();
    const websiteFilter = Util.str(p.website); // 'with' | 'without' | ''
    const statusFilter = Util.str(p.social_status); // 'unprocessed' | 'Verified' | 'Needs Review' | 'Not Found' | 'Failed' | 'Queued' | ''
    const page = Math.max(1, Util.int(p.page, 1));
    const pageSize = Math.min(100, Math.max(1, Util.int(p.pageSize, 25)));

    const profilesByBiz = {};
    SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES).forEach(function (row) {
      const bid = Util.str(row.business_id);
      if (!bid) return;
      if (!profilesByBiz[bid]) profilesByBiz[bid] = [];
      profilesByBiz[bid].push(SocialMedia.formatProfile_(row));
    });

    const latestTaskByBiz = {};
    SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_TASKS).forEach(function (row) {
      const bid = Util.str(row.business_id);
      if (!bid) return;
      const formatted = SocialMedia.formatTask_(row);
      const prev = latestTaskByBiz[bid];
      if (!prev || String(formatted.created_at) >= String(prev.created_at)) {
        latestTaskByBiz[bid] = formatted;
      }
    });

    const seen = {};
    const combined = [];
    [
      { sheet: CONFIG.SHEETS.LEADS, source: 'Qualified Leads' },
      { sheet: CONFIG.SHEETS.REVIEW, source: 'Review Required' },
    ].forEach(function (entry) {
      SheetsManager.readObjects(entry.sheet).forEach(function (row) {
        const bid = Util.str(row.business_id);
        if (!bid || seen[bid]) return;
        seen[bid] = true;
        const biz = SocialMedia.toBusinessInput_(row, entry.source);
        const profiles = profilesByBiz[bid] || [];
        const task = latestTaskByBiz[bid] || null;
        const derivedStatus = SocialMedia.deriveBusinessStatus_(profiles, task);
        if (websiteFilter === 'with' && !biz.website_url) return;
        if (websiteFilter === 'without' && biz.website_url) return;
        if (statusFilter && derivedStatus !== statusFilter) return;
        if (search) {
          const hay = [biz.business_name, biz.category, biz.city, biz.address, biz.website_url, biz.business_id]
            .join(' ').toLowerCase();
          if (hay.indexOf(search) === -1) return;
        }
        combined.push({
          business_id: biz.business_id,
          business_name: biz.business_name,
          category: biz.category,
          city: biz.city,
          location: biz.location,
          address: biz.address,
          website_url: biz.website_url,
          phone: biz.phone,
          record_source: biz.record_source,
          social_status: derivedStatus,
          profiles: profiles,
          latest_task: task,
        });
      });
    });

    const total = combined.length;
    const start = (page - 1) * pageSize;
    return {
      items: combined.slice(start, start + pageSize),
      total: total,
      page: page,
      pageSize: pageSize,
    };
  },

  /**
   * Upserts discovered social media profiles for a business.
   * Updates existing matching (business_id, platform, profile_url) or existing
   * Not Found placeholder for (business_id, platform) instead of creating duplicates.
   */
  upsertProfiles(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const businessId = Util.str(p.business_id);
    if (!businessId) throw apiError_('INVALID_INPUT', 'business_id is required.');
    const businessName = Util.str(p.business_name);
    const items = Array.isArray(p.profiles) ? p.profiles : [];
    const now = new Date();

    const existing = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES).filter(function (r) {
      return Util.str(r.business_id) === businessId;
    });

    const toAppend = [];
    const saved = [];

    items.forEach(function (item) {
      const platform = Util.str(item.platform).toLowerCase();
      if (SOCIAL_PLATFORMS.indexOf(platform) === -1) return;
      const profileUrl = Util.str(item.profile_url);
      const username = Util.str(item.username);
      const score = Math.max(0, Math.min(100, Number(item.confidence_score) || 0));
      const status = SOCIAL_VERIFICATION_STATUSES.indexOf(Util.str(item.verification_status)) !== -1
        ? Util.str(item.verification_status)
        : (score >= 85 ? 'Verified' : profileUrl ? 'Needs Review' : 'Not Found');
      const method = Util.str(item.discovery_method) || 'search';

      const normUrl = profileUrl.toLowerCase().replace(/\/+$/, '');
      let match = existing.find(function (r) {
        if (Util.str(r.platform).toLowerCase() !== platform) return false;
        const rUrl = Util.str(r.profile_url).toLowerCase().replace(/\/+$/, '');
        if (normUrl && rUrl === normUrl) return true;
        if (!normUrl && !rUrl) return true;
        // Replace an earlier "Not Found" placeholder when a real profile is discovered
        if (normUrl && !rUrl && Util.str(r.verification_status) === 'Not Found') return true;
        return false;
      });

      if (match) {
        const patch = {
          business_name: businessName || Util.str(match.business_name),
          profile_url: profileUrl,
          username: username,
          confidence_score: score,
          verification_status: status,
          discovery_method: method,
          last_checked_at: now,
        };
        SheetsManager.updateRow(CONFIG.SHEETS.SOCIAL_PROFILES, match._row, patch);
        saved.push(Object.assign({}, SocialMedia.formatProfile_(match), patch, {
          discovered_at: SocialMedia.fmtDate_(match.discovered_at),
          last_checked_at: SocialMedia.fmtDate_(now),
        }));
      } else {
        const record = {
          profile_id: Util.id('soc'),
          business_id: businessId,
          business_name: businessName,
          platform: platform,
          profile_url: profileUrl,
          username: username,
          confidence_score: score,
          verification_status: status,
          discovery_method: method,
          discovered_at: now,
          last_checked_at: now,
        };
        toAppend.push(record);
        saved.push(Object.assign({}, record, {
          discovered_at: SocialMedia.fmtDate_(now),
          last_checked_at: SocialMedia.fmtDate_(now),
        }));
      }
    });

    if (toAppend.length) {
      SheetsManager.appendObjects(CONFIG.SHEETS.SOCIAL_PROFILES, toAppend);
    }
    return { business_id: businessId, saved: saved.length, profiles: saved };
  },

  /** Updates a single profile_id (manual URL edit or verification status change). */
  updateProfile(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const profileId = Util.str(p.profile_id);
    if (!profileId) throw apiError_('INVALID_INPUT', 'profile_id is required.');

    const row = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES).find(function (r) {
      return Util.str(r.profile_id) === profileId;
    });
    if (!row) throw apiError_('NOT_FOUND', 'Social profile not found: ' + profileId);

    const patch = { last_checked_at: new Date() };
    if (p.profile_url !== undefined) patch.profile_url = Util.str(p.profile_url);
    if (p.username !== undefined) patch.username = Util.str(p.username);
    if (p.confidence_score !== undefined) {
      patch.confidence_score = Math.max(0, Math.min(100, Number(p.confidence_score) || 0));
    }
    if (p.verification_status !== undefined) {
      const st = Util.str(p.verification_status);
      if (SOCIAL_VERIFICATION_STATUSES.indexOf(st) === -1) {
        throw apiError_('INVALID_INPUT', 'Invalid verification_status: ' + st);
      }
      patch.verification_status = st;
    }

    SheetsManager.updateRow(CONFIG.SHEETS.SOCIAL_PROFILES, row._row, patch);
    return SocialMedia.formatProfile_(Object.assign({}, row, patch));
  },

  /** Removes an incorrect social profile row from Social_Media_Profiles. */
  deleteProfile(p) {
    SocialMedia.ensureSheets();
    const profileId = Util.str((p || {}).profile_id);
    if (!profileId) throw apiError_('INVALID_INPUT', 'profile_id is required.');
    const row = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_PROFILES).find(function (r) {
      return Util.str(r.profile_id) === profileId;
    });
    if (!row) throw apiError_('NOT_FOUND', 'Social profile not found: ' + profileId);
    SheetsManager.getSheet(CONFIG.SHEETS.SOCIAL_PROFILES).deleteRow(row._row);
    return { deleted: profileId };
  },

  /** Queues or updates discovery tasks in Social_Discovery_Tasks. */
  queueTasks(businessIds, force) {
    SocialMedia.ensureSheets();
    const ids = (Array.isArray(businessIds) ? businessIds : []).map(Util.str).filter(Boolean);
    if (!ids.length) return { queued: [], skipped: [] };

    const existingTasks = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_TASKS);
    const activeByBiz = {};
    const completedByBiz = {};
    existingTasks.forEach(function (t) {
      const bid = Util.str(t.business_id);
      const st = Util.str(t.task_status);
      if (st === 'Queued' || st === 'Processing') activeByBiz[bid] = t;
      if (st === 'Completed') completedByBiz[bid] = t;
    });

    const now = new Date();
    const toAppend = [];
    const queued = [];
    const skipped = [];

    ids.forEach(function (bid) {
      if (activeByBiz[bid]) {
        skipped.push({ business_id: bid, reason: 'already_active' });
        return;
      }
      if (!force && completedByBiz[bid]) {
        skipped.push({ business_id: bid, reason: 'already_completed' });
        return;
      }
      const task = {
        task_id: Util.id('stask'),
        business_id: bid,
        task_status: 'Queued',
        attempt_count: 0,
        created_at: now,
        started_at: '',
        completed_at: '',
        error_message: '',
      };
      toAppend.push(task);
      queued.push(SocialMedia.formatTask_(task));
    });

    if (toAppend.length) {
      SheetsManager.appendObjects(CONFIG.SHEETS.SOCIAL_TASKS, toAppend);
    }
    return { queued: queued, skipped: skipped };
  },

  /** Updates an existing task row by task_id (or creates one if supplied). */
  updateTask(p) {
    SocialMedia.ensureSheets();
    p = p || {};
    const taskId = Util.str(p.task_id);
    if (!taskId) throw apiError_('INVALID_INPUT', 'task_id is required.');

    const row = SheetsManager.readObjects(CONFIG.SHEETS.SOCIAL_TASKS).find(function (r) {
      return Util.str(r.task_id) === taskId;
    });

    if (!row) {
      const record = {
        task_id: taskId,
        business_id: Util.str(p.business_id),
        task_status: SOCIAL_TASK_STATUSES.indexOf(Util.str(p.task_status)) !== -1 ? Util.str(p.task_status) : 'Queued',
        attempt_count: Util.int(p.attempt_count, 0),
        created_at: p.created_at ? new Date(p.created_at) : new Date(),
        started_at: p.started_at ? new Date(p.started_at) : '',
        completed_at: p.completed_at ? new Date(p.completed_at) : '',
        error_message: Util.str(p.error_message),
      };
      SheetsManager.appendObjects(CONFIG.SHEETS.SOCIAL_TASKS, [record]);
      return SocialMedia.formatTask_(record);
    }

    const patch = {};
    if (p.task_status !== undefined) {
      const st = Util.str(p.task_status);
      if (SOCIAL_TASK_STATUSES.indexOf(st) === -1) throw apiError_('INVALID_INPUT', 'Invalid task_status: ' + st);
      patch.task_status = st;
    }
    if (p.attempt_count !== undefined) patch.attempt_count = Util.int(p.attempt_count, 0);
    if (p.started_at !== undefined) patch.started_at = p.started_at ? new Date(p.started_at) : '';
    if (p.completed_at !== undefined) patch.completed_at = p.completed_at ? new Date(p.completed_at) : '';
    if (p.error_message !== undefined) patch.error_message = Util.str(p.error_message);

    SheetsManager.updateRow(CONFIG.SHEETS.SOCIAL_TASKS, row._row, patch);
    return SocialMedia.formatTask_(Object.assign({}, row, patch));
  },

  /**
   * Called automatically when new business leads are saved by Scheduler.
   * Only runs when AUTO_SOCIAL_DISCOVERY === 'true'.
   */
  enqueueNewLeads(rows) {
    if (!Util.bool(Settings.get(CONFIG.PROPS.AUTO_SOCIAL_DISCOVERY))) return;
    const ids = (Array.isArray(rows) ? rows : []).map(function (r) { return Util.str(r.business_id); }).filter(Boolean);
    if (!ids.length) return;

    const result = SocialMedia.queueTasks(ids, false);
    const workerUrl = Util.str(Settings.get(CONFIG.PROPS.SOCIAL_WORKER_URL)).replace(/\/+$/, '');
    const workerSecret = Util.str(Settings.get(CONFIG.PROPS.SOCIAL_WORKER_SECRET));
    if (!workerUrl || !workerSecret || !result.queued.length) return;

    try {
      const businesses = result.queued.map(function (t) {
        return SocialMedia.getBusinessRecord(t.business_id);
      });
      UrlFetchApp.fetch(workerUrl + '/api/social-discovery/bulk', {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + workerSecret },
        payload: JSON.stringify({ businesses: businesses, trigger: 'auto' }),
        muteHttpExceptions: true,
      });
    } catch (err) {
      console.warn('Auto social discovery trigger failed: ' + err.message);
    }
  },

  /* ------------------------- helpers ------------------------- */

  toBusinessInput_(row, recordSource) {
    const city = Util.str(row.city);
    const district = Util.str(row.district);
    const state = Util.str(row.state);
    const location = [city, district, state].filter(function (v, i, arr) {
      return v && arr.indexOf(v) === i;
    }).join(', ') || Util.str(row.search_location);

    return {
      business_id: Util.str(row.business_id),
      business_name: Util.str(row.business_name),
      category: Util.str(row.category) || Util.str(row.subcategory) || Util.str(row.main_category),
      location: location,
      city: city,
      address: Util.str(row.address),
      website_url: Util.str(row.website_url),
      phone: Util.str(row.phone),
      record_source: recordSource,
    };
  },

  deriveBusinessStatus_(profiles, task) {
    if (task && (task.task_status === 'Queued' || task.task_status === 'Processing')) return task.task_status;
    if (profiles.some(function (p) { return p.verification_status === 'Verified'; })) return 'Verified';
    if (profiles.some(function (p) { return p.verification_status === 'Needs Review'; })) return 'Needs Review';
    if (task && task.task_status === 'Failed') return 'Failed';
    if (profiles.some(function (p) { return p.verification_status === 'Not Found'; }) || (task && task.task_status === 'Completed')) {
      return 'Not Found';
    }
    return 'Unprocessed';
  },

  formatProfile_(row) {
    return {
      profile_id: Util.str(row.profile_id),
      business_id: Util.str(row.business_id),
      business_name: Util.str(row.business_name),
      platform: Util.str(row.platform).toLowerCase(),
      profile_url: Util.str(row.profile_url),
      username: Util.str(row.username),
      confidence_score: Number(row.confidence_score) || 0,
      verification_status: Util.str(row.verification_status) || 'Needs Review',
      discovery_method: Util.str(row.discovery_method),
      discovered_at: SocialMedia.fmtDate_(row.discovered_at),
      last_checked_at: SocialMedia.fmtDate_(row.last_checked_at),
    };
  },

  formatTask_(row) {
    return {
      task_id: Util.str(row.task_id),
      business_id: Util.str(row.business_id),
      task_status: Util.str(row.task_status) || 'Queued',
      attempt_count: Util.int(row.attempt_count, 0),
      created_at: SocialMedia.fmtDate_(row.created_at),
      started_at: SocialMedia.fmtDate_(row.started_at),
      completed_at: SocialMedia.fmtDate_(row.completed_at),
      error_message: Util.str(row.error_message),
    };
  },

  fmtDate_(value) {
    if (!value) return '';
    if (value instanceof Date) return Utilities.formatDate(value, CONFIG.TIMEZONE, CONFIG.DATE_FORMAT);
    return Util.str(value);
  },
};
