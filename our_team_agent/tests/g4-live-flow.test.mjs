import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('recorded production photo flow reaches human-reviewed claimed status', async () => {
  const results=JSON.parse(await readFile(new URL('../demo-seed-results.json',import.meta.url),'utf8'));
  const {step1,step2,step3,step4}=results.g4;
  assert.ok(step1.with_photo.photo_url.startsWith('itemtrace-photos/'));
  assert.equal(step1.without_photo.photo_url,null);
  assert.ok(step2.new_model_calls.some(call=>call.task==='photo_tags'&&call.report_id===step2.report_id));
  assert.ok(step2.tags.some(tag=>tag.source==='user'));
  assert.ok(step2.tags.some(tag=>tag.source==='ai'));
  assert.equal(step3.status,'awaiting_review');
  assert.equal(step3.scores[0].candidate_id,step2.report_id);
  assert.ok(step3.scores[0].evidence.some(value=>value.startsWith('Matched tag color:')));
  assert.equal(step3.cases[0].status,'pending');
  assert.equal(step4.report_id,step3.report_id);
  assert.equal(step4.status,'claimed');
  assert.equal(step4.identity_checked_in_person,true);
  assert.equal(step4.no_confirmation_status,400);
  assert.equal(step4.duplicate_status,409);
  assert.deepEqual(step4.status_history.slice(-2),['awaiting_notification','claimed']);
});
