/**
 * Verification.js
 * ---------------------------------------------------------------
 * WebsiteVerification decides, using free checks only, whether a business
 * has an independent website:
 *
 *   WEBSITE_FOUND    a live website that belongs to the business
 *   NO_WEBSITE_FOUND every check finished cleanly and found nothing
 *   NOT_VERIFIED     anything uncertain (goes to Review Required)
 *
 * Checks, in order:
 *   1. The website listed in OpenStreetMap (social and directory links do not count)
 *   2. The domain of a business email address (not gmail/yahoo/...)
 *   3. Likely domains built from the name: name.com, name.in, name.co.in,
 *      namecity.com, namecity.in. A live site only counts if the page shows
 *      the business name or phone number.
 *
 * No search engine is used (no free one exists in 2026), so NO_WEBSITE_FOUND
 * means "not found by these checks", not "proven to have no website".
 */

// Links that are NOT an independent website (social media, directories, maps, marketplaces)
const NON_INDEPENDENT_DOMAINS = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'wa.me', 'whatsapp.com', 'x.com',
  'twitter.com', 'youtube.com', 'youtu.be', 'linkedin.com', 'pinterest.com', 'threads.net',
  'justdial.com', 'indiamart.com', 'sulekha.com', 'tradeindia.com', 'asklaila.com', 'yelp.com',
  'google.com', 'goo.gl', 'g.page', 'g.co', 'business.site', 'linktr.ee',
  'zomato.com', 'swiggy.com', 'magicpin.in', 'dineout.co.in', 'tripadvisor.com', 'tripadvisor.in',
  'urbancompany.com', 'amazon.in', 'flipkart.com', 'meesho.com',
];

// Free website-builder pages: a person should decide whether these count
const FREE_BUILDER_DOMAINS = [
  'blogspot.com', 'wordpress.com', 'wixsite.com', 'weebly.com', 'godaddysites.com',
  'webnode.page', 'site123.me', 'jimdosite.com', 'mystrikingly.com', 'strikingly.com',
  'carrd.co', 'mydukaan.io', 'dukaan.app', 'myshopify.com', 'myinstamojo.com',
];

// Names too common to identify one business from a domain
const GENERIC_NAME_SLUGS = [
  'india', 'fashion', 'fashions', 'textile', 'textiles', 'silks', 'boutique', 'tailors',
  'readymades', 'bakery', 'bakers', 'salon', 'beauty', 'furniture', 'furnitures',
  'electronics', 'mobiles', 'supermarket', 'store', 'stores', 'shop', 'restaurant',
  'hotel', 'cafe', 'kada', 'market', 'traders', 'enterprises', 'collections',
];

const WebsiteVerification = {
  /**
   * business: a record from BusinessDataProcessor.process()
   * options:  { deadlineMs } stop early (NOT_VERIFIED) when time runs out
   * Returns { status, website_url, notes, social_links, fetches }
   */
  verify(business, options) {
    const deadline = (options && options.deadlineMs) || Number.MAX_SAFE_INTEGER;
    const S = CONFIG.WEBSITE_STATUS;
    const notes = [];
    const social = (business.social_links || []).slice();
    let fetches = 0;

    const done = function (status, url, timedOut) {
      return { status: status, website_url: url || '', notes: notes.join('; '), social_links: social,
        fetches: fetches, timedOut: Boolean(timedOut) };
    };
    const outOfTime = function () { return Date.now() > deadline; };

    // 1. Website listed in OpenStreetMap
    const listed = business.website_url;
    if (listed) {
      const domain = BusinessDataProcessor.domainOf(listed);
      if (WebsiteVerification.domainIn_(domain, NON_INDEPENDENT_DOMAINS)) {
        notes.push('listed link is ' + domain + ' (social/directory, not a website)');
        if (social.indexOf(listed) === -1) social.push(listed);
      } else if (WebsiteVerification.domainIn_(domain, FREE_BUILDER_DOMAINS)) {
        notes.push('has a free website-builder page (' + domain + '): decide manually');
        return done(S.NOT_VERIFIED, listed);
      } else {
        if (outOfTime() && !WebsiteVerification.fetched_(listed)) { notes.push('not checked: time limit'); return done(S.NOT_VERIFIED, listed, true); }
        const page = WebsiteVerification.fetchPage_(listed); fetches += page.attempts;
        if (page.outcome === 'live') {
          notes.push('listed website is live (' + domain + ')');
          return done(S.FOUND, listed);
        }
        if (page.outcome === 'no_domain' || page.outcome === 'not_found') {
          notes.push('listed website ' + domain + ' is dead (' + page.outcome + ')');
        } else {
          notes.push('listed website ' + domain + ' could not be checked (' + page.outcome + ')');
          return done(S.NOT_VERIFIED, listed);
        }
      }
    }

    let incomplete = false;

    // 2. Business email domain
    const emailDomain = business.email ? business.email.split('@')[1] : '';
    if (emailDomain && !BusinessDataProcessor.isFreeEmailDomain(emailDomain)) {
      if (outOfTime() && !WebsiteVerification.fetched_('https://' + emailDomain)) { notes.push('not checked: time limit'); return done(S.NOT_VERIFIED, '', true); }
      const page = WebsiteVerification.fetchPage_('https://' + emailDomain); fetches += page.attempts;
      if (page.outcome === 'live') {
        notes.push('email domain ' + emailDomain + ' has a live website');
        return done(S.FOUND, 'https://' + emailDomain);
      }
      if (page.outcome === 'no_domain' || page.outcome === 'not_found') {
        notes.push('email domain ' + emailDomain + ' has no website');
      } else {
        notes.push('email domain ' + emailDomain + ' could not be checked (' + page.outcome + ')');
        incomplete = true;
      }
    }

    // 3. Likely domains from the name
    const candidates = WebsiteVerification.candidateDomains(business);
    if (!candidates.length) {
      notes.push('name too short or generic to check likely domains');
      return done(S.NOT_VERIFIED, '');
    }

    let clean = 0;
    const unrelated = [];
    // All likely domains are fetched at the same time; the results are then judged in the usual order.
    const addresses = candidates.map(function (d) { return 'https://' + d; });
    if (outOfTime() && !addresses.every(WebsiteVerification.fetched_)) { notes.push('stopped: time limit'); return done(S.NOT_VERIFIED, '', true); }
    const pages = WebsiteVerification.fetchPages_(addresses);
    for (let i = 0; i < candidates.length; i++) {
      const domain = candidates[i];
      const page = pages[i]; fetches += page.attempts;
      if (page.outcome === 'live') {
        const match = WebsiteVerification.pageMatch_(page.text, business);
        if (match === 'yes') {
          notes.push(domain + ' is live and shows this business');
          return done(S.FOUND, 'https://' + domain);
        }
        if (match === 'maybe') {
          notes.push(domain + ' shows the name but not the location or phone: check it');
          incomplete = true;
          continue;
        }
        unrelated.push(domain);
        clean++;
      } else if (page.outcome === 'no_domain' || page.outcome === 'not_found') {
        clean++;
      } else {
        notes.push(domain + ': ' + page.outcome);
        incomplete = true;
      }
    }

    notes.push('checked ' + candidates.length + ' likely domains: none belong to this business' +
      (unrelated.length ? ' (' + unrelated.join(', ') + ' belong to others)' : ''));
    if (social.length) notes.push('has social media: ' + social.length + ' link(s)');

    if (incomplete || clean < 3) return done(S.NOT_VERIFIED, '');
    return done(S.NONE, '');
  },

  /** Likely domains for a name. Empty if the name is too generic or not in Latin letters. */
  candidateDomains(business) {
    const slug = WebsiteVerification.slug_(business.business_name);
    if (slug.length < 5 || GENERIC_NAME_SLUGS.indexOf(slug) !== -1) return [];
    const list = [slug + '.com', slug + '.in', slug + '.co.in'];
    const city = WebsiteVerification.slug_(business.city);
    if (city && slug.indexOf(city) === -1) list.push(slug + city + '.com', slug + city + '.in');
    return list.filter(function (d, i) { return list.indexOf(d) === i && d.length <= 63 + 6; });
  },

  /* ------------------------- internals ------------------------- */

  slug_(text) {
    return Util.str(text).toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/\b(the|pvt|private|ltd|limited|llp|m\/s)\b/g, ' ')
      .replace(/[^a-z0-9]/g, '');
  },

  domainIn_(domain, list) {
    return Boolean(domain) && list.some(function (d) {
      return domain === d || domain.slice(-(d.length + 1)) === '.' + d;
    });
  },

  /**
   * Fetches a page. Outcome is one of:
   *   live, not_found (404/410), no_domain (does not exist), blocked (other 4xx),
   *   server_error (5xx), timeout, error
   * Tries http:// once if https:// fails with an error or timeout.
   */
  fetchPage_(url) {
    const hit = WebsiteVerification.memo_ && WebsiteVerification.memo_[url];
    if (hit) return hit;   // already fetched together with the rest of the page (prefetch)
    const first = WebsiteVerification.fetchOnce_(url);
    if ((first.outcome === 'error' || first.outcome === 'timeout') && /^https:/i.test(url)) {
      const second = WebsiteVerification.fetchOnce_(url.replace(/^https:/i, 'http:'));
      second.attempts = 2;
      return second.outcome === 'error' ? Object.assign(first, { attempts: 2 }) : second;
    }
    first.attempts = 1;
    return first;
  },

  /**
   * Fetches several pages at once (same outcomes as fetchPage_, in the same order).
   * Pages that fail with an error or timeout on https:// get one more try on http://, also together.
   */
  fetchPages_(urls) {
    const memo = WebsiteVerification.memo_;
    if (!memo) return WebsiteVerification.fetchPagesNow_(urls);
    const todo = urls.filter(function (u) { return !memo[u]; });
    const got = todo.length ? WebsiteVerification.fetchPagesNow_(todo) : [];
    let next = 0;
    return urls.map(function (u) { return memo[u] || got[next++]; });
  },

  /**
   * Fetches the pages that verify() will need for a group of businesses, so they are not checked one
   * after another. In rounds: the first step of each business, then (for those it did not settle)
   * the next one. The results are kept in memo_ until clearPrefetch(); verify() takes them from there.
   */
  prefetch(businesses) {
    const memo = {};
    let count = 0;
    WebsiteVerification.memo_ = null;
    for (let round = 0; round < 3; round++) {
      const urls = [];
      businesses.forEach(function (b) {
        WebsiteVerification.needed_(b, memo).forEach(function (u) { if (urls.indexOf(u) === -1) urls.push(u); });
      });
      if (!urls.length) break;
      const results = WebsiteVerification.fetchPagesNow_(urls);
      urls.forEach(function (u, i) { memo[u] = results[i]; });
      count += urls.length;
    }
    if (count) WebsiteVerification.memo_ = memo;
    return count;
  },

  /** The addresses verify() asks for next for this business that are not fetched yet (same order as its checks). */
  needed_(b, memo) {
    const gone = function (r) { return r.outcome === 'no_domain' || r.outcome === 'not_found'; };
    const listed = b.website_url;
    if (listed) {
      const domain = BusinessDataProcessor.domainOf(listed);
      if (!WebsiteVerification.domainIn_(domain, NON_INDEPENDENT_DOMAINS)) {
        if (WebsiteVerification.domainIn_(domain, FREE_BUILDER_DOMAINS)) return [];
        if (!memo[listed]) return [listed];
        if (!gone(memo[listed])) return [];
      }
    }
    const emailDomain = b.email ? b.email.split('@')[1] : '';
    if (emailDomain && !BusinessDataProcessor.isFreeEmailDomain(emailDomain)) {
      const url = 'https://' + emailDomain;
      if (!memo[url]) return [url];
      if (memo[url].outcome === 'live') return [];
    }
    return WebsiteVerification.candidateDomains(b).map(function (d) { return 'https://' + d; })
      .filter(function (u) { return !memo[u]; });
  },

  fetched_(url) { return Boolean(WebsiteVerification.memo_ && WebsiteVerification.memo_[url]); },

  clearPrefetch() { WebsiteVerification.memo_ = null; },

  memo_: null,

  fetchPagesNow_(urls) {
    // Names that do not exist are dropped first: fetchAll fails for the whole group on one of them.
    const missing = WebsiteVerification.missingDomains_(urls);
    const real = urls.filter(function (u, i) { return !missing[i]; });
    const first = WebsiteVerification.fetchMany_(real);
    const retry = [];
    first.forEach(function (r, i) {
      if ((r.outcome === 'error' || r.outcome === 'timeout') && /^https:/i.test(real[i])) retry.push(i);
    });
    const second = WebsiteVerification.fetchMany_(retry.map(function (i) { return real[i].replace(/^https:/i, 'http:'); }));
    const merged = first.map(function (r, i) {
      const k = retry.indexOf(i);
      if (k === -1) return Object.assign(r, { attempts: 1 });
      return second[k].outcome === 'error' ? Object.assign(r, { attempts: 2 }) : Object.assign(second[k], { attempts: 2 });
    });
    let next = 0;
    return urls.map(function (u, i) { return missing[i] ? { outcome: 'no_domain', attempts: 1 } : merged[next++]; });
  },

  /**
   * For each URL: true when its domain is known not to exist (a DNS "no such domain" answer from
   * Google Public DNS, all asked at once). False when it exists or the answer is unclear.
   */
  missingDomains_(urls) {
    if (urls.length < 2) return urls.map(function () { return false; });
    try {
      const responses = UrlFetchApp.fetchAll(urls.map(function (u) {
        const host = String(u).replace(/^https?:\/\//i, '').split('/')[0];
        return { url: 'https://dns.google/resolve?type=A&name=' + encodeURIComponent(host), muteHttpExceptions: true };
      }));
      return responses.map(function (r) {
        try {
          if (r.getResponseCode() !== 200) return false;
          const dns = JSON.parse(r.getContentText());
          // 3: no such domain. 0 without any A record (type 1): the name exists but has no web server.
          return dns.Status === 3 || (dns.Status === 0 && !(dns.Answer || []).some(function (a) { return a.type === 1; }));
        } catch (e) { return false; }
      });
    } catch (err) {
      return urls.map(function () { return false; });
    }
  },

  /**
   * One fetchAll call for the URLs. fetchAll throws for the whole group when one address cannot be
   * looked up (a guessed domain that does not exist), so a failed group is split in halves
   * until each address has its own result.
   */
  fetchMany_(urls) {
    if (!urls.length) return [];
    if (urls.length === 1) return [WebsiteVerification.fetchOnce_(urls[0])];
    try {
      const responses = UrlFetchApp.fetchAll(urls.map(function (u) {
        return Object.assign({ url: u }, WebsiteVerification.fetchOptions_());
      }));
      return responses.map(WebsiteVerification.outcomeOf_);
    } catch (err) {
      // When the error names the address that failed, it gets its result and only the rest are fetched again.
      const named = /https?:\/\/([^\/\s"'?#]+)/i.exec(String(err && err.message));
      const host = function (u) { return u.replace(/^https?:\/\//i, '').split(/[\/?#]/)[0].toLowerCase(); };
      const bad = named ? urls.map(host).indexOf(named[1].toLowerCase()) : -1;
      if (bad !== -1) {
        const rest = WebsiteVerification.fetchMany_(urls.slice(0, bad).concat(urls.slice(bad + 1)));
        rest.splice(bad, 0, WebsiteVerification.errorOutcome_(err));
        return rest;
      }
      const mid = Math.ceil(urls.length / 2);
      return WebsiteVerification.fetchMany_(urls.slice(0, mid)).concat(WebsiteVerification.fetchMany_(urls.slice(mid)));
    }
  },

  fetchOptions_() {
    return {
      muteHttpExceptions: true,
      followRedirects: true,
      validateHttpsCertificates: false,
      headers: { 'User-Agent': Settings.get(CONFIG.PROPS.USER_AGENT) },
    };
  },

  fetchOnce_(url) {
    try {
      return WebsiteVerification.outcomeOf_(UrlFetchApp.fetch(url, WebsiteVerification.fetchOptions_()));
    } catch (err) {
      return WebsiteVerification.errorOutcome_(err);
    }
  },

  outcomeOf_(response) {
    const code = response.getResponseCode();
    if (code >= 200 && code < 400) {
      let text = '';
      try { text = response.getContentText().slice(0, 300000); } catch (e) { text = ''; }
      return { outcome: 'live', code: code, text: text };
    }
    if (code === 404 || code === 410) return { outcome: 'not_found', code: code };
    if (code >= 500) return { outcome: 'server_error', code: code };
    return { outcome: 'blocked', code: code };
  },

  errorOutcome_(err) {
    const message = String(err && err.message);
    if (/address unavailable|dns error|unknown host|could not resolve|name or service not known/i.test(message)) {
      return { outcome: 'no_domain' };
    }
    if (/timeout|timed out/i.test(message)) return { outcome: 'timeout' };
    return { outcome: 'error', message: Http.redact(message).slice(0, 120) };
  },

  /**
   * Does this page belong to the business?
   *   'yes'   : shows its phone number, or its name AND its city/district
   *   'maybe' : shows its name but not the location (a person should check)
   *   'no'    : neither
   */
  pageMatch_(html, business) {
    if (!html) return 'no';
    const plain = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&');
    const page = ' ' + BusinessDataProcessor.normText(plain) + ' ';

    // Any of the business's numbers (last 8 digits) shown on the page
    const pageDigits = plain.replace(/\D/g, '');
    const phoneMatch = BusinessDataProcessor.normalizePhone(business.phone, business.country).numbers
      .some(function (n) { const tail = n.digits.slice(-8); return tail.length === 8 && pageDigits.indexOf(tail) !== -1; });
    if (phoneMatch) return 'yes';

    const name = BusinessDataProcessor.normText(business.business_name);
    if (name.length < 4 || page.indexOf(' ' + name + ' ') === -1) return 'no';

    const places = WebsiteVerification.placeNames_(business);
    const located = places.some(function (p) { return page.indexOf(' ' + p + ' ') !== -1; });
    return located ? 'yes' : 'maybe';
  },

  /** City and district names, plus well-known old names (Kochi = Cochin, ...). */
  placeNames_(business) {
    const names = [business.city, business.district]
      .map(BusinessDataProcessor.normText)
      .filter(Boolean);
    names.slice().forEach(function (n) {
      (PLACE_ALIASES[n] || []).forEach(function (a) { names.push(a); });
    });
    return names.filter(function (n, i) { return n.length >= 3 && names.indexOf(n) === i; });
  },
};

// Old or alternative names that local websites often use
const PLACE_ALIASES = {
  kochi: ['cochin', 'ernakulam'], ernakulam: ['kochi', 'cochin'], cochin: ['kochi', 'ernakulam'],
  thiruvananthapuram: ['trivandrum'], kozhikode: ['calicut'], thrissur: ['trichur'],
  alappuzha: ['alleppey'], kollam: ['quilon'], kannur: ['cannanore'], palakkad: ['palghat'],
  bengaluru: ['bangalore'], mysuru: ['mysore'], mumbai: ['bombay'], chennai: ['madras'],
  kolkata: ['calcutta'], puducherry: ['pondicherry'], vadodara: ['baroda'], pune: ['poona'],
  gurugram: ['gurgaon'], varanasi: ['banaras', 'benares'], mangaluru: ['mangalore'],
  tiruchirappalli: ['trichy'], thoothukudi: ['tuticorin'], visakhapatnam: ['vizag'],
};
