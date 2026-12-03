import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCandidate, rankCandidates } from '../shared/matching.mjs';

const newReport = { standardized:{ report_type:'lost', category:'bags', normalized_description:'Black backpack with red zipper', colours:['black','red'], location:'Library entrance', occurred_on:'2026-12-01' } };
const candidate = { report_id:'DEMO-002', report_type:'found', category:'bags', description:'Black bag with a red zipper', colours:['black','red'], location:'Library entrance', occurred_on:'2026-12-01' };

test('T4 ranks supported candidate and exposes evidence', async () => {
  const result = await rankCandidates({ ...newReport, retrieval:{ query_status:'succeeded', candidates:[candidate] } });
  assert.equal(result.strongest_report_id, 'DEMO-002');
  assert.equal(result.ranked[0].score, 1);
  assert.ok(result.ranked[0].evidence.some(x => x.includes('Shared description')));
});

test('T4 gates category-only and impossible date matches', async () => {
  const categoryOnly = await scoreCandidate(newReport, { ...candidate, description:'Unspecified object', colours:[] });
  assert.equal(categoryOnly.plausible, false);
  const impossibleDate = await scoreCandidate(newReport, { ...candidate, occurred_on:'2026-11-30' });
  assert.equal(impossibleDate.plausible, false);
  assert.match(impossibleDate.contradictions.join(' '), /precedes/);
});

test('T4 rejects a candidate from the same report type', async () => {
  await assert.rejects(rankCandidates({ ...newReport, retrieval:{ query_status:'succeeded', candidates:[{ ...candidate, report_type:'lost' }] } }), /non-opposite/);
});
