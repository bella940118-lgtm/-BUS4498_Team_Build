export const REPORT_TYPES = ['lost', 'found'];
export const CONTACT_METHODS = ['email'];

const clean = (value) => typeof value === 'string' ? value.trim() : '';

export function validateReport(input) {
  const report = {
    report_type: clean(input?.report_type).toLowerCase(),
    category: clean(input?.category).toLowerCase(),
    item_type: clean(input?.item_type),
    description: clean(input?.description),
    location: clean(input?.location),
    location_details: clean(input?.location_details),
    occurred_on: clean(input?.occurred_on),
    occurred_at: clean(input?.occurred_at),
    contact_method: clean(input?.contact_method).toLowerCase(),
    contact_value: clean(input?.contact_value).toLowerCase(),
  };
  const errors = {};
  for (const field of ['report_type', 'item_type', 'description', 'location', 'occurred_on', 'occurred_at', 'contact_method', 'contact_value']) {
    if (!report[field]) errors[field] = 'Required';
  }
  if (report.report_type && !REPORT_TYPES.includes(report.report_type)) errors.report_type = 'Choose lost or found';
  if (report.category && !['bags','electronics','keys','cards','wallets','clothing','other'].includes(report.category)) errors.category = 'Choose a listed category';
  if (report.item_type.length > 120) errors.item_type = 'Use 120 characters or fewer';
  if (report.description.length > 2000) errors.description = 'Use 2000 characters or fewer';
  if (report.location.length > 240) errors.location = 'Use 240 characters or fewer';
  if (report.location_details.length > 240) errors.location_details = 'Use 240 characters or fewer';
  if (report.occurred_on) {
    const date = new Date(`${report.occurred_on}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(report.occurred_on) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== report.occurred_on) errors.occurred_on = 'Enter a real date as YYYY-MM-DD';
  }
  if (report.occurred_at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(report.occurred_at)) errors.occurred_at = 'Enter a 24-hour time as HH:MM';
  if (report.contact_method && !CONTACT_METHODS.includes(report.contact_method)) errors.contact_method = 'Email is the supported contact method';
  if (report.contact_value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(report.contact_value)) errors.contact_value = 'Enter a valid email address';
  return { status: Object.keys(errors).length ? 'needs_review' : 'valid', checked_fields: Object.keys(report), errors, report };
}
