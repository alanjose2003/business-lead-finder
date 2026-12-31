/**
 * Passwords.js
 * ---------------------------------------------------------------
 * Email and password sign-in.
 *
 *   login                 email + password -> a session token, with who the account is (saves the page a second request)
 *   requestPasswordCode   emails a 6-digit code (create the first password, or a forgotten one)
 *   setPassword           email + code + new password -> saves it and signs in
 *
 * These three actions need no sign-in, so they are written for strangers: a password is only ever set by someone who can
 * read that mailbox, answers do not say whether an unknown email exists, and every step is limited per email.
 *
 * Script Properties: AUTH_PW:<email> = salted PBKDF2 hash (never the password, never in a sheet or an API answer),
 * AUTH_SECRET = signs the session tokens (made by itself; deleting it signs everybody out).
 * What an account may do is still decided by Users.resolve() on every request.
 */
const Passwords = {
  MIN: 6,
  MAX: 128,
  ITERATIONS: 20000,     // kept low so signing in is quick; each saved password remembers the count it was made with
  SESSION_SECONDS: 12 * 3600,
  CODE_SECONDS: 600,
  CODE_TRIES: 5,
  LOGIN_TRIES: 8,          // wrong passwords per email, then a pause of LOGIN_PAUSE_SECONDS
  LOGIN_PAUSE_SECONDS: 900,
  CODES_PER_HOUR: 5,       // per email
  CODES_ALL_PER_HOUR: 30,  // everybody together: the follow-up reminders share the daily email allowance
  ISSUER: 'blf',

  /* ------------------------- actions ------------------------- */

  login(p) {
    const email = Users.cleanEmail_((p || {}).email);
    const password = Passwords.raw_((p || {}).password);
    Passwords.limit_('login', email, Passwords.LOGIN_TRIES, Passwords.LOGIN_PAUSE_SECONDS, 'Too many attempts. Wait 15 minutes, or use Forgot Password.');
    const rec = Passwords.read_(email);
    const allowed = Passwords.allowed_(email);
    if (allowed && !rec) throw apiError_('PASSWORD_NOT_SET', 'This account has no password yet. Create one to continue.');
    // The same work is done for an unknown email, so the answer takes as long either way.
    const hash = Passwords.pbkdf2_(password.slice(0, Passwords.MAX), rec ? rec.salt : 'none', rec ? rec.n : Passwords.ITERATIONS);
    if (!allowed || !rec || !Passwords.same_(hash, rec.hash)) throw apiError_('INVALID_LOGIN', 'The email or password is incorrect.');
    Passwords.forget_('login', email);
    if (rec.n > Passwords.ITERATIONS) Passwords.rehash_(email, password, rec);
    return Passwords.session_(email, rec.v);
  },

  /** A password saved with a higher count is saved again with today's, so only this sign-in is slow. Same version: nobody is signed out. */
  rehash_(email, password, old) {
    try {
      const salt = Passwords.random_();
      const hash = Passwords.pbkdf2_(password, salt, Passwords.ITERATIONS);
      Passwords.exclusive_(function () {
        const now = Passwords.read_(email);
        if (!now || now.hash !== old.hash) return;   // changed meanwhile: leave the newer one
        Settings.set('AUTH_PW:' + email, JSON.stringify({ salt: salt, n: Passwords.ITERATIONS, hash: hash, v: now.v }));
      });
    } catch (err) { console.warn('Password kept as it was: ' + err.message); }
  },

  requestPasswordCode(p) {
    const email = Users.cleanEmail_((p || {}).email);
    Passwords.limit_('send', email, Passwords.CODES_PER_HOUR, 3600, 'Too many codes were requested. Try again in an hour.');
    const answer = { message: 'If this email has an account, a 6-digit code was sent to it.', minutes: Passwords.CODE_SECONDS / 60 };
    if (!Passwords.allowed_(email)) { Passwords.note_(email, 'NOT SENT: no active account has this email'); return answer; }
    Passwords.limit_('send', '*', Passwords.CODES_ALL_PER_HOUR, 3600, 'Too many codes were requested. Try again in an hour.');
    const code = Passwords.newCode_();
    try {
      MailApp.sendEmail({
        to: email, name: CONFIG.APP_NAME, subject: 'Your ' + CONFIG.APP_NAME + ' code: ' + code,
        body: 'Your code is ' + code + '\n\nEnter it on the sign-in page to choose your password. It works for ' + answer.minutes + ' minutes.\n\n' +
          'If you did not ask for this, ignore this email. Your password has not changed. Never share this code.',
      });
    } catch (err) {
      console.error('Password code email failed: ' + err.message);
      Passwords.note_(email, 'FAILED: ' + err.message);
      throw apiError_('EMAIL_FAILED', 'The code could not be emailed right now. Try again later or contact your administrator.');
    }
    // Saved only after the email went out. A new code replaces the previous one.
    CacheService.getScriptCache().put(Passwords.key_('code', email),
      JSON.stringify({ hash: Passwords.codeHash_(email, code), until: Date.now() + Passwords.CODE_SECONDS * 1000 }), Passwords.CODE_SECONDS);
    Passwords.forget_('code_tries', email);
    Passwords.note_(email, 'handed to Gmail for delivery');
    return answer;
  },

  setPassword(p) {
    p = p || {};
    const email = Users.cleanEmail_(p.email);
    const password = Passwords.raw_(p.password);
    if (password.length < Passwords.MIN) throw apiError_('INVALID_INPUT', 'Use at least ' + Passwords.MIN + ' characters.');
    if (password.length > Passwords.MAX) throw apiError_('INVALID_INPUT', 'Use at most ' + Passwords.MAX + ' characters.');
    if (!password.trim()) throw apiError_('INVALID_INPUT', 'A password cannot be only spaces.');
    Passwords.limit_('code_tries', email, Passwords.CODE_TRIES, Passwords.CODE_SECONDS, 'Too many wrong codes. Request a new code.');
    // The first try may have worked while its answer was lost on the way: repeating it with the password just saved signs in.
    // That is an ordinary sign-in, so it counts against the same limit.
    const current = Passwords.read_(email);
    const waiting = CacheService.getScriptCache().get(Passwords.key_('code', email));
    if (!waiting && current && Passwords.allowed_(email)) {
      Passwords.limit_('login', email, Passwords.LOGIN_TRIES, Passwords.LOGIN_PAUSE_SECONDS, 'Too many attempts. Wait 15 minutes, or use Forgot Password.');
      if (Passwords.same_(Passwords.pbkdf2_(password, current.salt, current.n), current.hash)) { Passwords.forget_('login', email); return Passwords.session_(email, current.v); }
    }
    const v = Passwords.exclusive_(function () {
      const cache = CacheService.getScriptCache(), key = Passwords.key_('code', email);
      const saved = JSON.parse(cache.get(key) || 'null');
      if (!saved || !(saved.until > Date.now()) || !Passwords.allowed_(email) || !Passwords.same_(saved.hash, Passwords.codeHash_(email, Util.str(p.code)))) {
        throw apiError_('INVALID_CODE', 'That code is wrong, already used or expired. Use the code from the newest email, or send a new code.');
      }
      cache.remove(key);   // works once
      const before = Passwords.read_(email);
      const salt = Passwords.random_();
      const rec = { salt: salt, n: Passwords.ITERATIONS, hash: Passwords.pbkdf2_(password, salt, Passwords.ITERATIONS), v: (before ? before.v : 0) + 1 };
      Settings.set('AUTH_PW:' + email, JSON.stringify(rec));
      return rec.v;        // a higher version ends every earlier session of this account
    });
    Passwords.forget_('code_tries', email);
    Passwords.forget_('login', email);
    return Passwords.session_(email, v);
  },

  /** Remembers what happened to the latest code requests (never the code), for checkPasswordSignIn in the editor. */
  note_(email, result) {
    try {
      const cache = CacheService.getScriptCache(), list = JSON.parse(cache.get('auth_notes') || '[]');
      list.unshift({ at: new Date().toISOString(), email: email, result: result });
      cache.put('auth_notes', JSON.stringify(list.slice(0, 10)), 21600);
    } catch (err) { /* only a help for the editor */ }
  },

  /* ------------------------- session tokens ------------------------- */

  /** header.payload.signature (HS256), the same shape as a Google token, so the dashboard reads both alike. */
  session_(email, version) {
    const now = Math.floor(Date.now() / 1000);
    const part = function (o) { return Utilities.base64EncodeWebSafe(JSON.stringify(o), Utilities.Charset.UTF_8).replace(/=+$/, ''); };
    const rec = Users.byEmail_(email);
    const body = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part({ iss: Passwords.ISSUER, email: email, name: rec ? rec.name : '', v: version, iat: now, exp: now + Passwords.SESSION_SECONDS });
    const out = { token: body + '.' + Passwords.sign_(body) };
    try {
      // The same checks as a request with this token. When the account may not come in, the page asks again and is told why.
      out.session = Tenant.runAll(function () { return Companies.getSessionContext({}, Users.resolve({ email: email, sub: '', name: rec ? rec.name : '' }, '')); });
    } catch (err) { console.warn('Session not included: ' + err.message); }
    return out;
  },

  /** Returns the identity of a token made here, null when it is some other token (Google's), or throws UNAUTHENTICATED. */
  verify_(token) {
    const parts = token.split('.');
    let info = null;
    try {
      const pad = parts[1] + '==='.slice((parts[1].length + 3) % 4);
      info = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(pad)).getDataAsString('UTF-8'));
    } catch (err) { return null; }
    if (!info || info.iss !== Passwords.ISSUER) return null;
    const bad = apiError_('UNAUTHENTICATED', 'Your sign-in has expired. Please sign in again.');
    if (!Passwords.same_(parts[2], Passwords.sign_(parts[0] + '.' + parts[1]))) throw bad;
    if (!(Number(info.exp) > Date.now() / 1000)) throw bad;
    const rec = Passwords.read_(info.email);
    if (!rec || rec.v !== info.v) throw bad;
    return { email: info.email, sub: '', name: Util.str(info.name) };
  },

  sign_(text) {
    return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, Passwords.secret_(), Utilities.Charset.UTF_8)).replace(/=+$/, '');
  },

  secret_() {
    const have = Settings.get('AUTH_SECRET');
    if (have) return have;
    return Passwords.exclusive_(function () {
      const again = Settings.get('AUTH_SECRET');
      if (again) return again;
      const made = Passwords.random_() + Passwords.random_();
      Settings.set('AUTH_SECRET', made);
      return made;
    });
  },

  /* ------------------------- helpers ------------------------- */

  /** Exactly what was typed: never trimmed. */
  raw_(v) { return typeof v === 'string' ? v : ''; },
  allowed_(email) { return Users.allowedEmails().indexOf(email) !== -1; },
  read_(email) { return JSON.parse(Settings.get('AUTH_PW:' + Util.str(email).toLowerCase()) || 'null'); },
  random_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); },
  newCode_() { return ('000000' + (parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16) % 1000000)).slice(-6); },
  codeHash_(email, code) { return Passwords.sign_('code|' + email + '|' + code); },
  key_(kind, email) { return 'auth_' + kind + '_' + Auth.sha256_(email).slice(0, 40); },
  forget_(kind, email) { CacheService.getScriptCache().remove(Passwords.key_(kind, email)); },

  same_(a, b) {
    const x = String(a), y = String(b);
    let diff = x.length ^ y.length;
    for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ (y.charCodeAt(i) || 0);
    return diff === 0;
  },

  /**
   * One at a time. The web app always runs as its owner, so the user lock is shared by all visitors, and it is separate
   * from the locks a search or a sheet edit holds: signing in never waits for those.
   */
  exclusive_(fn) {
    const lock = LockService.getUserLock();
    if (!lock.tryLock(10000)) throw apiError_('BUSY', 'The server is busy. Please try again in a moment.');
    if (Settings.memo_) Settings.memo_ = {};   // another request may have saved a password or the secret while this one waited
    try { return fn(); } finally { lock.releaseLock(); }
  },

  /** Counts this attempt before it is tried, and refuses once there were `max` in the period. */
  limit_(kind, email, max, seconds, message) {
    Passwords.exclusive_(function () {
      const cache = CacheService.getScriptCache(), key = Passwords.key_(kind, email), now = Date.now();
      let c = JSON.parse(cache.get(key) || 'null');
      if (!c || !(c.until > now)) c = { n: 0, until: now + seconds * 1000 };
      if (c.n >= max) throw apiError_('RATE_LIMITED', message);
      c.n++;
      cache.put(key, JSON.stringify(c), Math.max(1, Math.ceil((c.until - now) / 1000)));
    });
  },

  /* ------------------------- PBKDF2-HMAC-SHA256 (one 32-byte block, hex) ------------------------- */

  // Written out because Apps Script has no password hash, and calling Utilities 100,000 times would take minutes.
  K_: null,
  compress_(state, w) {
    const K = Passwords.K_;
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = (w[i - 16] + w[i - 7] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10)) | 0;
    }
    let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + w[i]) | 0;
      const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e; state[5] += f; state[6] += g; state[7] += h;
  },

  utf8_(text) {
    const s = unescape(encodeURIComponent(text)), out = [];
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  },

  pbkdf2_(password, salt, iterations) {
    if (!Passwords.K_) {
      const K = new Int32Array(64);
      for (let n = 2, i = 0; i < 64; n++) {
        let prime = true;
        for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
        if (prime) { const r = Math.cbrt(n); K[i++] = ((r - Math.floor(r)) * 4294967296) | 0; }
      }
      Passwords.K_ = K;
    }
    const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Int32Array(64);
    const start = function (s) { for (let i = 0; i < 8; i++) s[i] = IV[i]; return s; };
    /** Finishes a hash that has already taken `before` bytes. */
    const finish = function (state, bytes, before) {
      const m = bytes.concat([0x80]);
      while (m.length % 64 !== 56) m.push(0);
      const bits = (before + bytes.length) * 8;
      m.push(0, 0, 0, 0, bits >>> 24 & 255, bits >>> 16 & 255, bits >>> 8 & 255, bits & 255);
      for (let o = 0; o < m.length; o += 64) {
        for (let i = 0; i < 16; i++) w[i] = m[o + i * 4] << 24 | m[o + i * 4 + 1] << 16 | m[o + i * 4 + 2] << 8 | m[o + i * 4 + 3];
        Passwords.compress_(state, w);
      }
      return state;
    };
    const toBytes = function (s) { const out = []; for (let i = 0; i < 8; i++) out.push(s[i] >>> 24 & 255, s[i] >>> 16 & 255, s[i] >>> 8 & 255, s[i] & 255); return out; };
    let key = Passwords.utf8_(password);
    if (key.length > 64) key = toBytes(finish(start(new Int32Array(8)), key, 0));
    while (key.length < 64) key.push(0);
    const pad = function (x) {
      const s = start(new Int32Array(8));
      for (let i = 0; i < 16; i++) w[i] = (key[i * 4] ^ x) << 24 | (key[i * 4 + 1] ^ x) << 16 | (key[i * 4 + 2] ^ x) << 8 | (key[i * 4 + 3] ^ x);
      Passwords.compress_(s, w);
      return s;
    };
    const inner = pad(0x36), outer = pad(0x5c), s = new Int32Array(8), out = new Int32Array(8);
    const last = function (from) {   // the 32 bytes in s become the hash of (pad block + s)
      for (let i = 0; i < 8; i++) w[i] = s[i];
      w[8] = 0x80000000 | 0; for (let i = 9; i < 15; i++) w[i] = 0; w[15] = 768;
      for (let i = 0; i < 8; i++) s[i] = from[i];
      Passwords.compress_(s, w);
    };
    s.set(inner); finish(s, Passwords.utf8_(salt).concat([0, 0, 0, 1]), 64); last(outer);
    out.set(s);
    for (let n = 1; n < iterations; n++) {
      last(inner); last(outer);
      for (let i = 0; i < 8; i++) out[i] ^= s[i];
    }
    return toBytes(out).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  },
};

/**
 * Run in the editor before publishing, or when a code does not arrive. Asks for the email permission if needed, sends a test
 * email to the account running it, and logs who may sign in and what happened to the latest code requests.
 */
function checkPasswordSignIn() {
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
  const me = Util.str(Session.getEffectiveUser().getEmail());
  try {
    MailApp.sendEmail({ to: me, name: CONFIG.APP_NAME, subject: CONFIG.APP_NAME + ' test email', body: 'Sending email works.' });
    Logger.log('Test email sent to ' + me + '. Codes are sent from this account: look in its Sent folder.');
  } catch (err) { Logger.log('Sending FAILED: ' + err.message); }
  Users.invalidate_();
  Logger.log('Accounts that may sign in: ' + Users.allowedEmails().map(function (e) { return e + (Passwords.read_(e) ? ' (has a password)' : ' (no password yet)'); }).join(', '));
  const notes = JSON.parse(CacheService.getScriptCache().get('auth_notes') || '[]');
  Logger.log('Latest code requests: ' + (notes.length ? '' : 'none in the last 6 hours'));
  notes.forEach(function (n) { Logger.log(n.at + ' | ' + n.email + ' | ' + n.result); });
  const t = Date.now();
  Passwords.pbkdf2_('speed test', 'salt', Passwords.ITERATIONS);
  Logger.log('One password check takes ' + (Date.now() - t) + ' ms');
}
