import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {approvedMatchEmail,approvedFinderEmail,claimConfirmationEmail,foundCandidateEmail,thankYouEmail,notificationHtml,safeItemName,sendRecordedEmail} from '../supabase/functions/itemtrace-agent/email.mjs';

const foundId='4ce725e1-3b7e-4970-9def-7e364513f77a';

test('all notification HTML uses the email-safe ItemTrace design while text stays intact',async()=>{
  const desk={location:'Cal Poly Lost & Found, Building 70',phone:'805-756-5555',hours:'Monday–Friday, 7:30 AM – 4:30 PM'};
  const messages=[
    ['match_approved',approvedMatchEmail('red backpack',desk,'reviewer','','',foundId)],
    ['match_approved',approvedFinderEmail('red backpack',desk,'reviewer','','',foundId)],
    ['found_candidate',foundCandidateEmail('red backpack','','',foundId)],
    ['claim_confirmation',claimConfirmationEmail('red backpack',foundId,desk)],
    ['thank_you',thankYouEmail('red backpack','Thank you for returning it!',foundId)],
  ];
  for (const [kind,message] of messages) {
    const originalText=message.text;
    const html=notificationHtml({kind,...message});
    assert.match(html,/<table role="presentation"/);
    assert.match(html,/background:#154734;color:#FFFFFF/);
    assert.match(html,/background:#F8E08E/);
    assert.match(html,/background:#F2F2F2/);
    assert.match(html,/max-width:600px/);
    assert.match(html,/background:#E8F2EC/);
    assert.match(message.text,/ITEM ID: IT-4CE725E1/);
    assert.match(html,/font-family:ui-monospace[^>]*font-size:32px[^>]*>IT-4CE725E1/);
    assert.match(html,/font-size:24px[^>]*>red backpack/);
    assert.match(html,/href="https:\/\/bella940118-lgtm\.github\.io\/-BUS4498_Team_Build\/browse\.html"/);
    assert.match(html,/Building 70/);
    assert.match(html,/805-756-5555/);
    assert.match(html,/7:30 AM/);
    assert.match(html,/contact details remain private/i);
    assert.doesNotMatch(html,/<(?:script|style|img)\b/i);
    assert.doesNotMatch(html,/@example\.edu/);
    assert.equal(message.text,originalText);
  }
  const claimHtml=notificationHtml({kind:'claim_confirmation',...messages[3][1]});
  assert.match(claimHtml,/font-family:ui-monospace[^>]*font-size:32px[^>]*>IT-4CE725E1/);
  for (const index of [0,1]) {
    assert.match(messages[index][1].text,/item ID [A-Z0-9-]+ (?:AND |and )(?:your |a )student ID/i);
    assert.match(messages[index][1].text,/Building 70/);
    assert.match(messages[index][1].text,/805-756-5555/);
    assert.match(messages[index][1].text,/7:30 AM/);
  }
  assert.match(messages[3][1].text,/Bring this item ID AND your student ID/);
  assert.match(messages[3][1].text,/Building 70[\s\S]*805-756-5555[\s\S]*7:30 AM/);
  const thankYouHtml=notificationHtml({kind:'thank_you',...messages[4][1]});
  assert.match(thankYouHtml,/Thank you for returning it!/);
  assert.doesNotMatch(thankYouHtml,/finding red backpack<\/div>/);
});

test('public claim queues a private confirmation with a prominent item ID and desk details',async()=>{
  const desk={location:'Cal Poly Lost & Found, Building 70',phone:'805-756-5555',hours:'Monday–Friday, 7:30 AM – 4:30 PM'};
  const message=claimConfirmationEmail('red backpack','4ce725e1-3b7e-4970-9def-7e364513f77a',desk);
  assert.match(message.text,/ITEM ID: IT-4CE725E1/);
  assert.match(message.text,/student ID/);
  assert.match(message.text,/Building 70/);
  assert.match(message.text,/805-756-5555/);
  assert.match(message.text,/7:30 AM/);
  const db=memoryDb();
  const pending=await sendRecordedEmail({db,apiKey:null,eventKey:'claim-confirmation:claim-1',kind:'claim_confirmation',
    reportId:'4ce725e1-3b7e-4970-9def-7e364513f77a',to:'claimant@example.edu',...message,
    fetcher:async()=>{throw new Error('must not send without key');}});
  assert.equal(pending.status,'pending');
  assert.equal(db.row.delivery_status,'pending');
  assert.match(db.row.body_text,/IT-4CE725E1/);
  let sentPayload;
  const sent=await sendRecordedEmail({db,apiKey:'test-key',eventKey:'claim-confirmation:claim-1',kind:'claim_confirmation',
    reportId:'4ce725e1-3b7e-4970-9def-7e364513f77a',to:'claimant@example.edu',...message,
    fetcher:async(_url,options)=>{sentPayload=JSON.parse(options.body);return {ok:true,status:200,json:async()=>({id:'receipt-1'})};}});
  assert.equal(sent.status,'sent');
  assert.match(sentPayload.html,/font-size:32px[^>]*>IT-4CE725E1/);
  assert.ok(!JSON.stringify(sentPayload).includes('finder@example.edu'));
});

test('notification emails include interior details only when supplied and keep contacts private', () => {
  const desk={location:'Building 70',phone:'805-756-5555',hours:'Monday–Friday'};
  const location='Robert E. Kennedy Library',details='2nd floor, Room 204';
  const id='4ce725e1-3b7e-4970-9def-7e364513f77a';
  for (const message of [claimConfirmationEmail('backpack',id,desk,location,details),
    approvedMatchEmail('backpack',desk,'reviewer',location,details,id),
    foundCandidateEmail('backpack',location,details,id)]) {
    assert.match(message.text,/Robert E\. Kennedy Library — 2nd floor, Room 204/);
    assert.doesNotMatch(message.text,/reporter@example\.edu/);
  }
  assert.doesNotMatch(claimConfirmationEmail('backpack',id,desk,location).text,/Reported item location:/);
});

function memoryDb() {
  let row=null;
  return {get row(){return row;},from(table){
    assert.equal(table,'itemtrace_email_deliveries');
    return {
      async upsert(value){row ||= {...value,delivery_status:'pending',attempt_count:0};return {error:null};},
      select(){return {eq(){return {async single(){return {data:row,error:null};}};}};},
      update(value){return {eq(){return {eq(){row={...row,...value};return Promise.resolve({error:null});}};}};},
    };
  }};
}

const mail={eventKey:'claim-confirmation:123',kind:'claim_confirmation',reportId:null,
  to:'owner@example.edu',subject:'Claim confirmation',text:'Bring student ID to Building 70.'};

test('Resend receipt is saved before a delivery can be treated as sent',async()=>{
  const db=memoryDb();let calls=0;
  const fetcher=async(url,options)=>{
    calls++;
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'],mail.eventKey);
    const payload=JSON.parse(options.body);
    assert.equal(payload.from,'ItemTrace <onboarding@resend.dev>');
    assert.deepEqual(payload.to,['owner@example.edu']);
    assert.ok(!options.body.includes('finder@example.edu'));
    return {ok:true,status:200,json:async()=>({id:'email-provider-123'})};
  };
  const result=await sendRecordedEmail({db,apiKey:'test-key',...mail,fetcher});
  assert.equal(result.status,'sent');
  assert.equal(db.row.delivery_status,'sent');
  assert.equal(db.row.last_attempt_status,'accepted');
  assert.equal(db.row.provider_message_id,'email-provider-123');
  assert.ok(db.row.sent_at);
  await sendRecordedEmail({db,apiKey:'test-key',...mail,fetcher});
  assert.equal(calls,1,'retry must not duplicate an accepted email');
});

test('provider refusal leaves a logged pending email with the reason',async()=>{
  const db=memoryDb();
  const result=await sendRecordedEmail({db,apiKey:'test-key',...mail,
    fetcher:async()=>({ok:false,status:403,json:async()=>({message:'sender domain not verified'})})});
  assert.equal(result.status,'pending');
  assert.equal(db.row.delivery_status,'pending');
  assert.equal(db.row.last_attempt_status,'failed');
  assert.match(db.row.last_error,/sender domain not verified/);
  assert.equal(db.row.sent_at,undefined);
  assert.ok(db.row.attempted_at);
});

test('missing secret leaves a pending failure and all message templates protect the other party',async()=>{
  const db=memoryDb();
  const result=await sendRecordedEmail({db,apiKey:null,...mail,fetcher:()=>{throw new Error('must not call provider');}});
  assert.equal(result.status,'pending');
  assert.match(db.row.last_error,/RESEND_API_KEY/);
  const desk={location:'Building 70',hours:'Monday–Friday',phone:'805-756-5555'};
  const templates=[approvedMatchEmail('wallet',desk,'reviewer','','',foundId),foundCandidateEmail('wallet','','',foundId),thankYouEmail('wallet','Thank you!',foundId)];
  assert.ok(templates.every(item=>!item.text.includes('finder@example.edu')&&!item.text.includes('owner@example.edu')));
  assert.match(templates[0].text,/student ID or government ID/);
  assert.match(templates[1].text,/reviewer has not approved/);
  assert.ok(!safeItemName('wallet owner@example.edu 805-756-1234').includes('owner@example.edu'));
  assert.ok(!safeItemName('wallet owner@example.edu 805-756-1234').includes('805-756-1234'));
});

test('database keeps private receipts and only sent review mail enables pickup',async()=>{
  const migration=await readFile(new URL('../supabase/migrations/20261203000700_itemtrace_email.sql',import.meta.url),'utf8');
  assert.match(migration,/revoke all on public\.itemtrace_email_deliveries from anon,authenticated/);
  assert.match(migration,/status='notified'/);
  const edge=await readFile(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  assert.match(edge,/notifyApprovedMatch\(db,body\.case_id\)/);
  assert.match(edge,/notifyPublicClaim\(db,data\.claim_id\)/);
  assert.match(edge,/notifyNewFound\(db,reportId/);
  assert.match(edge,/notifyThankYou\(db,body\.case_id,thanks\)/);
});
