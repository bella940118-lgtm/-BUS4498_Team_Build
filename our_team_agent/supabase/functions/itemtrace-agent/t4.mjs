// The API deployment bundle cannot include static files, so sync embeds their exact text.
import { skillText, rulesText } from './t4-skill/bundled.mjs';

export async function scoreCandidate(newReport, candidate, modelAssessment = null) {
  // Read the synced skill text and parse its rules before every candidate score.
  const skill = skillText;
  if (!skill.includes('Before **each** candidate score')) throw new Error('T4 skill contract unavailable');
  const rules = JSON.parse(rulesText);
  if (!rules.version || !rules.weights) throw new Error('T4 scoring rules unavailable');
  const left = newReport.standardized;
  const evidence = [];
  const contradictions = [];
  const unknowns = [];
  let score = 0;
  if (left.category === candidate.category) { score += rules.weights.category; evidence.push(`Same category: ${left.category}`); }
  else contradictions.push(`Different categories: ${left.category} / ${candidate.category}`);
  const tokens = value => new Set((String(value || '').toLowerCase().match(/[a-z]+/g) || [])
    .filter(x => x.length > 2 && !rules.description_stop_words.includes(x)));
  const a = tokens(left.normalized_description), b = tokens(candidate.description);
  const shared = [...a].filter(x => b.has(x));
  const colours = (left.colours || []).filter(x => (candidate.colours || []).includes(x));
  const descriptive = [...new Set([...shared,...colours])];
  if (descriptive.length) { score += rules.weights.description; evidence.push(`Shared description: ${descriptive.join(', ')}`); }
  else if (modelAssessment?.supported === true) {
    const leftPhrase = String(modelAssessment.new_phrase || '').trim();
    const rightPhrase = String(modelAssessment.candidate_phrase || '').trim();
    const meaningful = phrase => phrase.replace(/[^a-z0-9]/gi,'').length >= 3 && !rules.description_stop_words.includes(phrase.toLowerCase());
    if (meaningful(leftPhrase) && meaningful(rightPhrase) && String(left.normalized_description).toLowerCase().includes(leftPhrase.toLowerCase())
      && String(candidate.description).toLowerCase().includes(rightPhrase.toLowerCase())) {
      score += rules.weights.description;
      evidence.push(`Model-checked wording: “${leftPhrase}” / “${rightPhrase}”`);
    } else unknowns.push('Model wording was not grounded in both supplied descriptions');
  } else unknowns.push('No supporting descriptive characteristic');
  const tags = left.tags || [], candidateTags = candidate.tags || [];
  const norm = value => String(value || '').trim().toLowerCase().replace(/\s+/g,' ');
  const matches = (kinds) => {
    const rightByValue = new Map(candidateTags.filter(tag => kinds.includes(tag.kind) || tag.kind==='user').map(tag => [norm(tag.value),tag]));
    return tags.filter(tag => kinds.includes(tag.kind) || tag.kind==='user')
      .map(tag => [tag,rightByValue.get(norm(tag.value))]).filter(([tag,other]) => other && norm(tag.value)
        && (kinds.includes(tag.kind) || kinds.includes(other.kind)));
  };
  const categoryMatches=matches(['category']);
  const colorMatches=matches(['color']);
  const featureMatches=matches(['shape_style','distinctive_feature','brand_model']);
  if (colorMatches.length || featureMatches.length) {
    const missing=unknowns.indexOf('No supporting descriptive characteristic');
    if (missing>=0) unknowns.splice(missing,1);
  }
  for (const [kind,overlap,weight] of [['category',categoryMatches,rules.tag_weights?.category],['color',colorMatches,rules.tag_weights?.color],['feature',featureMatches,rules.tag_weights?.feature]]) {
    if (overlap.length && Number.isFinite(weight)) {
      score+=weight;
      evidence.push(`Matched tag ${kind}: ${[...new Set(overlap.map(([a,b])=>`${norm(a.value)} (${a.source}/${b.source})`))].join(', ')}`);
    }
  }
  const place = x => String(x || '').trim().toLowerCase().replace(/\s+/g,' ');
  if (place(left.location) && place(candidate.location)) {
    if (place(left.location) === place(candidate.location)) { score += rules.weights.location; evidence.push(`Same location: ${left.location}`); }
    else unknowns.push('Locations differ; proximity is unverified');
  } else unknowns.push('Location missing');
  if (left.occurred_on && candidate.occurred_on) {
    const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
    const leftDay = day(left.occurred_on), rightDay = day(candidate.occurred_on);
    if (!Number.isFinite(leftDay) || !Number.isFinite(rightDay)) unknowns.push('Date unavailable for comparison');
    else if ((candidate.report_type === 'found' && candidate.occurred_on < left.occurred_on)
      || (left.report_type === 'found' && left.occurred_on < candidate.occurred_on)) contradictions.push('Found date precedes lost date');
    else {
      const gap = Math.abs(leftDay - rightDay) / 86400000;
      if (gap <= rules.date_proximity.window_days) {
        score += rules.weights.date * (1 - (1 - rules.date_proximity.minimum_credit_fraction) * gap / rules.date_proximity.window_days);
        evidence.push(gap === 0 ? `Same date: ${left.occurred_on}` : `Dates ${gap} day${gap === 1 ? '' : 's'} apart (within ${rules.date_proximity.window_days}-day window)`);
      } else unknowns.push(`Dates differ by ${gap} days; timing needs review`);
    }
  } else unknowns.push('Date missing');
  const hasDescription = evidence.some(x => x.startsWith('Shared description:') || x.startsWith('Model-checked wording:') || x.startsWith('Matched tag color:') || x.startsWith('Matched tag feature:'));
  return { report_id:candidate.report_id, score:Number(Math.min(1,score).toFixed(3)), plausible:left.category===candidate.category && hasDescription && contradictions.length===0,
    evidence, contradictions, unknowns, model_assessment:modelAssessment,
    rule_version:tags.length && candidateTags.length ? rules.version : rules.legacy_version || rules.version };
}

export async function analyzeCandidates(record, threshold, assessAmbiguous = null) {
  if (record.retrieval?.query_status !== 'succeeded' || !Array.isArray(record.retrieval.candidates)) throw new Error('T3 retrieval unavailable');
  if (!record.standardized || record.retrieval.candidates.length > 10) throw new Error('T4 inputs unavailable');
  const candidates = record.retrieval.candidates;
  if (candidates.some(x => !['lost','found'].includes(x.report_type) || x.report_type===record.standardized.report_type)) throw new Error('T3 candidate type invalid');
  const initial = [];
  for (const candidate of candidates) initial.push(await scoreCandidate(record,candidate));
  const ambiguous = candidates.filter((candidate,i) => initial[i].evidence.every(x => !x.startsWith('Shared description:') && !x.startsWith('Matched tag color:') && !x.startsWith('Matched tag feature:'))
    && initial[i].contradictions.length===0 && candidate.description && record.standardized.normalized_description);
  let assessments = {};
  if (ambiguous.length) {
    if (!assessAmbiguous) throw new Error('Ambiguous descriptions need model review');
    assessments = await assessAmbiguous(record.standardized.normalized_description, ambiguous);
  }
  const scores = [];
  for (const candidate of candidates) scores.push(await scoreCandidate(record,candidate,assessments[candidate.report_id] || null));
  scores.sort((a,b) => Number(b.plausible)-Number(a.plausible) || b.score-a.score || b.evidence.length-a.evidence.length || a.report_id.localeCompare(b.report_id));
  const top = scores.find(x => x.plausible && x.score>=threshold) || null;
  return { scores, top_candidate_id:top?.report_id || null,
    rule_version:scores.find(x=>x.rule_version===JSON.parse(rulesText).version)?.rule_version || scores[0]?.rule_version || null,
    status:top ? 'awaiting_review' : 'no_match_found', model_used:ambiguous.length>0 };
}
