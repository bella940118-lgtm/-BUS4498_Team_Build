import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCandidate, analyzeCandidates } from '../supabase/functions/itemtrace-agent/t4.mjs';

const left={standardized:{report_type:'found',category:'bags',normalized_description:'carryall',location:'Student Union',occurred_on:'2026-12-03',colours:[],
  tags:[{source:'ai',kind:'category',value:'bag'},{source:'ai',kind:'color',value:'red'},{source:'ai',kind:'distinctive_feature',value:'blue zipper'}]}};
const candidate={report_id:'00000000-0000-4000-8000-000000000002',report_type:'lost',category:'bags',description:'satchel',location:'Student Union',occurred_on:'2026-12-03',colours:[],
  tags:[{source:'user',kind:'user',value:'red'},{source:'ai',kind:'category',value:'bag'},{source:'ai',kind:'distinctive_feature',value:'blue zipper'}]};

test('photo tag overlap adds named evidence but only queues a case for reviewer', async () => {
  const result=await analyzeCandidates({...left,retrieval:{query_status:'succeeded',candidates:[candidate]}},0.3);
  assert.equal(result.status,'awaiting_review');
  assert.equal(result.top_candidate_id,candidate.report_id);
  assert.equal(result.scores[0].plausible,true);
  assert.ok(result.scores[0].evidence.some(x=>x.includes('Matched tag category: bag')));
  assert.ok(result.scores[0].evidence.some(x=>x.includes('Matched tag color: red (ai/user)')));
  assert.ok(result.scores[0].evidence.some(x=>x.includes('Matched tag feature: blue zipper')));
  assert.ok(result.scores[0].score<=1);
  assert.ok(!result.scores[0].unknowns.includes('No supporting descriptive characteristic'));
  assert.equal(result.model_used,false);
});

test('category tag alone is not descriptive support and no-tag scores stay unchanged', async () => {
  const onlyCategory=await scoreCandidate({...left,standardized:{...left.standardized,tags:left.standardized.tags.slice(0,1)}},
    {...candidate,tags:candidate.tags.filter(tag=>tag.kind==='category')});
  assert.equal(onlyCategory.plausible,false);
  const noTags=await scoreCandidate({...left,standardized:{...left.standardized,tags:[]}},
    {...candidate,tags:[],description:'carryall'});
  assert.equal(noTags.score,1);
  assert.equal(noTags.plausible,true);
});
