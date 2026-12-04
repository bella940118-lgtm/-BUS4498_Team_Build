import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeCandidates } from '../supabase/functions/itemtrace-agent/t4.mjs';
import { skillText, rulesText } from '../supabase/functions/itemtrace-agent/t4-skill/bundled.mjs';

const standard = { report_type:'lost', category:'bags', normalized_description:'black backpack with a red zipper', colours:['black','red'], location:'Library entrance', occurred_on:'2026-12-01' };
const candidate = { report_id:'00000000-0000-4000-8000-000000000002', report_type:'found', category:'bags', description:'black bag with red zipper', colours:['black','red'], location:'Library entrance', occurred_on:'2026-12-01' };

test('Edge T4 reads the bundled skill and ranks grounded evidence', async () => {
  const result = await analyzeCandidates({standardized:standard,retrieval:{query_status:'succeeded',candidates:[candidate]}},0.3);
  assert.equal(result.status,'awaiting_review');
  assert.equal(result.top_candidate_id,candidate.report_id);
  assert.equal(result.scores[0].score,1);
  assert.equal(result.model_used,false);
});

test('Edge T4 scores Other lost and found reports by the existing rules', async () => {
  const lost={...standard,category:'other',normalized_description:'Blue cotton tote with sun patch',colours:['blue']};
  const found={...candidate,category:'other',description:'Blue cotton tote with sun patch',colours:['blue']};
  const result=await analyzeCandidates({standardized:lost,retrieval:{query_status:'succeeded',candidates:[found]}},0.3);
  assert.equal(result.status,'awaiting_review');
  assert.equal(result.top_candidate_id,found.report_id);
  assert.equal(result.model_used,false);
});

test('interior location details never change building-level match scoring', async () => {
  const baseline=await analyzeCandidates({standardized:standard,retrieval:{query_status:'succeeded',candidates:[candidate]}},0.3);
  const withDetails=await analyzeCandidates({standardized:{...standard,location_details:'Room 204'},
    retrieval:{query_status:'succeeded',candidates:[{...candidate,location_details:'near the restrooms'}]}},0.3);
  assert.equal(withDetails.scores[0].score,baseline.scores[0].score);
  assert.deepEqual(withDetails.scores[0].unknowns,baseline.scores[0].unknowns);
});

test('Edge T4 grants a one-day gap near-full credit without a timing unknown', async () => {
  const lost={...standard,category:'other',normalized_description:'Blue canvas tote bag with yellow sun patch',
    colours:['blue'],location:'Kennedy Library',occurred_on:'2026-12-02'};
  const found={...candidate,category:'other',description:'Blue canvas tote bag with yellow sun patch',
    colours:['blue'],location:'Kennedy Library',occurred_on:'2026-12-03'};
  const result=await analyzeCandidates({standardized:lost,retrieval:{query_status:'succeeded',candidates:[found]}},0.3);
  assert.equal(result.scores[0].score,0.997);
  assert.ok(result.scores[0].evidence.some(item=>item.includes('Dates 1 day apart')));
  assert.ok(!result.scores[0].unknowns.some(item=>item.includes('timing needs review')));
});
test('Edge T4 accepts only model evidence quoted from both descriptions', async () => {
  const ambiguous = {...candidate,description:'dark satchel with a crimson fastener',colours:[]};
  const input = {standardized:{...standard,normalized_description:'black backpack with red clasp',colours:[]},retrieval:{query_status:'succeeded',candidates:[ambiguous]}};
  const unsupported = await analyzeCandidates(input,0.3,async () => ({[candidate.report_id]:{supported:true,new_phrase:'invented',candidate_phrase:'fastener',explanation:'unsupported'}}));
  assert.equal(unsupported.status,'no_match_found');
  const supported = await analyzeCandidates(input,0.3,async () => ({[candidate.report_id]:{supported:true,new_phrase:'red clasp',candidate_phrase:'crimson fastener',explanation:'possible wording match'}}));
  assert.equal(supported.status,'awaiting_review');
  assert.equal(supported.scores[0].score,0.25+0.35+0.20+0.20);
});

test('Edge bundle copy matches the canonical T4 skill and rules', async () => {
  const files = [
    ['../agent/skills/itemtrace-t4-matching/SKILL.md','../supabase/functions/itemtrace-agent/t4-skill/SKILL.md'],
    ['../agent/skills/itemtrace-t4-matching/references/scoring-rules.json','../supabase/functions/itemtrace-agent/t4-skill/scoring-rules.json'],
  ];
  for (const [source,bundled] of files) assert.equal(await readFile(new URL(source,import.meta.url),'utf8'),await readFile(new URL(bundled,import.meta.url),'utf8'));
  assert.equal(skillText,await readFile(new URL(files[0][0],import.meta.url),'utf8'));
  assert.equal(rulesText,await readFile(new URL(files[1][0],import.meta.url),'utf8'));
});
