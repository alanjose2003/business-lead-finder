/**
 * Overture.js
 * ---------------------------------------------------------------
 * Overture Maps (https://overturemaps.org) is a free, open map dataset.
 * It is used two ways:
 *   1. Source of businesses. For searches made with the category list
 *      (Categories.js) Overture is searched FIRST for each subcategory, then
 *      OpenStreetMap. For older free-text searches it runs after
 *      OpenStreetMap. The same shop found by both is skipped.
 *   2. Fills in missing phone numbers, emails, websites and social links of
 *      OpenStreetMap businesses.
 *
 * Overture publishes its places as a free public table in Google BigQuery:
 *   bigquery-public-data.overture_maps.place
 * Apps Script reads it with the built-in BigQuery service. BigQuery's free
 * "sandbox" (no billing card) allows 1 TiB of query data per month, so:
 *   - every query is estimated first (a free "dry run"),
 *   - a query whose estimate is over OVERTURE_MAX_GB_PER_QUERY is not run,
 *   - the month's real total is capped by OVERTURE_MONTHLY_GB.
 * The table is stored sorted by location, so a query of one area reads far
 * less than the estimate (tested: estimate 19.8 GB, real use about 0.01 GB).
 * The estimate is the worst case; the monthly total counts real use.
 *
 * Overture is only used to fill gaps: values found in OpenStreetMap are
 * never replaced. Any Overture problem is logged and the run carries on.
 *
 * Script Properties:
 *   OVERTURE_PROJECT_ID        your Google Cloud project ID (required to turn it on)
 *   OVERTURE_ENABLED           'false' turns it off (default on once the project ID is set)
 *   OVERTURE_DISCOVERY         'false' keeps only use 2 (filling gaps)
 *   OVERTURE_MAX_GB_PER_QUERY  default 100 (checked against the worst-case estimate)
 *   OVERTURE_MONTHLY_GB        default 900 (the free limit is 1,024)
 *
 * Data: © Overture Maps Foundation and its contributors.
 */

const OVERTURE_TABLE = '`bigquery-public-data.overture_maps.place`';
const OVERTURE_CONFIDENCE = 0.5;       // Overture's own certainty that a place exists (a business type may set its own)
const OVERTURE_LOW_CONFIDENCE = 0.3;   // from here up to the above: searched last, always sent to Review Required
const OVERTURE_MATCH_METERS = 150;   // a match must be this close to the OpenStreetMap point
const OVERTURE_MIN_NAME_SCORE = 0.6; // and have a name this similar (0..1)
const OVERTURE_AREA_METERS = 25000;  // area searched when a lead has no coordinates

// Words that say what a business is, not which one it is
const OVERTURE_NAME_STOPWORDS = [
  'the', 'and', 'of', 'a', 'cafe', 'coffee', 'restaurant', 'shop', 'store', 'stores', 'bakery',
  'bakers', 'ltd', 'limited', 'pvt', 'private', 'co', 'company', 'llp', 'inc',
];

const Overture = {
  NAME: 'Overture Maps',

  enabled() {
    return Boolean(Settings.get('OVERTURE_PROJECT_ID')) && Settings.get('OVERTURE_ENABLED') !== 'false';
  },

  discoveryEnabled() {
    return Overture.enabled() && Settings.get('OVERTURE_DISCOVERY') !== 'false';
  },

  /* ------------------------- finding businesses ------------------------- */

  /**
   * All Overture businesses of the config's category in its area, as one
   * "page" in the same shape as GeoapifyProvider.searchPage. Businesses that
   * already list a real website are left out (counted as websitesSkipped).
   * The result is cached for 6 hours, so a run that is resumed later does
   * not pay for the query again.
   */
  searchArea(config, cursor, options) {
    const opts = options || {};
    const key = 'ovd_' + Util.hash(Util.str(cursor && cursor.key) + '|' + config.configId + '|' + Util.str(cursor && cursor.sub) + (cursor && cursor.low ? '|low' : '') + '|f2');
    const low = Boolean(cursor && cursor.low);
    const cached = opts.noCache ? null : Overture.cacheGet_(key);
    if (cached) return cached;

    const page = { businesses: [], rawCount: 0, done: true, websitesSkipped: 0, websitePlaces: [],
      nextCursor: { source: 'overture', key: cursor && cursor.key, sub: cursor && cursor.sub, low: Boolean(cursor && cursor.low), done: true }, debug: {} };
    const target = BusinessDiscovery.target(config, cursor);
    if (!target.overture) { page.debug.note = 'category too short to search Overture'; return page; }

    // a type whose cut-off is already this low has no less certain places left to fetch
    if (low && (target.overture.minConfidence || OVERTURE_CONFIDENCE) <= OVERTURE_LOW_CONFIDENCE) return page;

    const area = GeoapifyProvider.resolveArea(config);
    const sql = Overture.areaSql_(area, opts.limit || (cursor && cursor.limit) || config.maxResults, config.radiusMeters,
      target.overture.minConfidence, low);
    const rows = Overture.query_(sql, Overture.targetParams_(target.overture));
    page.rawCount = rows.length;
    rows.forEach(function (r) {
      const b = Overture.toBusiness_(Overture.place_(r), r, config, target);
      if (!b) return;
      const skip = target.overture.exclude;
      if (skip && new RegExp(skip, 'i').test(b.business_name)) return;
      if (low) b.low_confidence = true;
      if (b.website_url && !low) {
        page.websitesSkipped++;
        page.websitePlaces.push(b);   // all its details: it is saved in the With Websites list
        return;
      }
      page.businesses.push(b);
    });
    page.debug = {
      filter: config.radiusMeters ? config.radiusMeters + ' m around ' + area.name
        : area.bbox ? 'bounding box of ' + area.name : 'circle around ' + area.name,
      categories: target.overture.ids, idPattern: target.overture.idPattern,
      names: target.overture.names, rows: rows.length, mb: Overture.mb_(Overture.lastBytes),
    };
    if (!opts.noCache) Overture.cachePut_(key, page);
    return page;
  },

  /**
   * Query parameters for one search target. Never empty arrays (BigQuery
   * needs a type for them): '-' is a value that no category has.
   */
  targetParams_(t) {
    const list = function (name, values) {
      const v = values && values.length ? values : ['-'];
      return { name: name, parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } },
        parameterValue: { arrayValues: v.map(function (x) { return { value: String(x) }; }) } };
    };
    const text = function (name, value) {
      return { name: name, parameterType: { type: 'STRING' }, parameterValue: { value: String(value) } };
    };
    return [
      list('ids', t.ids),
      text('idre', t.idPattern || '^-$'),
      text('names', t.names || ''),
      list('scope', t.scope),
      { name: 'anyscope', parameterType: { type: 'BOOL' }, parameterValue: { value: t.anyScope ? 'true' : 'false' } },
    ];
  },

  /**
   * Numbers are written into the SQL (safe); all category and name values
   * are query parameters. radiusMeters: search a circle of that size around
   * the place's centre instead of its bounding box.
   */
  areaSql_(area, limit, radiusMeters, minConfidence, low) {
    const radius = Number(radiusMeters) > 0 ? Number(radiusMeters) : GeoapifyProvider.fallbackRadius_(area);
    const lat = Number(area.lat), lon = Number(area.lon);
    let box = Number(radiusMeters) > 0 ? null : area.bbox;
    let circle = '';
    if (!box) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('Area has no coordinates: ' + area.name);
      const dLat = radius / 111320;
      const dLon = radius / (111320 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
      box = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
      circle = '  AND ST_DWITHIN(p.geometry, ST_GEOGPOINT(' + lon.toFixed(7) + ', ' +
        lat.toFixed(7) + '), ' + Math.round(radius) + ')\n';
    }
    const n = Math.max(1, Math.min(Util.int(limit, 100), OVERTURE_ROW_LIMIT));
    const cat = "LOWER(IFNULL(p.taxonomy.primary, ''))";
    const cut = Number(minConfidence) || OVERTURE_CONFIDENCE;
    return 'SELECT ' + Overture.COLUMNS_ + ', p.taxonomy.primary AS category\n' +
      'FROM ' + OVERTURE_TABLE + ' p\n' +
      'WHERE ST_INTERSECTSBOX(p.geometry, ' + box.map(function (v) { return Number(v).toFixed(7); }).join(', ') + ')\n' +
      circle +
      '  AND (' + cat + ' IN UNNEST(@ids)\n' +
      '    OR REGEXP_CONTAINS(' + cat + ', @idre)\n' +
      "    OR (@names != '' AND REGEXP_CONTAINS(LOWER(IFNULL(p.names.primary, '')), @names)\n" +
      '        AND (@anyscope OR ' + cat + ' IN UNNEST(@scope))))\n' +
      (low ? '  AND p.confidence >= ' + OVERTURE_LOW_CONFIDENCE + ' AND p.confidence < ' + cut + '\n'
        : '  AND (p.confidence IS NULL OR p.confidence >= ' + cut + ')\n') +
      'ORDER BY p.id\n' +
      'LIMIT ' + n;
  },

  /** One Overture place → our standard business object (like GeoapifyProvider.normalize_). */
  toBusiness_(p, r, config, target) {
    if (!p.id || !GeoapifyProvider.isRealName_(p.name)) return null;
    const b = { phone: '', email: '', website_url: '', social_links: [], source: '' };
    Overture.merge_(b, p);
    const addr = Overture.objects_(r.addresses)[0] || {};
    const address = [p.name, addr.freeform, addr.locality, addr.region, addr.postcode]
      .map(Util.str).filter(function (v, i, all) { return v && all.indexOf(v) === i; }).join(', ');
    return {
      business_id: 'overture:' + p.id,
      business_name: p.name,
      category: target && target.fromList ? target.sub : config.category,
      main_category: (target && target.main) || '',
      subcategory: (target && target.sub) || '',
      phone: b.phone,
      phone_from_overture: Boolean(b.phone),
      email: b.email,
      address: address,
      city: Util.firstNonEmpty(addr.locality, config.city),
      district: config.district,
      state: Util.firstNonEmpty(config.state, addr.region),
      country: config.country,
      website_url: b.website_url,
      social_links: b.social_links,
      source: Overture.NAME,
      source_url: 'https://www.openstreetmap.org/?mlat=' + p.lat + '&mlon=' + p.lon + '#map=19/' + p.lat + '/' + p.lon,
      lat: p.lat,
      lon: p.lon,
      enriched: true,
      from_overture: true,
      enrichment_note: 'found in Overture Maps' + (Util.str(r.category) ? ' (' + r.category + ')' : '') +
        (p.brand ? ', brand: ' + p.brand : ''),
    };
  },

  /** A BigQuery list of records as JSON → plain objects. */
  objects_(json) {
    let v = Overture.json_(json);
    if (v && !Array.isArray(v) && Array.isArray(v.list)) v = v.list;
    if (!Array.isArray(v)) return [];
    return v.map(function (x) { return x && x.element && typeof x.element === 'object' ? x.element : x; })
      .filter(function (x) { return x && typeof x === 'object'; });
  },

  /** CacheService holds 100 KB per key: store in pieces. */
  cachePut_(key, value) {
    const text = JSON.stringify(value);
    const size = 90000;
    const parts = Math.ceil(text.length / size);
    if (parts > 20) return; // too big to cache: it is simply queried again if needed
    const cache = CacheService.getScriptCache();
    const all = {};
    for (let i = 0; i < parts; i++) all[key + '_' + i] = text.slice(i * size, (i + 1) * size);
    all[key] = String(parts);
    cache.putAll(all, 21600);
  },

  cacheGet_(key) {
    const cache = CacheService.getScriptCache();
    const parts = Number(cache.get(key));
    if (!parts) return null;
    const keys = [];
    for (let i = 0; i < parts; i++) keys.push(key + '_' + i);
    const got = cache.getAll(keys);
    let text = '';
    for (let i = 0; i < parts; i++) {
      if (got[keys[i]] === undefined || got[keys[i]] === null) return null;
      text += got[keys[i]];
    }
    try { return JSON.parse(text); } catch (e) { return null; }
  },

  /* ------------------------- during a run ------------------------- */

  /**
   * Fills gaps in one page of discovered businesses (before processing),
   * using a single BigQuery query. Changes the objects in place.
   * Never throws: returns { matched, filled, error }.
   */
  enrichBusinesses(businesses) {
    const result = { matched: 0, filled: 0, error: '' };
    if (!Overture.enabled()) return result;
    const wanted = (businesses || []).filter(function (b) {
      return !b.from_overture && Number.isFinite(Number(b.lat)) && Number.isFinite(Number(b.lon)) &&
        (!Util.str(b.phone) || !Util.str(b.email) || !Util.str(b.website_url));
    });
    if (!wanted.length) return result;

    try {
      const rows = Overture.query_(Overture.pointsSql_(wanted), []);
      const byKey = {};
      rows.forEach(function (r) { (byKey[r.k] = byKey[r.k] || []).push(Overture.place_(r)); });
      wanted.forEach(function (b, i) {
        const best = Overture.bestMatch_(b, byKey[String(i)] || [], true);
        if (!best) return;
        result.matched++;
        if (Overture.merge_(b, best).length) result.filled++;
      });
    } catch (err) {
      result.error = err.message;
      Logger.log('Overture skipped: ' + err.message);
    }
    return result;
  },

  /** SQL for "Overture places within 150 m of each of these points". Numbers only: no user text. */
  pointsSql_(businesses) {
    let xmin = 180, ymin = 90, xmax = -180, ymax = -90;
    const points = businesses.map(function (b, i) {
      const lat = Number(b.lat), lon = Number(b.lon);
      xmin = Math.min(xmin, lon); xmax = Math.max(xmax, lon);
      ymin = Math.min(ymin, lat); ymax = Math.max(ymax, lat);
      return 'STRUCT(' + i + ' AS k, ' + lat.toFixed(7) + ' AS lat, ' + lon.toFixed(7) + ' AS lon)';
    });
    const pad = 0.003; // about 300 m
    return 'WITH input AS (SELECT * FROM UNNEST([' + points.join(', ') + ']))\n' +
      'SELECT CAST(i.k AS STRING) AS k, ' + Overture.COLUMNS_ + '\n' +
      'FROM input i JOIN ' + OVERTURE_TABLE + ' p\n' +
      '  ON ST_DWITHIN(p.geometry, ST_GEOGPOINT(i.lon, i.lat), ' + OVERTURE_MATCH_METERS + ')\n' +
      'WHERE ST_INTERSECTSBOX(p.geometry, ' + [xmin - pad, ymin - pad, xmax + pad, ymax + pad]
        .map(function (n) { return n.toFixed(7); }).join(', ') + ')';
  },

  COLUMNS_: 'p.id, p.names.primary AS name, ST_Y(p.geometry) AS lat, ST_X(p.geometry) AS lon, ' +
    'p.confidence, TO_JSON_STRING(p.phones) AS phones, TO_JSON_STRING(p.emails) AS emails, ' +
    'TO_JSON_STRING(p.websites) AS websites, TO_JSON_STRING(p.socials) AS socials, ' +
    'TO_JSON_STRING(p.brand) AS brand, TO_JSON_STRING(p.addresses) AS addresses',

  /* ------------------------- existing rows ------------------------- */

  /**
   * Fills empty phone / email / social cells in Qualified Leads and Review
   * Required. One query per town. A Qualified Lead (status NEW) for which
   * Overture lists a real website moves to Review Required, because it may
   * not be a lead. Returns a summary.
   */
  fillSheets() {
    if (!Overture.enabled()) {
      throw new Error('Overture is off. Add the Script Property OVERTURE_PROJECT_ID (see documentation/operations.md).');
    }
    const S = CONFIG.SHEETS;
    const summary = { checked: 0, filled: 0, moved: 0, ambiguous: 0, notFound: 0, towns: 0, errors: [], examples: [] };
    const sheets = [S.LEADS, S.REVIEW].map(function (name) {
      return { name: name, rows: SheetsManager.readObjects(name).filter(function (r) {
        return !Util.str(r.phone) || !Util.str(r.email) || !Util.str(r.website_url);
      }) };
    });

    // Group rows by town, so each town costs one query
    const groups = {};
    sheets.forEach(function (s) {
      s.rows.forEach(function (row) {
        const area = { city: Util.str(row.city), district: Util.str(row.district), state: Util.str(row.state),
          country: Util.str(row.country) || CONFIG.DEFAULT_COUNTRY };
        if (!area.city && !area.district && !area.state) return;
        area.locationLabel = [area.city, area.district, area.state, area.country].filter(Boolean).join(', ');
        const key = area.locationLabel.toLowerCase();
        (groups[key] = groups[key] || { area: area, items: [] }).items.push({ sheet: s.name, row: row });
      });
    });

    const updates = [];   // { sheet, row, fields }
    const moves = [];     // { row, fields }
    Object.keys(groups).forEach(function (key) {
      const g = groups[key];
      let center;
      try {
        center = GeoapifyProvider.resolveArea(g.area); // usually saved already: 0 credits
      } catch (err) {
        summary.errors.push(g.area.locationLabel + ': ' + err.message);
        return;
      }
      const names = g.items.map(function (it) { return Overture.compact_(it.row.business_name); })
        .filter(function (n, i, all) { return n.length >= 3 && all.indexOf(n) === i; });
      if (!names.length) return;
      let places;
      try {
        places = Overture.query_(Overture.namesSql_(center), [
          { name: 'lat', parameterType: { type: 'FLOAT64' }, parameterValue: { value: String(center.lat) } },
          { name: 'lon', parameterType: { type: 'FLOAT64' }, parameterValue: { value: String(center.lon) } },
          { name: 'names', parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } },
            parameterValue: { arrayValues: names.map(function (n) { return { value: n }; }) } },
        ]).map(Overture.place_);
      } catch (err) {
        summary.errors.push(g.area.locationLabel + ': ' + err.message);
        return;
      }
      summary.towns++;

      g.items.forEach(function (it) {
        summary.checked++;
        const row = it.row;
        const b = { business_name: row.business_name, address: row.address, phone: Util.str(row.phone),
          email: Util.str(row.email), website_url: Util.str(row.website_url), country: row.country,
          social_links: Util.str(row.social_links).split(/\s+/).filter(Boolean), source: Util.str(row.source) };
        const best = Overture.bestMatch_(b, places, false);
        if (!best) { summary.notFound++; return; }
        if (best.ambiguous) { summary.ambiguous++; return; }

        const filled = Overture.merge_(b, best);
        if (!filled.length) return;
        summary.filled++;
        const fields = { last_updated: new Date(), source: b.source, social_links: b.social_links.join(' ') };
        if (filled.indexOf('phone') !== -1) {
          fields.phone = BusinessDataProcessor.normalizePhone(b.phone, b.country).formatted || b.phone;
        }
        if (filled.indexOf('email') !== -1) fields.email = BusinessDataProcessor.normalizeEmail(b.email).value || b.email;
        const note = b.enrichment_note;
        fields.verification_notes = [note, Util.str(row.verification_notes)].filter(Boolean).join('; ');
        if (summary.examples.length < 8) summary.examples.push(row.business_name + ' (' + row.city + '): ' + note);

        const hasWebsite = filled.indexOf('website') !== -1;
        if (hasWebsite) fields.website_url = b.website_url;
        if (hasWebsite && it.sheet === S.LEADS && Util.str(row.lead_status).toUpperCase() === 'NEW') {
          moves.push({ row: row, fields: fields });
        } else {
          if (it.sheet === S.LEADS) {
            const merged = Object.assign({}, row, fields);
            fields.lead_priority = LeadScoring.rescoreRow(merged).lead_priority;
          }
          updates.push({ sheet: it.sheet, row: row, fields: fields });
        }
      });
    });

    // Write: updates first (row numbers are still valid), then moves (bottom up)
    updates.forEach(function (u) {
      if (u.fields.phone) {
        const at = UserFiles.decode_(u.row._row);
        SheetsManager.getSheet(u.sheet, at.id).getRange(at.row, SheetsManager.getHeaders(u.sheet, at.id).indexOf('phone') + 1).setNumberFormat('@');
      }
      SheetsManager.updateRow(u.sheet, u.row._row, u.fields);
    });
    const now = new Date();
    SheetsManager.appendObjects(S.REVIEW, moves.map(function (m) {
      const r = Object.assign({}, m.row, m.fields);
      return Object.assign(r, {
        website_status: CONFIG.WEBSITE_STATUS.NOT_VERIFIED, review_status: 'PENDING', last_updated: now,
        verification_notes: 'Overture Maps lists a website (' + r.website_url + '): check it; ' + Util.str(m.row.verification_notes),
      });
    }));
    moves.map(function (m) { return m.row._row; }).sort(function (a, b) { return b - a; })
      .forEach(function (n) { SheetsManager.deleteRow(S.LEADS, n); });
    summary.moved = moves.length;
    return summary;
  },

  /** Places in a town whose name contains (or is contained in) one of the names. */
  namesSql_() {
    const norm = "REGEXP_REPLACE(LOWER(p.names.primary), r'[^\\p{L}\\p{N}]', '')";
    return 'SELECT ' + Overture.COLUMNS_ + '\n' +
      'FROM ' + OVERTURE_TABLE + ' p\n' +
      'WHERE ST_DWITHIN(p.geometry, ST_GEOGPOINT(@lon, @lat), ' + OVERTURE_AREA_METERS + ')\n' +
      '  AND EXISTS (SELECT 1 FROM UNNEST(@names) n WHERE STRPOS(' + norm + ', n) > 0\n' +
      '    OR (LENGTH(' + norm + ') >= 4 AND STRPOS(n, ' + norm + ') > 0))';
  },

  /* ------------------------- matching ------------------------- */

  /**
   * The Overture place that is this business, or null.
   * With coordinates: name score ≥ 0.6 and within 150 m; best score wins.
   * Without (sheet rows): name match in the town; if several places match
   * and they do not share the same contacts, the address postcode must
   * decide, otherwise { ambiguous: true }.
   */
  bestMatch_(b, places, useDistance) {
    const lat = Number(b.lat), lon = Number(b.lon);
    const scored = places.map(function (p) {
      const score = Overture.nameScore_(b.business_name, p.name);
      const meters = useDistance ? Overture.meters_(lat, lon, p.lat, p.lon) : 0;
      return { p: p, score: score, meters: meters };
    }).filter(function (s) {
      return s.score >= OVERTURE_MIN_NAME_SCORE && s.meters <= OVERTURE_MATCH_METERS &&
        !(Number(s.p.confidence) > 0 && Number(s.p.confidence) < 0.3); // likely closed or not real
    });
    if (!scored.length) return null;
    scored.sort(function (x, y) { return (y.score - y.meters / 1000) - (x.score - x.meters / 1000); });
    if (useDistance) return scored[0].p;

    let pool = scored.filter(function (s) { return s.score === scored[0].score; });
    const postcode = Overture.postcode_(b.address);
    if (pool.length > 1 && postcode) {
      const same = pool.filter(function (s) { return s.p.addressText.indexOf(postcode) !== -1; });
      if (same.length) pool = same;
    }
    const contactKey = function (s) { return s.p.phones.join('|') + '#' + s.p.emails.join('|') + '#' + s.p.websites.join('|'); };
    const distinct = pool.map(contactKey).filter(function (k, i, all) { return all.indexOf(k) === i; });
    return distinct.length === 1 ? pool[0].p : { ambiguous: true };
  },

  /** 0..1: how alike two business names are. */
  nameScore_(a, b) {
    const ca = Overture.compact_(a), cb = Overture.compact_(b);
    if (!ca || !cb) return 0;
    if (ca === cb) return 1;
    const shorter = Math.min(ca.length, cb.length);
    if (shorter >= 4 && (ca.indexOf(cb) !== -1 || cb.indexOf(ca) !== -1)) return 0.85;
    const ta = Overture.tokens_(a), tb = Overture.tokens_(b);
    if (!ta.length || !tb.length) return 0;
    const common = ta.filter(function (t) { return tb.indexOf(t) !== -1; }).length;
    return common / (ta.length + tb.length - common);
  },

  /** "Café Rio & Co." → "caferioco" */
  compact_(text) {
    return Overture.plain_(text).replace(/[^\p{L}\p{N}]/gu, '');
  },

  tokens_(text) {
    return Overture.plain_(text).split(/[^\p{L}\p{N}]+/u).filter(function (t, i, all) {
      return t && OVERTURE_NAME_STOPWORDS.indexOf(t) === -1 && all.indexOf(t) === i;
    });
  },

  plain_(text) {
    return Util.str(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ');
  },

  /** UK-style ("SE10 0EN") or Indian ("682001") postcode from an address, compacted, or ''. */
  postcode_(address) {
    const text = Util.str(address).toUpperCase();
    const uk = text.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/);
    if (uk) return uk[0].replace(/\s+/g, '');
    const pin = text.match(/\b\d{6}\b/);
    return pin ? pin[0] : '';
  },

  meters_(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  },

  /* ------------------------- merging ------------------------- */

  /**
   * Copies Overture values into empty fields only. Returns the list of
   * filled fields, and sets b.enrichment_note, b.source, b.phone_from_overture.
   */
  merge_(b, p) {
    const filled = [];
    if (!Util.str(b.phone) && p.phones.length) {
      b.phone = p.phones.join('; ');
      b.phone_from_overture = true;
      filled.push('phone');
    }
    if (!Util.str(b.email) && p.emails.length) {
      b.email = p.emails[0];
      filled.push('email');
    }
    const social = (b.social_links || []).slice();
    let website = '';
    p.websites.concat(p.socials).forEach(function (url) {
      const domain = BusinessDataProcessor.domainOf(BusinessDataProcessor.normalizeUrl(url));
      if (!domain) return;
      if (WebsiteVerification.domainIn_(domain, NON_INDEPENDENT_DOMAINS)) {
        if (social.indexOf(url) === -1) social.push(url);
      } else if (!website) {
        website = url;
      }
    });
    if (social.length > (b.social_links || []).length) filled.push('social links');
    b.social_links = social;
    if (!Util.str(b.website_url) && website) {
      b.website_url = website;
      filled.push('website');
    }
    if (filled.length) {
      b.enrichment_note = 'from Overture Maps: ' + filled.join(', ') + (p.brand ? ' (brand: ' + p.brand + ')' : '');
      if (Util.str(b.source).indexOf(Overture.NAME) === -1) {
        b.source = [Util.str(b.source), Overture.NAME].filter(Boolean).join(' + ');
      }
    }
    return filled;
  },

  /** One BigQuery row → { id, name, lat, lon, confidence, phones[], emails[], websites[], socials[], brand, addressText }. */
  place_(r) {
    const brand = Overture.json_(r.brand);
    return {
      id: Util.str(r.id), name: Util.str(r.name), lat: Number(r.lat), lon: Number(r.lon),
      confidence: r.confidence === null || r.confidence === undefined ? '' : Number(r.confidence),
      phones: Overture.list_(r.phones), emails: Overture.list_(r.emails),
      websites: Overture.list_(r.websites), socials: Overture.list_(r.socials),
      brand: Util.str(brand && brand.names && brand.names.primary),
      addressText: Util.str(r.addresses).toUpperCase().replace(/\s+/g, ''),
    };
  },

  /** A BigQuery list as JSON (["a"] or {"list":[{"element":"a"}]}) → ['a']. */
  list_(json) {
    let v = Overture.json_(json);
    if (v && !Array.isArray(v) && Array.isArray(v.list)) v = v.list;
    if (!Array.isArray(v)) return [];
    return v.map(function (x) {
      return x && typeof x === 'object' ? Util.firstNonEmpty(x.element, x.value) : Util.str(x);
    }).filter(function (s, i, all) { return s && all.indexOf(s) === i; });
  },

  json_(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return null; }
  },

  /* ------------------------- BigQuery ------------------------- */

  /**
   * Runs one query, after a free dry run that checks the size against the
   * per-query and monthly limits. Returns rows as objects.
   */
  query_(sql, params) {
    const projectId = Settings.require('OVERTURE_PROJECT_ID');
    const maxBytes = Settings.getNumber('OVERTURE_MAX_GB_PER_QUERY', 100) * 1073741824;
    const request = {
      query: sql, useLegacySql: false, timeoutMs: 60000,
      maximumBytesBilled: String(Math.floor(maxBytes)),
    };
    if (params && params.length) { request.parameterMode = 'NAMED'; request.queryParameters = params; }

    const dry = BigQuery.Jobs.query(Object.assign({}, request, { dryRun: true }), projectId);
    const estimate = Number(dry.totalBytesProcessed || 0);
    if (estimate > maxBytes) {
      const error = new Error('Overture query would read ' + Overture.gb_(estimate) + ' GB, over the ' +
        Overture.gb_(maxBytes) + ' GB limit (OVERTURE_MAX_GB_PER_QUERY)');
      error.skipStep = true; // retrying cannot help: skip this Overture step
      throw error;
    }
    Overture.Usage.assertAvailable();

    let res = BigQuery.Jobs.query(request, projectId);
    const ref = res.jobReference || {};
    const started = Date.now();
    while (!res.jobComplete) {
      if (Date.now() - started > 120000) throw new Error('Overture query took over 2 minutes');
      Utilities.sleep(1000);
      res = BigQuery.Jobs.getQueryResults(projectId, ref.jobId, { location: ref.location, timeoutMs: 30000 });
    }
    Overture.lastBytes = Number(res.totalBytesProcessed || estimate);
    Overture.lastEstimate = estimate;
    Overture.Usage.add(Overture.lastBytes);

    const fields = ((res.schema && res.schema.fields) || []).map(function (f) { return f.name; });
    let rows = res.rows || [];
    let token = res.pageToken;
    while (token) {
      const more = BigQuery.Jobs.getQueryResults(projectId, ref.jobId, { location: ref.location, pageToken: token });
      rows = rows.concat(more.rows || []);
      token = more.pageToken;
    }
    return rows.map(function (row) {
      const obj = {};
      fields.forEach(function (name, i) { obj[name] = row.f[i] ? row.f[i].v : null; });
      return obj;
    });
  },

  /** Dry run only: how many GB a points query over these coordinates would read (free). */
  estimateGb(lat, lon) {
    const projectId = Settings.require('OVERTURE_PROJECT_ID');
    const dry = BigQuery.Jobs.query({
      query: Overture.pointsSql_([{ lat: lat, lon: lon }]), useLegacySql: false, dryRun: true,
    }, projectId);
    return Overture.gb_(Number(dry.totalBytesProcessed || 0));
  },

  mb_(bytes) {
    return Math.round(Number(bytes || 0) / 1048576 * 10) / 10;
  },

  gb_(bytes) {
    return Math.round(bytes / 1073741824 * 100) / 100;
  },

  /** Monthly BigQuery usage, to stay inside the free 1 TiB. */
  Usage: {
    KEY: 'OVERTURE_BYTES',
    month_() { return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM'); },
    read_() {
      const raw = PropertiesService.getScriptProperties().getProperty(Overture.Usage.KEY);
      const data = raw ? JSON.parse(raw) : null;
      return data && data.month === Overture.Usage.month_() ? data : { month: Overture.Usage.month_(), bytes: 0 };
    },
    usedGb() { return Overture.gb_(Overture.Usage.read_().bytes); },
    add(bytes) {
      WriteLock.run(function () {
        const data = Overture.Usage.read_();
        data.bytes += bytes;
        PropertiesService.getScriptProperties().setProperty(Overture.Usage.KEY, JSON.stringify(data));
      });
    },
    /** Real use so far this month must be under the limit. */
    assertAvailable() {
      const limit = Settings.getNumber('OVERTURE_MONTHLY_GB', 900) * 1073741824;
      if (Overture.Usage.read_().bytes >= limit) {
        const error = new Error('Monthly Overture limit reached (' + Overture.Usage.usedGb() +
          ' GB used of ' + Overture.gb_(limit) + ' GB, OVERTURE_MONTHLY_GB). Resumes next month.');
        error.skipStep = true;
        throw error;
      }
    },
  },
};
