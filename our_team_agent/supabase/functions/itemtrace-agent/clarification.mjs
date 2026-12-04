export const CORRECTION_FIELDS = ['item_type','description','location','occurred_on','occurred_at'];
const VALID_CATEGORIES = new Set(['bags','electronics','keys','cards','wallets','clothing','other']);

export function permittedCorrectionFields(input = {}, current = {}) {
  const fields = {};
  for (const name of CORRECTION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, name)) fields[name] = typeof input[name] === 'string' ? input[name].trim() : '';
    else fields[name] = String(current[name] || '').trim();
  }
  return fields;
}

export function correctionReport(current, input = {}) {
  const fields = permittedCorrectionFields(input, current);
  const category = String(current.category || '').trim().toLowerCase();
  return {
    ...current,
    ...fields,
    // Category is derived again when a correction is resumed. Ignore a legacy
    // free-text category so Bella's current validator does not reject the
    // otherwise permitted correction fields.
    category: VALID_CATEGORIES.has(category) ? category : '',
    report_type: String(current.report_type || '').trim().toLowerCase(),
    contact_method: String(current.contact_method || 'email').trim().toLowerCase(),
    contact_value: String(current.contact_value || '').trim().toLowerCase(),
  };
}

export function isActiveClarification(reportStatus, review, exception) {
  return reportStatus === 'needs_review'
    && review?.status === 'needs_clarification'
    && exception?.source_task === 'T5'
    && exception?.status === 'pending';
}

export function latestActiveClarificationCases(cases = [], reports = [], exceptions = []) {
  const reportsById = Object.fromEntries(reports.map(report => [report.id, report]));
  const exceptionsByReport = Object.fromEntries(exceptions.map(exception => [exception.report_id, exception]));
  const latest = new Map();
  for (const review of cases) {
    if (!isActiveClarification(reportsById[review.report_id]?.status, review, exceptionsByReport[review.report_id])) continue;
    const previous = latest.get(review.report_id);
    if (!previous || String(review.decided_at || '') > String(previous.decided_at || '')) latest.set(review.report_id, review);
  }
  return [...latest.values()];
}

export function correctionResponseFields(report) {
  return Object.fromEntries(CORRECTION_FIELDS.map(name => [name, String(report?.[name] || '').trim()]));
}
