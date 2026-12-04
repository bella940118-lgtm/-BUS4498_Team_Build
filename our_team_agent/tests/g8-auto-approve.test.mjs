import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {autoApprovalAssessment,applyAutoApproval} from '../supabase/functions/itemtrace-agent/auto-approve.mjs';
import {approvedMatchEmail,approvedFinderEmail} from '../supabase/functions/itemtrace-agent/email.mjs';

const lost={standardized:{report_type:'lost',category:'bags',original:{item_type:'blue canvas backpack'},
  normalized_description:'Blue canvas backpack with red zipper',colours:['blue'],location:'Student Union',occurred_on:'2026-12-01',tags:[]}};
const found={report_type:'found',category:'bags',item_type:'blue canvas backpack',
  description:'Blue canvas backpack with red zipper',colours:['blue'],location:' student  union ',occurred_on:'2026-12-04',tags:[]};
const score={score:0.95,plausible:true,model_assessment:null};

test('clear same-location pair within seven days qualifies for agent approval',()=>{
  const result=autoApprovalAssessment(lost,found,score,0.85);
  assert.equal(result.approved,true);
  assert.deepEqual(result.reasons,[]);
  assert.equal(result.conditions.days_apart,3);
  assert.deepEqual(result.conditions.matching_color,['blue']);
});

test('location mismatch stays in human review with a specific reason',()=>{
  const result=autoApprovalAssessment(lost,{...found,location:'Library'},score,0.85);
  assert.equal(result.approved,false);
  assert.ok(result.reasons.includes('Location differs'));
});

test('found twelve days after loss stays in human review',()=>{
  const result=autoApprovalAssessment(lost,{...found,occurred_on:'2026-12-13'},score,0.85);
  assert.equal(result.approved,false);
  assert.ok(result.reasons.includes('Found 12 days after the loss'));
});

test('near labels, model ambiguity, or score below threshold stay in human review',()=>{
  const almost={...found,tags:[{kind:'color',value:'navy'}]};
  assert.ok(autoApprovalAssessment(lost,almost,score,0.85).reasons.some(reason=>reason.startsWith('Labels almost')));
  assert.ok(autoApprovalAssessment(lost,found,score,0.85,true).reasons.some(reason=>reason.includes('AI judgment')));
  assert.ok(autoApprovalAssessment(lost,found,{...score,score:0.8},0.85).reasons.some(reason=>reason.includes('threshold')));
});

test('clear pair records agent approval, invokes notification, and advances only on sent receipt',async()=>{
  const calls=[];
  const inputs={report:lost,candidate:found,score,threshold:0.85,
    recordReasons:async reasons=>calls.push(['reasons',reasons]),
    approve:async conditions=>{calls.push(['approve',conditions]);return {case_id:'case-1'};},
    notify:async caseId=>{calls.push(['notify',caseId]);return {status:'sent'};}};
  const sent=await applyAutoApproval(inputs);
  assert.equal(sent.status,'notified');
  assert.deepEqual(calls.map(call=>call[0]),['reasons','approve','notify']);
  assert.equal(calls[1][1].same_location,true);
  const pending=await applyAutoApproval({...inputs,notify:async()=>({status:'pending'})});
  assert.equal(pending.status,'awaiting_notification');
  assert.equal(pending.auto_approved,true);
});

test('location and date holds do not call approval or notification',async()=>{
  for (const candidate of [{...found,location:'Library'},{...found,occurred_on:'2026-12-13'}]) {
    const reasons=[];
    const outcome=await applyAutoApproval({report:lost,candidate,score,threshold:0.85,
      recordReasons:async list=>reasons.push(...list),
      approve:async()=>{throw new Error('must not approve');},
      notify:async()=>{throw new Error('must not notify');}});
    assert.equal(outcome.status,'awaiting_review');
    assert.ok(reasons.length>0);
  }
});

test('agent and reviewer approvals use two private email notices and require both receipts',()=>{
  const edge=readFileSync(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/itemtrace_auto_approve/);
  assert.match(edge,/notify:\(caseId:string\)=>notifyApprovedMatch\(db,caseId\)/);
  assert.match(edge,/\['lost',lost,approvedMatchEmail/);
  assert.match(edge,/\['found',found,approvedFinderEmail/);
  assert.match(edge,/outcomes\.every\(delivery=>delivery\.status==='sent'\)/);
  const desk={location:'Building 70',hours:'Monday–Friday',phone:'805-756-5555'};
  for (const mail of [approvedMatchEmail('backpack',desk,'agent'),approvedFinderEmail('backpack',desk,'reviewer')]) {
    assert.match(mail.text,/ID|ownership/i);
    assert.doesNotMatch(mail.text,/@/);
  }
});

test('reversal is guarded, audited, cancels pending notices, and returns to review',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20261203000900_itemtrace_auto_approval.sql',import.meta.url),'utf8');
  const reverse=sql.slice(sql.indexOf('create function public.itemtrace_reverse_auto_approval'));
  assert.match(reverse,/itemtrace_reviewers/);
  assert.match(reverse,/approval_source<>'agent'/);
  assert.match(reverse,/itemtrace_claims/);
  assert.match(reverse,/delivery_status='canceled'/);
  assert.match(reverse,/set status='awaiting_review'/);
  assert.match(reverse,/auto_approval_reversed/);
  const html=readFileSync(new URL('../site/reviewer-live.html',import.meta.url),'utf8');
  for (const heading of ['Auto-approved by agent','Needs your review','Approved & notified','All reports']) assert.ok(html.includes(heading));
  assert.ok(html.indexOf('Auto-approved by agent')<html.indexOf('Needs your review'));
});
