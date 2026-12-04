// Fixed, builder-owned G2 rules. Unrecognized values remain visible and uncertain.
const CATEGORY_ALIASES = new Map([
  ['bag', 'bags'], ['backpack', 'bags'], ['purse', 'bags'], ['handbag', 'bags'],
  ['phone', 'electronics'], ['cell phone', 'electronics'], ['laptop', 'electronics'], ['tablet', 'electronics'],
  ['keys', 'keys'], ['key', 'keys'], ['wallet', 'wallets'], ['id card', 'cards'], ['student id', 'cards'],
  ['jacket', 'clothing'], ['coat', 'clothing'], ['sweater', 'clothing'],
]);
const COLOURS = new Map([['gray','grey'],['grey','grey'],['red','red'],['orange','orange'],['yellow','yellow'],['green','green'],['blue','blue'],['purple','purple'],['pink','pink'],['brown','brown'],['black','black'],['white','white'],['silver','silver'],['gold','gold']]);
export const G2_RULES = Object.freeze({ categoryAliases: CATEGORY_ALIASES, colours: COLOURS, candidateLimit: 10 });

export function standardizeReport(report) {
  const original = { ...report };
  const type = String(report.item_type || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const category = report.category || CATEGORY_ALIASES.get(type) || type;
  const description = String(report.description || '').trim().replace(/\s+/g, ' ');
  const tokens = description.toLowerCase().match(/[a-z]+/g) || [];
  const colours = [...new Set(tokens.map(x => COLOURS.get(x)).filter(Boolean))];
  return {
    original,
    report_type: report.report_type,
    category,
    normalized_description: description,
    location: String(report.location || '').trim().replace(/\s+/g, ' '),
    occurred_on: report.occurred_on,
    occurred_at: report.occurred_at,
    colours,
    uncertainty: {
      category_unmapped: !report.category && !CATEGORY_ALIASES.has(type),
      colour_not_stated: colours.length === 0,
    },
  };
}

export function retrieveCandidates(newReport, storedReports, limit = G2_RULES.candidateLimit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('Candidate limit must be 1–10');
  const candidates = storedReports
    .filter(x => x.report_id !== newReport.report_id && x.status !== 'needs_review' && x.status !== 'closed')
    .filter(x => x.standardized && x.standardized.report_type !== newReport.standardized.report_type)
    .filter(x => x.standardized.category === newReport.standardized.category)
    .sort((a,b) => a.created_at.localeCompare(b.created_at) || a.report_id.localeCompare(b.report_id))
    .slice(0, limit)
    .map(x => ({ report_id: x.report_id, report_type: x.standardized.report_type, category: x.standardized.category,
      description: x.standardized.normalized_description, location: x.standardized.location,
      occurred_on: x.standardized.occurred_on, occurred_at: x.standardized.occurred_at,
      colours: x.standardized.colours, retrieval_basis: 'Opposite type, same standard category, oldest first',
      missing_comparison_fields: ['description','location','occurred_on','occurred_at'].filter(k => !x.standardized[k]) }));
  return { query_status: 'succeeded', result_count: candidates.length, candidates };
}

export function processG2(record, storedReports, settings) {
  if (record.validation_status !== 'valid') return { status: 'needs_review', standardized: null, retrieval: null };
  if (settings.paused) return { status: 'waiting_paused', standardized: null, retrieval: null };
  const standardized = standardizeReport(record.report);
  if (!settings.matching_enabled) return { status: 'waiting_matching', standardized, retrieval: null };
  const retrieval = retrieveCandidates({ ...record, standardized }, storedReports, settings.candidate_limit || 10);
  return { status: retrieval.result_count === 0 ? 'no_match_found' : 'awaiting_analysis', standardized, retrieval };
}
