/**
 * LeadScoring.js
 * ---------------------------------------------------------------
 * Gives each NO_WEBSITE_FOUND business a priority: HIGH, MEDIUM or LOW.
 * Website status is the main requirement: other businesses get no priority.
 *
 * Rules are checked top to bottom; the first rule a business meets wins.
 * Default rules (from your spec):
 *   HIGH   : valid phone AND email
 *   MEDIUM : valid phone, no email
 *   LOW    : anything else (contact incomplete)
 *
 * To change them without editing code, add a Script Property
 * LEAD_SCORING_RULES with JSON like:
 *   [{"priority":"HIGH","requirePhone":true,"requireEmail":true},
 *    {"priority":"MEDIUM","requirePhone":true},
 *    {"priority":"MEDIUM","requireEmail":true,"requireSocial":true},
 *    {"priority":"LOW"}]
 * Allowed keys: priority, requirePhone, requireEmail, requireSocial.
 */

const DEFAULT_SCORING_RULES = [
  { priority: 'HIGH', requirePhone: true, requireEmail: true },
  { priority: 'MEDIUM', requirePhone: true },
  { priority: 'LOW' },
];

const LeadScoring = {
  rules() {
    const custom = Settings.get(CONFIG.PROPS.LEAD_SCORING_RULES);
    if (!custom) return DEFAULT_SCORING_RULES;
    try {
      const rules = JSON.parse(custom);
      const valid = Array.isArray(rules) && rules.length > 0 && rules.every(function (r) {
        return r && ['HIGH', 'MEDIUM', 'LOW'].indexOf(r.priority) !== -1;
      });
      if (valid) return rules;
    } catch (e) {
      // fall through to defaults
    }
    console.warn('LEAD_SCORING_RULES is not valid JSON rules; using the default rules.');
    return DEFAULT_SCORING_RULES;
  },

  /**
   * business needs: website_status, phone_valid, email_valid, social_links.
   * Returns 'HIGH' | 'MEDIUM' | 'LOW', or '' when the business is not a lead.
   */
  score(business) {
    if (business.website_status !== CONFIG.WEBSITE_STATUS.NONE) return '';
    const hasSocial = Array.isArray(business.social_links)
      ? business.social_links.length > 0
      : Boolean(Util.str(business.social_links));
    const rules = LeadScoring.rules();
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule.requirePhone && !business.phone_valid) continue;
      if (rule.requireEmail && !business.email_valid) continue;
      if (rule.requireSocial && !hasSocial) continue;
      return rule.priority;
    }
    return CONFIG.LEAD_PRIORITY.LOW;
  },

  /**
   * Re-scores a row from the Qualified Leads sheet (e.g. after you type in a
   * phone number found with the "Find contact" link).
   * Returns { phone, email, lead_priority } with cleaned values.
   */
  rescoreRow(row) {
    const phone = BusinessDataProcessor.normalizePhone(row.phone, row.country);
    const email = BusinessDataProcessor.normalizeEmail(row.email);
    const priority = LeadScoring.score({
      website_status: Util.str(row.website_status),
      phone_valid: phone.valid,
      email_valid: email.valid,
      social_links: row.social_links,
    });
    return {
      phone: phone.valid ? phone.formatted : Util.str(row.phone),
      email: email.valid ? email.value : Util.str(row.email),
      lead_priority: priority,
    };
  },
};
