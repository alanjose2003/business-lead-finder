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
   * Cleans a phone number. OSM may hold several ("0484 1234567; 98470 12345"):
   * the first valid one is used. Indian numbers become "+91 98765 43210"
   * (mobile) or "+91 4842345678" (landline with area code).
   */
  normalizePhone(value, country) {
    const text = Util.str(value);
    if (!text) return { formatted: '', valid: false };
    const parts = text.split(/[;,\/|]|\s+or\s+/i).map(function (s) { return s.trim(); }).filter(Boolean);
    const india = !country || /india/i.test(country);
    for (let i = 0; i < parts.length; i++) {
      const result = india ? BusinessDataProcessor.indianPhone_(parts[i]) : BusinessDataProcessor.intlPhone_(parts[i]);
      if (result.valid) return result;
    }
    return { formatted: parts[0] || text, valid: false };
  },

  indianPhone_(text) {
    let digits = text.replace(/\D/g, '');
    if (digits.length === 14 && digits.indexOf('0091') === 0) digits = digits.slice(4);
    else if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    else if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
    if (digits.length !== 10) return { formatted: text, valid: false };
    if (/^[6-9]/.test(digits)) {
      return { formatted: '+91 ' + digits.slice(0, 5) + ' ' + digits.slice(5), valid: true, type: 'mobile' };
    }
    if (/^[1-5]/.test(digits)) return { formatted: '+91 ' + digits, valid: true, type: 'landline' };
    return { formatted: text, valid: false };
  },

  intlPhone_(text) {
    const digits = text.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) {
      return { formatted: (text.trim().charAt(0) === '+' ? '+' : '') + digits, valid: true, type: 'other' };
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

  /** Loads existing businesses from both sheets (once per run). */
  load(extraIds) {
    const index = { ids: {}, phones: {}, nameAddress: {} };
    [CONFIG.SHEETS.LEADS, CONFIG.SHEETS.REVIEW].forEach(function (sheetName) {
      SheetsManager.readObjects(sheetName).forEach(function (row) {
        DuplicateChecker.addKeys_(index, row);
      });
    });
    (extraIds || []).forEach(function (id) { if (id) index.ids[id] = true; });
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
  },

  keys_(b) {
    const digits = Util.str(b.phone).replace(/\D/g, '');
    const name = BusinessDataProcessor.normText(b.business_name);
    // Address without the business name, first two parts (e.g. "princess street fort kochi")
    const addressParts = Util.str(b.address).split(',')
      .map(BusinessDataProcessor.normText)
      .filter(function (part) { return part && part !== name; })
      .slice(0, 2)
      .join(' ');
    return {
      id: Util.str(b.business_id),
      phone: digits.length >= 10 ? digits.slice(-10) : '',
      nameAddress: name && addressParts ? name + '|' + addressParts : '',
    };
  },
};
