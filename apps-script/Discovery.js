/**
 * Discovery.js
 * ---------------------------------------------------------------
 * Finds businesses for one Search Config row.
 *
 *   BusinessDiscovery  : what the rest of the system calls (provider-neutral)
 *   GeoapifyProvider   : gets OpenStreetMap data through the Geoapify API
 *   CreditTracker      : counts Geoapify credits used today and stops before the limit
 *
 * To change data provider later, write another provider with the same three
 * functions (resolveArea, searchPage, enrich) and return it from
 * BusinessDiscovery.provider_().
 *
 * Data © OpenStreetMap contributors (ODbL). Powered by Geoapify.
 */

/* ------------------------------------------------------------------ */
/* Category mapping: your words → Geoapify category keys               */
/* ------------------------------------------------------------------ */
// The first rule that matches the business_category text is used.
// You can also type Geoapify keys directly in business_category,
// e.g. "commercial.clothing, commercial.elektronics".
const CATEGORY_RULES = [
  {
    match: /textile|fabric|saree|sari|garment|apparel|boutique|cloth/i,
    categories: ['commercial.clothing', 'commercial.hobby.sewing_and_knitting'],
    overture: 'cloth|fashion|apparel|fabric|textile|sari|saree|boutique|tailor|garment|sewing'
  },
  {
    match: /bakery|bakeries|bakers|cake/i,
    categories: ['commercial.food_and_drink.bakery'],
    overture: 'bakery|bakeries|cake|patisserie'
  },
  {
    match: /grocery|groceries|supermarket|provision|kirana|convenience/i,
    categories: ['commercial.supermarket', 'commercial.convenience', 'commercial.food_and_drink.fruit_and_vegetable'],
    overture: 'grocery|supermarket|convenience|fruit|vegetable'
  },
  {
    match: /restaurant|eatery|dhaba|hotel|mess/i,
    categories: ['catering.restaurant'],
    overture: 'restaurant|diner|eatery|dhaba|food_court|fast_food'
  },
  {
    match: /cafe|café|coffee|tea shop/i,
    categories: ['catering.cafe'],
    overture: 'cafe|coffee|tea_room|tea_house|teahouse'
  },
  {
    match: /salon|beauty|parlour|parlor|hair|barber|spa/i,
    categories: ['service.beauty'],
    overture: 'salon|beauty|barber|hair|nail|(^|_)spa($|_)'
  },
  {
    match: /furniture|interior/i,
    categories: ['commercial.furniture_and_interior'],
    overture: 'furniture|interior|home_decor'
  },
  {
    match: /electronic|mobile|computer|appliance/i,
    categories: ['commercial.elektronics'],
    overture: 'electronic|mobile_phone|computer|appliance'
  }, // "elektronics" is Geoapify's spelling
];
const FALLBACK_CATEGORIES = ['commercial']; // all shops; keywords then filter by name

const BusinessDiscovery = {
  provider_() {
    return GeoapifyProvider;
  },

  /** Returns { categories: [...], broad: true if the fallback was used }. */
  resolveCategories(categoryText) {
    const text = Util.str(categoryText);
    if (/^[a-z_]+(\.[a-z_]+)*(\s*,\s*[a-z_]+(\.[a-z_]+)*)*$/.test(text) && text.indexOf('.') !== -1) {
      return { categories: text.split(',').map(function (s) { return s.trim(); }), broad: false };
    }
    for (let i = 0; i < CATEGORY_RULES.length; i++) {
      if (CATEGORY_RULES[i].match.test(text)) {
        return { categories: CATEGORY_RULES[i].categories.slice(), broad: false };
      }
    }
    return { categories: FALLBACK_CATEGORIES.slice(), broad: true };
  },

  /**
   * One page of businesses.
   * cursor: null for the first page, then the nextCursor from the previous call.
   * Returns { businesses, nextCursor, done, rawCount, debug }
   */
  discoverPage(config, cursor, pageSize) {
    if (cursor && cursor.source === 'overture') return Overture.searchArea(config, cursor);
    return BusinessDiscovery.provider_().searchPage(config, cursor, pageSize);
  },

  /**
   * What to search for this step:
   *   { main, sub, label, osm: { keys, exact, names, broad }, overture: { ids, idPattern, names, scope, anyScope } }
   * cursor.sub (a subcategory id from Categories.js) uses the category list;
   * without it the free-text business_category is used, as before.
   */
  target(config, cursor) {
    const subId = cursor && cursor.sub;
    if (subId) {
      const f = Categories.find(subId);
      if (!f) throw new Error('Unknown subcategory "' + subId + '"');
      const ov = f.sub.overture;
      return {
        main: f.main.name, sub: f.sub.name, label: f.sub.name, fromList: true,
        osm: { keys: f.sub.osm.keys, exact: f.sub.osm.exact || [], names: f.sub.osm.names || '', broad: false },
        overture: { ids: ov.ids, idPattern: ov.idPattern || '', names: ov.names || '',
          scope: ov.scope || [], anyScope: !(ov.scope && ov.scope.length),
          exclude: ov.exclude || '', minConfidence: ov.minConfidence || 0 },
      };
    }
    // Free-text category (rows made before the category list existed)
    const guess = Categories.classifyText(config.category);
    const resolved = BusinessDiscovery.resolveCategories(config.category);
    const match = BusinessDiscovery.overturePattern(config);
    return {
      main: guess.main, sub: guess.sub, label: config.category,
      osm: { keys: resolved.categories, exact: [], names: '', broad: resolved.broad },
      overture: match
        ? { ids: [], idPattern: match.pattern, names: match.names ? match.pattern : '', scope: [], anyScope: true }
        : null,
    };
  },

  /**
   * Regular expression (RE2, lower case) for Overture's category names, e.g.
   * "coffee_shop". { pattern, names: true } when it should also match
   * business names (own categories that are not one of the suggestions).
   */
  overturePattern(config) {
    const text = Util.str(config.category);
    for (let i = 0; i < CATEGORY_RULES.length; i++) {
      if (CATEGORY_RULES[i].match.test(text) && CATEGORY_RULES[i].overture) {
        return { pattern: CATEGORY_RULES[i].overture, names: false };
      }
    }
    const words = (text + ',' + config.keywords.join(','))
      .toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(function (w, i, all) { return w.length >= 3 && all.indexOf(w) === i; })
      .map(function (w) { return w.replace(/s$/, ''); }); // "tailors" → "tailor"
    if (!words.length) return null;
    return { pattern: words.join('|'), names: true }; // letters and digits only: safe in a regex
  },

  /** Adds phone, email and website from the provider's detail lookup. */
  enrich(business) {
    return BusinessDiscovery.provider_().enrich(business);
  },
};

/* ------------------------------------------------------------------ */
/* Geoapify provider                                                   */
/* ------------------------------------------------------------------ */
const GeoapifyProvider = {
  NAME: 'OpenStreetMap via Geoapify',
  BASE: 'https://api.geoapify.com',
  MIN_INTERVAL_MS: 250, // free plan allows 5 requests/second; we use at most 4

  call_(path, params, label, creditsNeeded) {
    CreditTracker.assertAvailable(creditsNeeded || 1);
    const query = Object.assign({}, params, { apiKey: Settings.require(CONFIG.PROPS.GEOAPIFY_API_KEY) });
    return Http.fetchJson(Http.buildUrl(GeoapifyProvider.BASE + path, query), {
      label: label,
      minIntervalMs: GeoapifyProvider.MIN_INTERVAL_MS,
    });
  },

  /**
   * Finds the area to search (city / district / state). Saved in Script
   * Properties so each location is looked up only once (costs 1 credit).
   */
  resolveArea(config) {
    const label = config.locationLabel;
    const propKey = 'AREA_' + Util.hash(label.toLowerCase());
    const props = PropertiesService.getScriptProperties();
    const saved = props.getProperty(propKey);
    if (saved) return JSON.parse(saved);

    const params = { text: label, format: 'json', limit: 1, lang: 'en' };
    // "city" only when the city stands alone: with a district too it is a neighbourhood or town
    // inside it, and forcing the type "city" would match the big city or district instead.
    if (config.city && !config.district) params.type = 'city';
    else if (!config.city && !config.district && config.state) params.type = 'state';

    const json = GeoapifyProvider.call_('/v1/geocode/search', params, 'Geoapify location lookup', 1);
    CreditTracker.add(1);

    const result = json && json.results && json.results[0];
    if (!result || !result.place_id) {
      throw new Error('Location not found: "' + label + '". Check the spelling in Search Config.');
    }
    const area = {
      placeId: result.place_id,
      lat: result.lat,
      lon: result.lon,
      name: result.formatted || label,
      resultType: result.result_type || '',
      bbox: GeoapifyProvider.bbox_(result.bbox),
    };
    props.setProperty(propKey, JSON.stringify(area));
    return area;
  },

  /**
   * Searches one page. First tries the area's boundary; if that finds
   * nothing (some places have no boundary in OpenStreetMap), it falls
   * back to a circle around the area's centre.
   */
  searchPage(config, cursor, pageSize) {
    const area = GeoapifyProvider.resolveArea(config);
    const target = BusinessDiscovery.target(config, cursor);
    const sub = cursor && cursor.sub;
    // A radius set on the search: a circle around the place. Otherwise the place's boundary.
    const state = cursor && cursor.mode ? cursor : { offset: 0, mode: config.radiusMeters ? 'circle' : 'place' };
    const limit = Math.max(1, Math.min(pageSize || 100, 500));
    const radius = config.radiusMeters || GeoapifyProvider.fallbackRadius_(area);

    const filter = state.mode === 'circle'
      ? 'circle:' + area.lon + ',' + area.lat + ',' + radius
      : 'place:' + area.placeId;

    const json = GeoapifyProvider.call_('/v2/places', {
      categories: target.osm.keys.join(','),
      filter: filter,
      limit: limit,
      offset: state.offset || 0,
      lang: 'en',
    }, 'Geoapify places search', Math.ceil(limit / 20));

    const features = (json && json.features) || [];
    CreditTracker.add(Math.max(1, Math.ceil(features.length / 20)));

    if (features.length === 0 && !state.offset && state.mode === 'place') {
      return GeoapifyProvider.searchPage(config, { source: 'osm', sub: sub, offset: 0, mode: 'circle' }, pageSize);
    }

    let businesses = features
      .map(function (f) { return GeoapifyProvider.normalize_(f, config, target); })
      .filter(Boolean);
    const found = businesses.length;

    // Subcategories without an exact OpenStreetMap category: keep matching names only
    if (target.osm.names) {
      const re = new RegExp(target.osm.names, 'i');
      const exact = target.osm.exact;
      businesses = businesses.filter(function (b) {
        const exactHit = (b.osm_categories || []).some(function (c) { return exact.indexOf(c) !== -1; });
        return exactHit || re.test(b.business_name);
      });
    }

    // With the broad fallback category, keep only names that contain a keyword
    if (target.osm.broad && config.keywords.length) {
      const words = config.keywords.map(function (k) { return k.toLowerCase(); });
      businesses = businesses.filter(function (b) {
        const name = b.business_name.toLowerCase();
        return words.some(function (w) { return name.indexOf(w) !== -1; });
      });
    }

    const firstProps = features[0] ? features[0].properties || {} : {};
    return {
      businesses: businesses,
      rawCount: features.length,
      done: features.length < limit,
      nextCursor: { source: 'osm', sub: sub, offset: (state.offset || 0) + features.length, mode: state.mode },
      debug: {
        filter: state.mode === 'circle' ? filter : 'place boundary of ' + area.name,
        categories: target.osm.keys,
        nameFilter: target.osm.names || '',
        keptAfterNameFilter: businesses.length + ' of ' + found,
        propertyKeys: Object.keys(firstProps),
        rawKeys: Object.keys((firstProps.datasource && firstProps.datasource.raw) || {}),
      },
    };
  },

  /**
   * Looks up phone, email and website for one business (1 credit).
   * Skipped when the search result already carried the full OpenStreetMap
   * tags: tested on Kochi, the detail lookup added nothing in that case.
   */
  enrich(business) {
    if (business.enriched || !business.provider_place_id) return business;
    const json = GeoapifyProvider.call_('/v2/place-details', {
      id: business.provider_place_id,
      lang: 'en',
    }, 'Geoapify place details', 1);
    CreditTracker.add(1);

    const features = (json && json.features) || [];
    const feature = features.find(function (f) {
      return f.properties && f.properties.feature_type === 'details';
    }) || features[0];
    business.enriched = true;
    if (!feature) return business;

    const p = feature.properties || {};
    const contact = p.contact || {};
    const raw = (p.datasource && p.datasource.raw) || {};
    business.phone = GeoapifyProvider.phones_(p, raw, business.phone);
    business.email = Util.firstNonEmpty(business.email, contact.email, p.email, raw.email, raw['contact:email']);
    business.website_url = Util.firstNonEmpty(business.website_url, p.website, raw.website,
      raw['contact:website'], raw.url);
    business.social_links = GeoapifyProvider.socialLinks_(p, raw, business.social_links);
    business.debugDetailKeys = Object.keys(p);
    return business;
  },

  /** Converts one Geoapify feature into our standard business object. */
  normalize_(feature, config, target) {
    const p = (feature && feature.properties) || {};
    const raw = (p.datasource && p.datasource.raw) || {};
    // Use the first candidate that looks like a real name (at least 2 letters).
    // Some OSM entries have names like "." while the real name sits elsewhere.
    const name = [p.name, raw.name, raw['name:en'], raw.official_name, raw.brand, raw.alt_name]
      .map(Util.str)
      .find(GeoapifyProvider.isRealName_) || '';
    if (!name) return null; // nameless shops cannot be leads

    const osmType = { n: 'node', w: 'way', r: 'relation' }[raw.osm_type] || raw.osm_type;
    const osmId = raw.osm_id;
    const businessId = osmType && osmId ? 'osm:' + osmType + '/' + osmId : 'geoapify:' + p.place_id;
    const sourceUrl = osmType && osmId
      ? 'https://www.openstreetmap.org/' + osmType + '/' + osmId
      : 'https://www.openstreetmap.org/?mlat=' + p.lat + '&mlon=' + p.lon + '#map=19/' + p.lat + '/' + p.lon;
    const contact = p.contact || {};

    const t = target || {};
    return {
      business_id: businessId,
      business_name: name,
      category: t.fromList ? t.sub : config.category,
      main_category: t.main || '',
      subcategory: t.sub || '',
      osm_categories: Array.isArray(p.categories) ? p.categories : [],
      phone: GeoapifyProvider.phones_(p, raw, ''),
      email: Util.firstNonEmpty(contact.email, raw.email, raw['contact:email']),
      address: Util.firstNonEmpty(p.formatted,
        [p.address_line1, p.address_line2].filter(Boolean).join(', ')),
      city: Util.firstNonEmpty(p.city, config.city),
      district: Util.firstNonEmpty(p.county, p.state_district, config.district),
      state: Util.firstNonEmpty(p.state, config.state),
      country: Util.firstNonEmpty(p.country, config.country),
      website_url: Util.firstNonEmpty(p.website, raw.website, raw['contact:website'], raw.url),
      social_links: GeoapifyProvider.socialLinks_(p, raw, []),
      source: GeoapifyProvider.NAME,
      source_url: sourceUrl,
      provider_place_id: p.place_id,
      lat: p.lat,
      lon: p.lon,
      // OSM id present means Geoapify sent the full tag set: no detail lookup needed
      enriched: Boolean(osmId),
    };
  },

  /** Circle used when a place has no boundary: small for a neighbourhood or town, the setting for a city. */
  fallbackRadius_(area) {
    const type = String((area && area.resultType) || '').toLowerCase();
    if (/^(suburb|neighbourhood|neighborhood|quarter|village|hamlet|locality|district)$/.test(type)) return 3000;
    return Settings.getNumber(CONFIG.PROPS.SEARCH_RADIUS_METERS, 10000);
  },

  /** Geoapify's { lon1, lat1, lon2, lat2 } → [xmin, ymin, xmax, ymax], or null. */
  bbox_(b) {
    if (!b) return null;
    const n = [b.lon1, b.lat1, b.lon2, b.lat2].map(Number);
    if (!n.every(Number.isFinite)) return null;
    return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])];
  },

  isRealName_(text) {
    const letters = String(text || '').match(/\p{L}/gu);
    return Boolean(letters && letters.length >= 2);
  },

  /**
   * Every phone number OSM has for the place, from all phone-type tags
   * (phone, mobile, contact:phone, contact:mobile, whatsapp, phone:2, ...),
   * joined with "; ". Fax numbers are left out. Cleaned later by
   * BusinessDataProcessor.normalizePhone.
   */
  phones_(p, raw, existing) {
    const contact = (p && p.contact) || {};
    const values = [existing, contact.phone, contact.mobile, p && p.phone];
    Object.keys(raw || {}).sort().forEach(function (key) {
      if (/fax/i.test(key)) return;
      if (/^(contact:)?(phone|mobile|whatsapp|telephone)([:_].*|\d+)?$/i.test(key)) values.push(raw[key]);
    });
    return values.map(Util.str).filter(function (v, i, all) { return v && all.indexOf(v) === i; }).join('; ');
  },

  socialLinks_(p, raw, existing) {
    const links = (existing || []).slice();
    const contact = p.contact || {};
    [contact.facebook, contact.instagram, raw.facebook, raw.instagram,
    raw['contact:facebook'], raw['contact:instagram'], raw['contact:whatsapp']]
      .forEach(function (v) {
        const s = Util.str(v);
        if (s && links.indexOf(s) === -1) links.push(s);
      });
    return links;
  },
};

/* ------------------------------------------------------------------ */
/* CreditTracker: protects the free daily Geoapify allowance           */
/* ------------------------------------------------------------------ */
const CreditTracker = {
  KEY: 'GEOAPIFY_CREDITS',

  today_() {
    return Utilities.formatDate(new Date(), 'UTC', 'yyyy-MM-dd'); // Geoapify counts per UTC day
  },

  read_() {
    const raw = PropertiesService.getScriptProperties().getProperty(CreditTracker.KEY);
    const data = raw ? JSON.parse(raw) : null;
    return data && data.date === CreditTracker.today_() ? data : { date: CreditTracker.today_(), used: 0 };
  },

  used() {
    return CreditTracker.read_().used;
  },

  remaining() {
    return Settings.getNumber(CONFIG.PROPS.DAILY_CREDIT_BUDGET, 2500) - CreditTracker.used();
  },

  add(credits) {
    WriteLock.run(function () {   // runs of several users count into one total
      const data = CreditTracker.read_();
      data.used += credits;
      PropertiesService.getScriptProperties().setProperty(CreditTracker.KEY, JSON.stringify(data));
    });
  },

  assertAvailable(credits) {
    if (CreditTracker.remaining() < credits) {
      const error = new Error('Daily Geoapify credit budget reached (' + CreditTracker.used() +
        ' used). Work continues automatically after midnight UTC (5:30 AM IST).');
      error.budgetExhausted = true;
      throw error;
    }
  },
};

/* ------------------------------------------------------------------ */
/* CategoryTester: live check of one main category, writes nothing     */
/* ------------------------------------------------------------------ */
// For each subcategory: one small Overture query (about 0.01 GB of the free
// BigQuery allowance) and one Geoapify page of 20 (1 credit). Nothing is
// written to the sheets. Real results only: an empty result is reported
// as 0, never filled in.
const CategoryTester = {
  run(config, mainId, deadlineMs) {
    const main = CATEGORY_CATALOG.find(function (m) { return m.id === mainId; });
    if (!main) throw new Error('Unknown main category "' + mainId + '"');
    const results = [];
    const subs = main.subs;
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      if (deadlineMs && Date.now() > deadlineMs) {
        results.push({ sub: sub.id, name: sub.name, skipped: 'not tested: time limit reached, test this category again' });
        continue;
      }
      results.push({
        sub: sub.id, name: sub.name,
        overture: CategoryTester.overture_(config, sub),
        osm: CategoryTester.osm_(config, sub),
      });
    }
    return {
      main: main.id, name: main.name, location: config.locationLabel,
      radius_meters: config.radiusMeters || 0, results: results,
    };
  },

  overture_(config, sub) {
    if (!Overture.enabled()) return { ok: false, error: 'Overture is off (set OVERTURE_PROJECT_ID)' };
    try {
      const page = Overture.searchArea(config, { source: 'overture', key: 'test', sub: sub.id }, { noCache: true, limit: 20 });
      console.log('TEST ' + sub.name + ' / Overture: ' + page.rawCount + ' rows, ' + page.websitesSkipped +
        ' with website, ' + Overture.mb_(Overture.lastBytes) + ' MB');
      return {
        ok: true, rows: page.rawCount, with_website: page.websitesSkipped, candidates: page.businesses.length,
        with_phone: page.businesses.filter(function (b) { return Util.str(b.phone); }).length,
        mb: Overture.mb_(Overture.lastBytes),
        samples: page.businesses.slice(0, 5).map(function (b) {
          return { name: b.business_name, phone: b.phone || '', note: b.enrichment_note || '' };
        }),
      };
    } catch (err) {
      console.error('TEST ' + sub.name + ' / Overture failed: ' + err.message);
      return { ok: false, error: Http.redact(err.message) };
    }
  },

  osm_(config, sub) {
    try {
      const page = GeoapifyProvider.searchPage(config, { source: 'osm', sub: sub.id }, 20);
      console.log('TEST ' + sub.name + ' / OSM: ' + page.rawCount + ' rows, kept ' + page.businesses.length);
      return {
        ok: true, rows: page.rawCount, candidates: page.businesses.length,
        with_website: page.businesses.filter(function (b) { return Util.str(b.website_url); }).length,
        with_phone: page.businesses.filter(function (b) { return Util.str(b.phone); }).length,
        name_filter: sub.osm.names || '',
        samples: page.businesses.slice(0, 5).map(function (b) {
          return { name: b.business_name, phone: b.phone || '', note: (b.osm_categories || []).slice(0, 2).join(', ') };
        }),
      };
    } catch (err) {
      console.error('TEST ' + sub.name + ' / OSM failed: ' + err.message);
      return { ok: false, error: Http.redact(err.message) };
    }
  },
};
