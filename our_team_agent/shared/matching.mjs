import { readFile } from 'node:fs/promises';

const skill = new URL('../agent/skills/itemtrace-t4-matching/SKILL.md', import.meta.url);
const ruleFile = new URL('../agent/skills/itemtrace-t4-matching/references/scoring-rules.json', import.meta.url);

export async function scoreCandidate(newReport, candidate) {
  // Read on every score so a builder's rule edit takes effect on the next candidate.
  const [instructions, rulesText] = await Promise.all([readFile(skill, 'utf8'), readFile(ruleFile, 'utf8')]);
  if (!instructions.includes('Before **each** candidate score')) throw new Error('T4 skill contract unavailable');
  const rules = JSON.parse(rulesText);
  if (!rules.version || !rules.weights || !Number.isFinite(rules.minimum_review_score)) throw new Error('Invalid T4 scoring rules');
  const left = newReport.standardized;
  const right = candidate;
  const evidence = [];
  const contradictions = [];
  const unknowns = [];
  let score = 0;
  if (left.category === right.category) { score += rules.weights.category; evidence.push(`Same category: ${left.category}`); }
  else contradictions.push(`Different categories: ${left.category} / ${right.category}`);
  const words = value => new Set((String(value || '').toLowerCase().match(/[a-z]+/g) || []).filter(x => x.length > 2 && !rules.description_stop_words.includes(x)));
  const leftWords = words(left.normalized_description);
  const rightWords = words(right.description);
  const shared = [...leftWords].filter(x => rightWords.has(x));
  const sharedColours = (left.colours || []).filter(x => (right.colours || []).includes(x));
  const descriptive = [...new Set([...shared, ...sharedColours])];
  if (descriptive.length) { score += rules.weights.description; evidence.push(`Shared description: ${descriptive.join(', ')}`); }
  else unknowns.push('No supporting descriptive characteristic');
  const location = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (location(left.location) && location(right.location)) {
    if (location(left.location) === location(right.location)) { score += rules.weights.location; evidence.push(`Same location: ${left.location}`); }
    else unknowns.push('Locations differ; proximity is unverified');
  } else unknowns.push('Location missing');
  if (left.occurred_on && right.occurred_on) {
    const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
    const leftDay = day(left.occurred_on), rightDay = day(right.occurred_on);
    if (!Number.isFinite(leftDay) || !Number.isFinite(rightDay)) unknowns.push('Date unavailable for comparison');
    else if (right.report_type === 'found' && right.occurred_on < left.occurred_on || left.report_type === 'found' && left.occurred_on < right.occurred_on) contradictions.push('Found date precedes lost date');
    else {
      const gap = Math.abs(leftDay - rightDay) / 86400000;
      if (gap <= rules.date_proximity.window_days) {
        score += rules.weights.date * (1 - (1 - rules.date_proximity.minimum_credit_fraction) * gap / rules.date_proximity.window_days);
        evidence.push(gap === 0 ? `Same date: ${left.occurred_on}` : `Dates ${gap} day${gap === 1 ? '' : 's'} apart (within ${rules.date_proximity.window_days}-day window)`);
      } else unknowns.push(`Dates differ by ${gap} days; timing needs review`);
    }
  } else unknowns.push('Date missing');
  const plausible = left.category === right.category && descriptive.length > 0 && contradictions.length === 0;
  return { report_id:right.report_id, score:Number(score.toFixed(3)), plausible, evidence, contradictions, unknowns, rule_version:rules.legacy_version || rules.version };
}

export async function rankCandidates(record) {
  if (record.retrieval?.query_status !== 'succeeded') throw new Error('T3 retrieval has not succeeded');
  if (!record.standardized?.report_type || !['lost','found'].includes(record.standardized.report_type)) throw new Error('New report type is unavailable');
  if (record.retrieval.candidates.some(candidate => candidate.report_type === record.standardized.report_type || !['lost','found'].includes(candidate.report_type))) throw new Error('T3 supplied a non-opposite candidate');
  const scored = [];
  for (const candidate of record.retrieval.candidates) scored.push(await scoreCandidate(record, candidate));
  scored.sort((a,b) => Number(b.plausible) - Number(a.plausible) || b.score - a.score || b.evidence.length - a.evidence.length || a.report_id.localeCompare(b.report_id));
  const threshold = JSON.parse(await readFile(ruleFile, 'utf8')).minimum_review_score;
  const strongest = scored.find(x => x.plausible && x.score >= threshold) || null;
  return { status: strongest ? 'awaiting_review' : 'no_plausible_match', ranked:scored, strongest_report_id:strongest?.report_id || null, next:strongest ? 'T5' : 'complete', threshold };
}
