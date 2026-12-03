import test from 'node:test';
import assert from 'node:assert/strict';
import { standardizeReport, retrieveCandidates, processG2 } from '../shared/processing.mjs';
import { createDemoService } from '../shared/demo-service.mjs';

const report = { report_type:'lost', item_type:' BackPack ', description:'  Blue   canvas bag ', location:' Library ', occurred_on:'2026-12-01', occurred_at:'12:00', contact_method:'email', contact_value:'a@example.edu' };

test('standardization preserves original values and flags unknown attributes', () => {
  const normalized = standardizeReport(report);
  assert.equal(normalized.category, 'bags');
  assert.deepEqual(normalized.colours, ['blue']);
  assert.equal(normalized.original.item_type, ' BackPack ');
  assert.equal(standardizeReport({ ...report, item_type:'Umbrella', description:'Plain item' }).uncertainty.category_unmapped, true);
});

test('candidate retrieval is opposite-type, oldest-first, limited, and omits contacts', () => {
  const newRecord = { report_id:'new', standardized:standardizeReport(report) };
  const stored = Array.from({ length: 12 }, (_, i) => ({ report_id:`C${i}`, status:'waiting_matching', created_at:`2026-12-${String(i+1).padStart(2,'0')}T00:00:00Z`, standardized:standardizeReport({ ...report, report_type:'found' }), contact_value:'private@example.edu' }));
  stored.push({ report_id:'wrong', status:'waiting_matching', created_at:'2026-11-01T00:00:00Z', standardized:standardizeReport(report) });
  const result = retrieveCandidates(newRecord, stored);
  assert.equal(result.result_count, 10);
  assert.equal(result.candidates[0].report_id, 'C0');
  assert.equal(result.candidates[9].report_id, 'C9');
  assert.equal(JSON.stringify(result).includes('private@example.edu'), false);
});

test('pause saves a report without standardization, then resumes pending work', () => {
  const demo = createDemoService();
  demo.changeSetting('paused', true, 'Reviewer pause');
  const saved = demo.submit(report, 'pause-case');
  assert.equal(saved.status, 'waiting_paused');
  assert.equal(saved.standardized, null);
  demo.changeSetting('paused', false, 'Reviewer resume');
  assert.equal(demo.submit(report, 'pause-case').status, 'waiting_matching');
  assert.equal(demo.settings().log.length, 2);
});

test('matching switch off holds search; on gives verified no-candidate result', () => {
  const demo = createDemoService();
  assert.equal(demo.submit(report, 'solo').status, 'waiting_matching');
  demo.changeSetting('matching_enabled', true, 'Enable synthetic matching');
  assert.equal(demo.submit(report, 'solo').status, 'no_match_found');
});

test('reviewer candidate limit is bounded and changes require a reason', () => {
  const demo = createDemoService();
  assert.throws(() => demo.changeSetting('candidate_limit', 11, 'too high'), /Invalid/);
  assert.throws(() => demo.changeSetting('candidate_limit', 5, ''), /reason/);
  demo.changeSetting('candidate_limit', 5, 'Reviewer narrowed search');
  assert.equal(demo.settings().candidate_limit, 5);
});
