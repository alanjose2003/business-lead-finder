/**
 * Http.js
 * ---------------------------------------------------------------
 * One place for all outgoing web requests.
 *  - Retries temporary failures (HTTP 429 and 5xx, network errors) with
 *    growing waits, up to a fixed limit
 *  - Optional spacing between calls, to respect API rate limits
 *  - Removes API keys from every error message, so keys never reach the logs
 */

const Http = {
  lastCallMs_: 0,

  /**
   * Fetches a URL and parses JSON.
   * options: { label, maxRetries (default 3), minIntervalMs, method, headers, payload, contentType }
   */
  fetchJson(url, options) {
    const opts = options || {};
    const label = opts.label || 'Request';
    const maxRetries = opts.maxRetries === undefined ? 3 : opts.maxRetries;
    let attempt = 0;

    while (true) {
      Http.throttle_(opts.minIntervalMs || 0);

      let response;
      try {
        const params = {
          method: opts.method || 'get',
          muteHttpExceptions: true,
          followRedirects: true,
          headers: opts.headers || {},
        };
        if (opts.payload !== undefined) {
          params.payload = opts.payload;
          params.contentType = opts.contentType || 'application/json';
        }
        response = UrlFetchApp.fetch(url, params);
      } catch (err) {
        // Network problem, DNS failure or timeout
        if (attempt < maxRetries) {
          attempt++;
          Utilities.sleep(Http.backoffMs_(attempt, null));
          continue;
        }
        throw new Error(label + ' failed after ' + (attempt + 1) + ' attempts: ' + Http.redact(err.message));
      }

      const code = response.getResponseCode();
      if (code >= 200 && code < 300) {
        try {
          return JSON.parse(response.getContentText());
        } catch (e) {
          throw new Error(label + ' returned a response that is not valid JSON.');
        }
      }

      if ((code === 429 || code >= 500) && attempt < maxRetries) {
        attempt++;
        Utilities.sleep(Http.backoffMs_(attempt, response));
        continue;
      }

      const body = Http.redact(response.getContentText().slice(0, 300));
      const error = new Error(label + ' failed with HTTP ' + code + ': ' + body);
      error.httpStatus = code;
      throw error;
    }
  },

  /** Builds "base?key=value&..." with proper encoding. Skips empty values. */
  buildUrl(base, params) {
    const parts = [];
    Object.keys(params).forEach(function (key) {
      const value = params[key];
      if (value === undefined || value === null || value === '') return;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
    });
    return parts.length ? base + '?' + parts.join('&') : base;
  },

  /** Hides API keys in any text (URLs inside error messages, response bodies). */
  redact(text) {
    return String(text)
      .replace(/(api[_-]?key=)[^&\s"']+/gi, '$1***')
      .replace(/(key=)[A-Za-z0-9_\-]{16,}/g, '$1***');
  },

  backoffMs_(attempt, response) {
    if (response) {
      const headers = response.getHeaders() || {};
      const retryAfter = Number(headers['Retry-After'] || headers['retry-after']);
      if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter, 30) * 1000;
    }
    // 1s, 2s, 4s ... capped at 8s, plus a little randomness
    return Math.min(1000 * Math.pow(2, attempt - 1), 8000) + Math.floor(Math.random() * 250);
  },

  throttle_(minIntervalMs) {
    if (!minIntervalMs) return;
    const wait = Http.lastCallMs_ + minIntervalMs - Date.now();
    if (wait > 0) Utilities.sleep(wait);
    Http.lastCallMs_ = Date.now();
  },
};
