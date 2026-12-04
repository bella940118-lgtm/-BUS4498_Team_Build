import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canRequestPublicClaim} from '../site/browse-data.mjs';
import {displayStatus} from '../site/display.mjs';
import {pickupEmailBody} from '../supabase/functions/itemtrace-agent/desk-info.mjs';

test('every unclaimed Found report offers public claim', () => {
  for (const status of ['validated','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','notified'])
    assert.equal(canRequestPublicClaim({report_type:'found',status}),true);
  for (const status of ['claim_pending_pickup','claimed'])
    assert.equal(canRequestPublicClaim({report_type:'found',status}),false);
  assert.equal(canRequestPublicClaim({report_type:'lost',status:'no_match_found'}),false);
  assert.equal(displayStatus('claim_pending_pickup'),'Claimed by someone · awaiting pickup');
});

test('claim writer is atomic, unique per item, and email starts pending', async () => {
  const sql=await readFile(new URL('../supabase/migrations/20261203000600_itemtrace_public_claim.sql',import.meta.url),'utf8');
  assert.match(sql,/report_id uuid not null unique/);
  assert.match(sql,/email_status text not null default 'pending'/);
  assert.match(sql,/for update/);
  assert.match(sql,/status='claim_pending_pickup'/);
  const expanded=await readFile(new URL('../supabase/migrations/20261204180922_public_claim_all_found.sql',import.meta.url),'utf8');
  assert.match(expanded,/create or replace function public\.itemtrace_request_public_claim/);
  assert.match(expanded,/r\.status='claimed'/);
  assert.doesNotMatch(expanded,/status not in \('no_match_found','waiting_matching'\)/);
  assert.match(expanded,/where id=p_report_id for update/);
  assert.match(expanded,/status='claim_pending_pickup'/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/revoke all on public\.itemtrace_public_claim_requests from anon,authenticated/);
});

test('public claim endpoint and confirmation display pending mail truthfully', async () => {
  const edge=await readFile(new URL('../supabase/functions/itemtrace-agent/index.ts',import.meta.url),'utf8');
  const browse=await readFile(new URL('../site/browse.mjs',import.meta.url),'utf8');
  const markup=await readFile(new URL('../site/browse.html',import.meta.url),'utf8');
  assert.ok(edge.indexOf("if (action === 'request_public_claim')")<edge.indexOf('const user = await signedInUser(request,body,projectUrl)'));
  assert.match(edge,/db\.rpc\('itemtrace_request_public_claim'/);
  assert.match(browse,/publicAction\('get_desk_info'\)/);
  assert.match(browse,/publicAction\('request_public_claim'/);
  assert.match(browse,/email is queued and has not been sent yet/);
  assert.match(markup,/id="claim-email"[^>]*type="email"/);
  assert.match(markup,/Is this your item\?/);
  assert.match(edge,/public_claim:publicClaimByReport\[r\.id\]/);
  assert.doesNotMatch(edge,/select\('report_id,requested_at,email_status,claimant_email'\)/);
  const email=pickupEmailBody({location:'Building 70',phone:'805-756-5555',hours:'Monday–Friday, 7:30 AM – 4:30 PM'},'red backpack');
  assert.match(email,/red backpack/);
  assert.match(email,/Building 70/);
  assert.match(email,/student ID or government ID/);
});
