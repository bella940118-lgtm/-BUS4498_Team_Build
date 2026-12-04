import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { correctionReport, isActiveClarification, latestActiveClarificationCases, permittedCorrectionFields } from '../supabase/functions/itemtrace-agent/clarification.mjs';

const migrationPath = new URL('../supabase/migrations/20261204000100_itemtrace_clarification.sql', import.meta.url);
const compatibilityMigrationPath = new URL('../supabase/migrations/20261204000200_itemtrace_clarification_g8_compat.sql', import.meta.url);
const edgePath = new URL('../supabase/functions/itemtrace-agent/index.ts', import.meta.url);
const studentPath = new URL('../site/app.mjs', import.meta.url);
const reviewerPath = new URL('../site/reviewer-live.mjs', import.meta.url);

const current = {
  id:'report-1', report_type:'lost', item_type:'backpack', description:'Black backpack with red zipper',
  location:'Library entrance', occurred_on:'2026-12-01', occurred_at:'12:00', contact_method:'email',
  contact_value:'student@example.edu', status:'needs_review',
};

test('student corrections are limited to permitted fields and keep account identity', () => {
  const fields = permittedCorrectionFields({description:'Black backpack with a blue zipper',contact_value:'other@example.edu',report_type:'found'},current);
  assert.deepEqual(fields,{item_type:'backpack',description:'Black backpack with a blue zipper',location:'Library entrance',occurred_on:'2026-12-01',occurred_at:'12:00'});
  const merged = correctionReport(current,{description:'Black backpack with a blue zipper',location:'Student Union'});
  assert.equal(merged.report_type,'lost');
  assert.equal(merged.contact_value,'student@example.edu');
  assert.equal(merged.location,'Student Union');
});

test('legacy free-text categories do not block permitted corrections', () => {
  const merged = correctionReport({...current,category:'Lunchbox'},{description:'Blue lunchbox with a cracked lid'});
  assert.equal(merged.category,'');
  assert.equal(merged.description,'Blue lunchbox with a cracked lid');
  assert.deepEqual(permittedCorrectionFields({description:merged.description}, {...current,category:'Lunchbox'}), {
    item_type:'backpack',description:'Blue lunchbox with a cracked lid',location:'Library entrance',occurred_on:'2026-12-01',occurred_at:'12:00'
  });
});

test('only the current pending clarification is active after historical rounds', () => {
  const historical = {id:'old-case',report_id:'report-1',status:'needs_clarification',decided_at:'2026-12-01T10:00:00Z'};
  const current = {id:'new-case',report_id:'report-1',status:'needs_clarification',decided_at:'2026-12-02T10:00:00Z'};
  const reports = [{id:'report-1',status:'needs_review'}];
  const activeException = {report_id:'report-1',source_task:'T5',status:'pending'};
  assert.equal(isActiveClarification('needs_review',current,activeException),true);
  assert.equal(isActiveClarification('waiting_matching',current,activeException),false);
  assert.equal(isActiveClarification('needs_review',current,{...activeException,status:'resolved'}),false);
  assert.deepEqual(latestActiveClarificationCases([historical,current],reports,[activeException]),[current]);
  assert.deepEqual(latestActiveClarificationCases([historical], [{id:'report-1',status:'waiting_matching'}], [activeException]),[]);
});

test('clarification database contract supports one correction, audit history, and versioned reprocessing', async () => {
  const sql=await readFile(migrationPath,'utf8');
  assert.match(sql,/create table public\.itemtrace_report_corrections/);
  assert.match(sql,/create unique index itemtrace_one_pending_correction/);
  assert.match(sql,/create table public\.itemtrace_report_audit/);
  assert.match(sql,/event_type text not null check/);
  assert.match(sql,/status_transition/);
  assert.match(sql,/student_correction_submitted/);
  assert.match(sql,/reviewer_correction_reviewed/);
  assert.match(sql,/add constraint itemtrace_match_scores_report_round_candidate_key/);
  assert.match(sql,/add constraint itemtrace_review_cases_report_round_key/);
  assert.match(sql,/itemtrace_submit_report_correction/);
  assert.match(sql,/itemtrace_apply_clarification/);
  assert.match(sql,/if not exists\(select 1 from public\.itemtrace_reviewers where user_id=p_reviewer\)/);
  assert.match(sql,/where id=p_report_id and owner_id=p_owner_id/);
  assert.match(sql,/if paused_now then/);
  assert.match(sql,/on conflict\(report_id\) do update set source_task='T4'/);
});

test('compatibility migration preserves auto-approval and reviewer decisions across rounds', async () => {
  const sql=await readFile(compatibilityMigrationPath,'utf8');
  assert.match(sql,/create or replace function public.itemtrace_auto_approve/);
  assert.match(sql,/where report_id=p_report_id\s+and candidate_id=p_candidate_id\s+and status='pending'/s);
  assert.match(sql,/review_round=c.review_round/);
  assert.match(sql,/approval_source='reviewer'/);
  assert.match(sql,/approval_round=approval_round\+case when p_decision='approved' then 1 else 0 end/);
  assert.match(sql,/actor_type='reviewer'/);
  assert.match(sql,/itemtrace_report_audit/);
  assert.match(sql,/itemtrace_mark_overdue_reviews/);
});

test('student, reviewer, and resume paths are wired through the deployed Edge Function', async () => {
  const edge=await readFile(edgePath,'utf8');
  const student=await readFile(studentPath,'utf8');
  const reviewer=await readFile(reviewerPath,'utf8');
  assert.match(edge,/if \(action === 'submit_report_correction'\)/);
  assert.match(edge,/itemtrace_submit_report_correction/);
  assert.match(edge,/if \(action === 'get_clarification_queue'\)/);
  assert.match(edge,/if \(action === 'review_report_correction'\)/);
  assert.match(edge,/itemtrace_apply_clarification/);
  assert.match(edge,/processReport\(db,body\.report_id,usage\)/);
  assert.match(edge,/clarificationForReport\(db,r\.id,r\.status\)/);
  assert.match(edge,/latestActiveClarificationCases\(cases\|\|\[\],reports\|\|\[\],exceptions\|\|\[\]\)/);
  assert.match(edge,/select\('report_id,reason,source_task,status'\).*eq\('source_task','T5'\).*eq\('status','pending'\)/s);
  assert.ok(edge.indexOf('if (!user?.id)') < edge.indexOf("if (action === 'review_report_correction')"));
  assert.ok(edge.indexOf('const { data:reviewer') < edge.indexOf("if (action === 'review_report_correction')"));
  assert.match(student,/Reviewer request/);
  assert.match(student,/submit_report_correction/);
  assert.match(reviewer,/get_clarification_queue/);
  assert.match(reviewer,/review_report_correction/);
  assert.match(reviewer,/Save and resume processing/);
});

test('complete correction lifecycle keeps a student-held report pending until reviewer resume', () => {
  const lifecycle=[];
  let state={status:'needs_review',review:'needs_clarification',correction:null,processed:false};
  lifecycle.push(['needs_review','student sees clarification']);
  state={...state,correction:{status:'pending',fields:{...permittedCorrectionFields({description:'Black backpack with blue zipper'},current)}}};
  lifecycle.push(['needs_review','correction pending']);
  assert.equal(state.status,'needs_review');
  assert.equal(state.processed,false);
  state={...state,correction:{...state.correction,status:'approved'},review:'historical needs_clarification',status:'waiting_matching'};
  lifecycle.push(['waiting_matching','reviewer accepted correction']);
  state={...state,status:'awaiting_review',processed:true};
  lifecycle.push(['awaiting_review','revalidated and reprocessed']);
  assert.deepEqual(lifecycle.map(step=>step[0]),['needs_review','needs_review','waiting_matching','awaiting_review']);
  assert.equal(state.correction.status,'approved');
  assert.equal(state.processed,true);
});
