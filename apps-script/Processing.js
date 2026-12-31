/**
 * Processing.js
 * ---------------------------------------------------------------
 *   BusinessDataProcessor : cleans and validates one business record
 *                           (phone, email, website, name, address) and
 *                           builds its "Find contact" link
 *   DuplicateChecker      : stops the same business entering the sheets twice
 */

const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'rediffmail.com', 'ymail.com', 'icloud.com', 'me.com',
  'aol.com', 'protonmail.com', 'proton.me', 'zoho.com', 'zohomail.in', 'mail.com', 'gmx.com',
];

const BusinessDataProcessor = {
  /** Returns a cleaned copy of the business. Never throws for bad data. */
  process(business) {
    const b = Object.assign({}, business);
    b.business_name = Util.str(b.business_name).replace(/\s+/g, ' ');
    b.address = Util.str(b.address).replace(/\s+/g, ' ');

    const phone = BusinessDataProcessor.normalizePhone(b.phone, b.country);
    b.phone = phone.formatted;
    b.phone_valid = phone.valid;

    const email = BusinessDataProcessor.normalizeEmail(b.email);
    b.email = email.value;
    b.email_valid = email.valid;

    b.website_url = BusinessDataProcessor.normalizeUrl(b.website_url);
    b.social_links = (b.social_links || [])
      .map(BusinessDataProcessor.normalizeUrl)
      .filter(function (url, i, all) { return url && all.indexOf(url) === i; });

    b.find_contact_url = BusinessDataProcessor.findContactUrl(b);
    return b;
  },

  /**
   * Cleans phone numbers and keeps ALL of them. OSM often holds several
   * ("0484 2345678; 98470 12345"). Every number is kept, with any country
   * or area code, mobiles first, duplicates removed, joined with ", ":
   *   Indian mobile    → "9847012345"       (10 digits, no 0 or +91)
   *   Indian landline  → "04842345678"      (0 + area code + number)
   *   Toll-free        → "18004251234"
   *   Other countries  → "+971501234567"    (needs + or 00 in the source)
   *   No area code     → "2345678"          (kept as written, local only)
   * Returns { formatted, valid, numbers: [{ formatted, type, digits }] }.
   */
  normalizePhone(value, country) {
    const text = Util.str(value);
    if (!text) return { formatted: '', valid: false, numbers: [] };
    const parts = text.split(/[;,\/|\n]|\s+or\s+/i).map(function (s) { return s.trim(); }).filter(Boolean);
    const india = !country || /india/i.test(country);
    const numbers = [];
    const unknown = [];
    const seen = {};
    parts.forEach(function (part) {
      const r = india ? BusinessDataProcessor.indianPhone_(part) : BusinessDataProcessor.intlPhone_(part);
      if (!r.valid) {
        // Keep anything that still looks like a number, so nothing is lost
        if (part.replace(/\D/g, '').length >= 6) unknown.push(part);
        return;
      }
      const key = r.digits.slice(-10);
      if (seen[key]) return;
      seen[key] = true;
      numbers.push(r);
    });
    const order = { mobile: 0, landline: 1, international: 2, other: 2, tollfree: 3, local: 4 };
    numbers.sort(function (a, b) { return order[a.type] - order[b.type]; });
    const all = numbers.map(function (n) { return n.formatted; }).concat(unknown);
    return {
      formatted: all.length ? all.join(', ') : text,
      valid: numbers.length > 0,
      numbers: numbers,
    };
  },

  indianPhone_(text) {
    const raw = text.trim();
    let digits = raw.replace(/\D/g, '');
    const hasCode = /^(\+|00)/.test(raw);
    const ok = function (formatted, type) { return { formatted: formatted, valid: true, type: type, digits: digits }; };

    // Toll-free / shared-cost: 1800 / 1860 numbers
    if (/^1(800|860)\d{6,7}$/.test(digits)) {
      return ok(digits, 'tollfree');
    }
    // India country code in any form: +91, 0091, 91
    if (digits.length === 14 && digits.indexOf('0091') === 0) digits = digits.slice(4);
    else if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    else if (digits.length === 13 && digits.indexOf('910') === 0) digits = digits.slice(3); // +91 0484...
    else if (hasCode) {
      // Another country's code (+971, 0044, ...)
      const intl = digits.replace(/^00/, '');
      if (intl.length >= 8 && intl.length <= 15) { digits = intl; return ok('+' + intl, 'international'); }
      return { formatted: text, valid: false };
    } else if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);

    if (digits.length === 10 && /^[6-9]/.test(digits)) return ok(digits, 'mobile');
    if (digits.length === 10 && /^[1-5]/.test(digits)) return ok('0' + digits, 'landline');
    // Local landline written without its area code (6–8 digits): callable within the city
    if (digits.length >= 6 && digits.length <= 8 && /^[1-9]/.test(digits)) return ok(digits, 'local');
    return { formatted: text, valid: false };
  },

  intlPhone_(text) {
    const digits = text.replace(/\D/g, '').replace(/^00/, '');
    if (digits.length >= 8 && digits.length <= 15) {
      return { formatted: (/^(\+|00)/.test(text.trim()) ? '+' : '') + digits, valid: true, type: 'other', digits: digits };
    }
    return { formatted: text, valid: false };
  },

  normalizeEmail(value) {
    const match = Util.str(value).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return match ? { value: match[0].toLowerCase(), valid: true } : { value: '', valid: false };
  },

  /** Adds https:// when missing; returns '' if it does not look like a web address. */
  normalizeUrl(value) {
    let s = Util.str(value);
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
    if (/\s/.test(s)) return '';
    const domain = BusinessDataProcessor.domainOf(s);
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain) ? s : '';
  },

  /** "shop.example.co.in" from any URL, without "www.". '' if not a URL. */
  domainOf(url) {
    const match = Util.str(url).match(/^https?:\/\/([^\/?#:]+)/i);
    return match ? match[1].toLowerCase().replace(/^www\./, '') : '';
  },

  isFreeEmailDomain(domain) {
    return FREE_EMAIL_DOMAINS.indexOf(String(domain).toLowerCase()) !== -1;
  },

  /** Official Google Maps search link: free, no API key. You click it and read the contact yourself. */
  findContactUrl(b) {
    const name = Util.str(b.business_name);
    const address = Util.str(b.address);
    const query = address.toLowerCase().indexOf(name.toLowerCase()) === 0 ? address : [name, address].filter(Boolean).join(', ');
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
  },

  /** Lowercase letters and digits only, single spaces. Works for any script. */
  normText(text) {
    return Util.str(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  },
};

/* ------------------------------------------------------------------ */
/* DuplicateChecker                                                    */
/* ------------------------------------------------------------------ */
// A business is a duplicate if, in Qualified Leads or Review Required, there is:
//   - the same business_id, or
//   - the same valid phone number, or
//   - the same name at the same street address
// Branches of one chain have different addresses, so they are kept.
const DuplicateChecker = {
  index_: null,

  /** A saved id without the suffix that keeps each user's copy of a business apart. */
  baseId_(id) { return Util.str(id).split('~')[0]; },

  /**
   * Loads existing businesses from both sheets (once per run). With an owner (an email, or '' for searches that
   * belong to nobody) only that owner's rows count: colleagues may each get the same business, nobody gets it twice.
   */
  load(extraIds, owner) {
    const mine = function (row) { return owner === undefined || Util.str(row.owner_email).toLowerCase() === owner; };
    const index = { ids: {}, phones: {}, nameAddress: {}, points: [] };
    [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW].forEach(function (sheetName) {
      SheetsManager.readObjects(sheetName).filter(mine).forEach(function (row) {
        DuplicateChecker.addKeys_(index, row);
      });
    });
    // extra: business_id strings, or Processed Index rows (with lat / lon)
    (extraIds || []).forEach(function (x) {
      if (x && typeof x === 'object') {
        if (!mine(x)) return;
        if (x.business_id) index.ids[DuplicateChecker.baseId_(x.business_id)] = true;
        DuplicateChecker.addPoint_(index, x);
      } else if (x) {
        index.ids[DuplicateChecker.baseId_(x)] = true;
      }
    });
    DuplicateChecker.index_ = index;
    return index;
  },

  /** { duplicate: true/false, reason } */
  check(business) {
    const index = DuplicateChecker.index_ || DuplicateChecker.load();
    const keys = DuplicateChecker.keys_(business);
    if (keys.id && index.ids[keys.id]) return { duplicate: true, reason: 'same business_id' };
    if (keys.phone && index.phones[keys.phone]) return { duplicate: true, reason: 'same phone number' };
    if (keys.nameAddress && index.nameAddress[keys.nameAddress]) return { duplicate: true, reason: 'same name and address' };
    if (DuplicateChecker.nearby_(index, business)) return { duplicate: true, reason: 'same name within 100 m' };
    return { duplicate: false, reason: '' };
  },

  /** Call after a business is stored, so later records in the same run see it. */
  register(business) {
    const index = DuplicateChecker.index_ || DuplicateChecker.load();
    DuplicateChecker.addKeys_(index, business);
  },

  addKeys_(index, business) {
    const keys = DuplicateChecker.keys_(business);
    if (keys.id) index.ids[keys.id] = true;
    if (keys.phone) index.phones[keys.phone] = true;
    if (keys.nameAddress) index.nameAddress[keys.nameAddress] = true;
    DuplicateChecker.addPoint_(index, business);
  },

  /** The same shop found by OpenStreetMap and by Overture: similar name, within 100 m. */
  addPoint_(index, b) {
    const lat = Number(b.lat), lon = Number(b.lon);
    if (b.lat === '' || b.lat === undefined || b.lat === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    index.points = index.points || [];
    index.points.push({ id: DuplicateChecker.baseId_(b.business_id), name: Util.str(b.business_name), lat: lat, lon: lon });
  },

  nearby_(index, b) {
    const lat = Number(b.lat), lon = Number(b.lon);
    if (b.lat === '' || b.lat === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    const id = DuplicateChecker.baseId_(b.business_id);
    return (index.points || []).some(function (p) {
      return p.id !== id && Math.abs(p.lat - lat) < 0.001 && Math.abs(p.lon - lon) < 0.0015 &&
        Overture.meters_(lat, lon, p.lat, p.lon) <= 100 &&
        Overture.nameScore_(b.business_name, p.name) >= OVERTURE_MIN_NAME_SCORE;
    });
  },

  keys_(b) {
    // The main (first) number only, and never toll-free: chain branches share those
    // Numbers from Overture are left out too: chains list one head-office number for every branch
    const main = b.phone_from_overture ? null : BusinessDataProcessor.normalizePhone(b.phone, b.country).numbers[0];
    const digits = main && main.type !== 'tollfree' ? main.digits : '';
    const name = BusinessDataProcessor.normText(b.business_name);
    // Address without the business name, first two parts (e.g. "princess street fort kochi")
    const addressParts = Util.str(b.address).split(',')
      .map(BusinessDataProcessor.normText)
      .filter(function (part) { return part && part !== name; })
      .slice(0, 2)
      .join(' ');
    return {
      id: DuplicateChecker.baseId_(b.business_id),
      phone: digits.length >= 10 ? digits.slice(-10) : '',
      nameAddress: name && addressParts ? name + '|' + addressParts : '',
    };
  },
};
