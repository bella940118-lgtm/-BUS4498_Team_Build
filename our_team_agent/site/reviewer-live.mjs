import { ITEMTRACE_SUPABASE_URL, ITEMTRACE_PUBLISHABLE_KEY } from './itemtrace-config.mjs';
import { countReportStats, displayLocation, displayReportId, displayStatus, statusBadgeClass } from './display.mjs';
import { normalizeReviewerSettings } from './reviewer-settings.mjs';

const loginStatus = document.querySelector('#login-status');
const saveStatus = document.querySelector('#save-status');
const reviewQueue = document.querySelector('#review-queue');
const reviewQueueStatus = document.querySelector('#review-queue-status');
const clarificationQueue = document.querySelector('#clarification-queue');
const clarificationQueueStatus = document.querySelector('#clarification-queue-status');
const autoQueue = document.querySelector('#auto-queue');
const autoQueueStatus = document.querySelector('#auto-queue-status');
const suspendedQueue = document.querySelector('#suspended-queue');
const suspendedQueueStatus = document.querySelector('#suspended-queue-status');
const reportQueue = document.querySelector('#report-queue');
const reportQueueStatus = document.querySelector('#report-queue-status');
const loadMoreReports = document.querySelector('#load-more-reports');
const claimQueue = document.querySelector('#claim-queue');
const claimQueueStatus = document.querySelector('#claim-queue-status');
const publicClaimQueue = document.querySelector('#public-claim-queue');
const publicClaimQueueStatus = document.querySelector('#public-claim-queue-status');
const loadMorePublicClaims = document.querySelector('#load-more-public-claims');
let nextPublicClaimOffset = 0;
const emailQueue = document.querySelector('#email-queue');
const emailQueueStatus = document.querySelector('#email-queue-status');
let nextReportOffset = null;
let client = null;
let current = null;

if (!ITEMTRACE_PUBLISHABLE_KEY || !window.supabase?.createClient) {
  loginStatus.textContent = 'ItemTrace is not connected yet. Add the public publishable key in itemtrace-config.mjs after deployment.';
  document.querySelector('#login-form').hidden = true;
} else {
  client = window.supabase.createClient(ITEMTRACE_SUPABASE_URL, ITEMTRACE_PUBLISHABLE_KEY);
}

async function callAgent(action, fields = {}) {
  const { data:{ session } } = await client.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in again');
  const response = await fetch(`${ITEMTRACE_SUPABASE_URL}/functions/v1/itemtrace-agent`, {
    method:'POST', headers:{ apikey:ITEMTRACE_PUBLISHABLE_KEY, 'Content-Type':'application/json' },
    body:JSON.stringify({ action, session_token:session.access_token, ...fields }),
  });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.reasons?.join('; ') || 'Request failed');
  return body;
}

async function refresh() {
  const response = await callAgent('get_settings');
  current = normalizeReviewerSettings(response.settings);
  document.querySelector('#paused').checked = current.paused.enabled;
  document.querySelector('#matching-enabled').checked = current.matching_enabled.enabled;
  document.querySelector('#candidate-limit').value = current.candidate_limit.number_value;
  document.querySelector('#review-threshold').value = Number(current.review_threshold.decimal_value).toFixed(3);
  document.querySelector('#auto-approve-threshold').value = Number(current.auto_approve_threshold.decimal_value).toFixed(3);
  document.querySelector('#implausible-items').value = current.implausible_items?.text_value || '';
  document.querySelector('#current-state').textContent = current.paused.enabled ? 'Paused: reports are saved; downstream processing waits.' : current.matching_enabled.enabled ? 'Running: standardization and candidate search are enabled.' : 'Standardization runs; candidate search is off.';
  document.querySelector('#controls').hidden = false;
  await refreshSuspendedQueue();
  await refreshAutoQueue();
  await refreshReviewQueue();
  await refreshClarificationQueue();
  await refreshClaimableCases();
  await refreshPublicClaims();
  await refreshEmailQueue();
  await refreshReportQueue();
}

function tagSummary(tags) {
  if (!Array.isArray(tags) || !tags.length) return 'Tags: none';
  return `Tags: ${tags.map(tag=>`${tag.source === 'ai' ? 'AI' : 'User'} ${tag.kind}: ${tag.value}`).join(' · ')}`;
}

async function appendPrivatePhoto(container,photoUrl) {
  if (!photoUrl?.startsWith('itemtrace-photos/')) return;
  const path=photoUrl.slice('itemtrace-photos/'.length);
  let data,error;
  try {({data,error}=await client.storage.from('itemtrace-photos').createSignedUrl(path,60));}
  catch {return;}
  if (error || !data?.signedUrl) return;
  const image=document.createElement('img');
  image.src=data.signedUrl;
  image.alt='Item photo for reviewer';
  image.className='max-h-48 max-w-full rounded-lg border border-stone-200 object-contain';
  container.append(image);
}

function renderReport(item) {
  const card = document.createElement('article');
  card.className = 'report-card space-y-3';
  const head = document.createElement('div');
  head.className = 'flex flex-wrap items-start justify-between gap-2';
  const title = document.createElement('h3');
  title.textContent = `${item.item_type || 'Unspecified item'} · ${item.report_type || 'Unknown type'}`;
  const badge = document.createElement('span');
  badge.className = statusBadgeClass(item.status);
  badge.textContent = displayStatus(item.status);
  head.append(title,badge);
  const code = document.createElement('code');
  code.className = 'block rounded bg-stone-100 px-2 py-1 font-mono text-xs text-neutral-900';
  code.textContent = `Status: ${displayStatus(item.status)}`;
  const id = document.createElement('p');
  id.textContent = `Report ${displayReportId(item.report_id)}`;
  const detail = document.createElement('p');
  detail.textContent = `${item.description || 'No description'} · ${displayLocation(item.location,item.location_details) || 'Location unknown'} · ${item.occurred_on || 'Date unknown'}`;
  const meta = document.createElement('p');
  meta.textContent = `Category: ${item.category || 'not standardized'} · candidates: ${item.candidate_count} · submitted ${new Date(item.created_at).toLocaleString()}`;
  const tags = document.createElement('p'); tags.textContent=tagSummary(item.tags);
  const claim = document.createElement('p');
  if (item.claim) claim.textContent=`Claimed ${new Date(item.claim.claimed_at).toLocaleString()} · recipient report ${displayReportId(item.claim.recipient_report_id)}`;
  const publicClaim = document.createElement('p');
  if (item.public_claim) publicClaim.textContent=`Public pickup request · item ${displayReportId(item.report_id)} · ${new Date(item.public_claim.requested_at).toLocaleString()} · confirmation email ${item.public_claim.email_status}`;
  const historyTitle = document.createElement('h4');
  historyTitle.className = 'border-t border-stone-200 pt-3 text-xs font-bold uppercase tracking-wide text-stone-600';
  historyTitle.textContent = 'Status history';
  const history = document.createElement('ol');
  for (const step of item.status_history || []) {
    const row = document.createElement('li');
    const from = step.from_status ? `${displayStatus(step.from_status)} → ` : '';
    const actor=step.actor_type==='agent'?' · approved by agent':step.actor_type==='reviewer'?' · reviewer decision':'';
    const detail=step.details?.decision==='auto_approval_reversed'?` · Reversed: ${step.details.reason}`:
      step.details?.decision==='auto_approved'?` · Score ${Number(step.details.score).toFixed(2)}; category, color, item wording, location, date and labels matched`:'';
    row.textContent = `${from}${displayStatus(step.to_status)} · ${new Date(step.changed_at).toLocaleString()}${actor}${detail}`;
    history.append(row);
  }
  if (!history.children.length) { const row=document.createElement('li'); row.textContent='No earlier transition recorded'; history.append(row); }
  const auditTitle = document.createElement('h4');
  auditTitle.className = 'border-t border-stone-200 pt-3 text-xs font-bold uppercase tracking-wide text-stone-600';
  auditTitle.textContent = 'Correction and reviewer audit';
  const audit = document.createElement('ol');
  for (const event of item.audit || []) {
    const row = document.createElement('li');
    row.textContent = `${String(event.event_type || 'event').replaceAll('_',' ')}${event.reason ? ` · ${event.reason}` : ''} · ${new Date(event.created_at).toLocaleString()}`;
    audit.append(row);
  }
  if (!audit.children.length) { const row=document.createElement('li'); row.textContent='No correction or reviewer action recorded'; audit.append(row); }
  card.append(head,code,id,detail,meta,tags);
  if (item.claim) card.append(claim);
  if (item.public_claim) card.append(publicClaim);
  card.append(historyTitle,history,auditTitle,audit);
  void appendPrivatePhoto(card,item.photo_url);
  return card;
}

async function refreshStats() {
  const reports=[];
  let offset=0;
  while (offset !== null) {
    const response=await callAgent('get_report_queue',{status_filter:'all',offset});
    reports.push(...response.items);
    if (response.next_offset === offset) throw new Error('Could not count all reports');
    offset=response.next_offset;
  }
  const counts=countReportStats(reports);
  document.querySelector('#stat-pending').textContent=String(counts.pending);
  document.querySelector('#stat-today').textContent=String(counts.today);
  document.querySelector('#stat-matched').textContent=String(counts.matched);
}

async function refreshSuspendedQueue() {
  if (!client || !current) return;
  suspendedQueue.textContent = 'Loading suspended reports…';
  const response = await callAgent('get_suspended_reports');
  const reports = response.reports || [];
  const count = Number.isInteger(response.total) ? response.total : reports.length;
  for (const badge of [document.querySelector('#quick-nav-suspended'),document.querySelector('#suspended-heading-count')]) {
    badge.textContent = String(count);
    badge.hidden = false;
  }
  suspendedQueue.replaceChildren();
  if (!reports.length) { suspendedQueue.textContent = 'No reports are suspended.'; return; }
  for (const item of reports) {
    const card = document.createElement('article');
    card.className = 'queue-card suspended-card space-y-3';
    const title = document.createElement('h3');
    title.textContent = `${item.item_type || 'Item'} · ${displayReportId(item.id)}`;
    const badge = document.createElement('span');
    badge.className = 'suspended-card-badge';
    badge.textContent = 'SUSPENDED';
    const detail = document.createElement('p');
    detail.textContent = `${item.report_type || 'Report'} · ${item.description || 'No description'} · ${displayLocation(item.location,item.location_details) || 'Location unknown'} · ${item.occurred_on || 'Date unknown'}`;
    const reason = document.createElement('p');
    reason.className = 'font-semibold text-rose-800';
    reason.textContent = item.suspension_reason;
    const actions = document.createElement('div');
    actions.className = 'flex flex-wrap gap-3';
    const restore = document.createElement('button');
    restore.type = 'button'; restore.className = 'secondary-button'; restore.textContent = 'Restore';
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'secondary-button'; remove.textContent = 'Delete permanently';
    restore.addEventListener('click', async () => {
      restore.disabled = true; remove.disabled = true;
      try { await callAgent('restore_suspended_report',{report_id:item.id}); suspendedQueueStatus.textContent = `Restored ${displayReportId(item.id)}.`; await refreshSuspendedQueue(); await refreshReportQueue(); }
      catch (error) { suspendedQueueStatus.textContent = `Could not restore ${displayReportId(item.id)}: ${error.message}`; restore.disabled = false; remove.disabled = false; }
    });
    remove.addEventListener('click', async () => {
      if (!window.confirm(`Permanently delete ${displayReportId(item.id)} and its history?`)) return;
      restore.disabled = true; remove.disabled = true;
      try { const result = await callAgent('delete_suspended_report',{report_id:item.id}); suspendedQueueStatus.textContent = `Deleted ${displayReportId(item.id)}.${result.photo_cleanup === 'failed' ? ' Photo cleanup needs administrator follow-up.' : ''}`; await refreshSuspendedQueue(); await refreshReportQueue(); }
      catch (error) { suspendedQueueStatus.textContent = `Could not delete ${displayReportId(item.id)}: ${error.message}`; restore.disabled = false; remove.disabled = false; }
    });
    actions.append(restore,remove);
    card.append(badge,title,detail,reason,actions);
    suspendedQueue.append(card);
  }
}

async function refreshReportQueue(reset = true) {
  if (!client || !current) return;
  if (reset) { nextReportOffset = 0; reportQueue.textContent = 'Loading reports…'; }
  if (nextReportOffset === null) return;
  const offset = nextReportOffset;
  const response = await callAgent('get_report_queue',{status_filter:document.querySelector('#report-status-filter').value,offset});
  if (reset) reportQueue.replaceChildren();
  for (const item of response.items) reportQueue.append(renderReport(item));
  if (reset && !response.items.length) reportQueue.textContent = 'No reports match this status.';
  nextReportOffset = response.next_offset;
  loadMoreReports.hidden = nextReportOffset === null;
  reportQueueStatus.textContent = `Showing ${offset + response.items.length} of ${response.total} report(s).`;
  if (reset) await refreshStats();
}

function evidenceList(title, values) {
  const group = document.createElement('div');
  const heading = document.createElement('h4');
  heading.className = 'text-xs font-bold uppercase tracking-wide text-stone-600';
  heading.textContent = title;
  const list = document.createElement('ul');
  list.className = 'mt-1 list-disc space-y-1 pl-5 text-sm leading-5 text-stone-700';
  for (const value of values?.length ? values : ['None recorded']) {
    const item = document.createElement('li');
    item.textContent = value;
    list.append(item);
  }
  group.append(heading,list);
  return group;
}

async function refreshReviewQueue() {
  if (!client || !current) return;
  reviewQueue.textContent = 'Loading pending matches…';
  const response = await callAgent('get_review_queue');
  const pendingBadge = document.querySelector('#quick-nav-pending');
  pendingBadge.textContent = response.cases.length >= 50 ? '50+' : String(response.cases.length);
  pendingBadge.hidden = false;
  reviewQueue.replaceChildren();
  if (!response.cases.length) { reviewQueue.textContent = 'No potential matches are waiting for a reviewer.'; return; }
  for (const item of response.cases) {
    const card = document.createElement('article');
    card.className = 'queue-card space-y-4';
    const title = document.createElement('h3');
    title.textContent = `${item.report?.item_type || 'Item'} · ${displayReportId(item.report_id)}`;
    const detail = document.createElement('p');
    detail.textContent = `${item.report?.report_type || 'Report'}: ${item.report?.description || 'No description'} · ${displayLocation(item.report?.location,item.report?.location_details) || 'Location unknown'} · ${item.report?.occurred_on || 'Date unknown'}`;
    const candidate = document.createElement('p');
    candidate.textContent = `Candidate ${displayReportId(item.candidate_id)} · ${item.candidate?.description || 'No description'} · ${displayLocation(item.candidate?.location,item.candidate?.location_details) || 'Location unknown'} · ${item.candidate?.occurred_on || 'Date unknown'}`;
    const due = document.createElement('p');
    due.textContent = `Review due: ${new Date(item.review_due_at).toLocaleString()}`;
    const reportTags=document.createElement('p'); reportTags.textContent=`Report ${tagSummary(item.report?.tags)}`;
    const candidateTags=document.createElement('p'); candidateTags.textContent=`Candidate ${tagSummary(item.candidate?.tags)}`;
    card.append(title,detail,candidate,reportTags,candidateTags,due);
    card.append(evidenceList('Why the agent did not auto-approve',item.auto_review_reasons?.length?
      item.auto_review_reasons:item.reversed_at?[`Reviewer reversed the agent approval: ${item.reversal_reason || 'reason recorded in history'}`]:
      ['This case predates the auto-approval rule; a reviewer must decide.']));
    void appendPrivatePhoto(card,item.report?.photo_url);
    void appendPrivatePhoto(card,item.candidate?.photo_url);
    const ranked = document.createElement('div');
    ranked.className = 'space-y-4 border-t border-stone-200 pt-4';
    for (const score of item.ranked) {
      const block = document.createElement('div');
      block.className = 'rounded-lg bg-stone-50 p-4';
      const label = document.createElement('p');
      label.className = 'font-bold';
      label.textContent = `${displayReportId(score.candidate_id)} · score ${Number(score.score).toFixed(2)} · ${score.plausible ? 'plausible' : 'not plausible'}`;
      const reportDetail = document.createElement('p');
      reportDetail.textContent = `${score.candidate?.report_type || 'Candidate'} · ${score.candidate?.item_type || 'Item'} · ${score.candidate?.description || 'No description'} · ${displayLocation(score.candidate?.location,score.candidate?.location_details) || 'Location unknown'} · ${score.candidate?.occurred_on || 'Date unknown'}`;
      const checked = document.createElement('p');
      checked.textContent = `Review threshold ${score.checked_settings?.review_threshold ?? 'unknown'}. Model assessment: ${score.model_assessment?.explanation || 'not used'}.`;
      block.append(label,reportDetail,checked,evidenceList('Supporting evidence',score.evidence),evidenceList('Contradictions',score.contradictions),evidenceList('Unknowns',score.unknowns));
      ranked.append(block);
    }
    card.append(ranked);
    const reasonLabel = document.createElement('label');
    reasonLabel.className = 'field-label';
    reasonLabel.textContent = 'Decision reason';
    const reason = document.createElement('textarea');
    reason.className = 'field-control';
    reason.rows = 2;
    reason.maxLength = 1000;
    reason.placeholder = 'Explain the evidence and your decision';
    reasonLabel.append(reason);
    const recipientLabel = document.createElement('label');
    recipientLabel.className = 'field-label';
    recipientLabel.textContent = 'Notification recipient if approved';
    const recipient = document.createElement('select');
    recipient.className = 'field-control';
    const lostReport=item.report?.report_type==='lost'?item.report:item.candidate;
    for (const [value,label] of [['','Choose a report'],[lostReport.id,`Lost report ${displayReportId(lostReport.id)}`]]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; recipient.append(option);
    }
    recipientLabel.append(recipient);
    const actions = document.createElement('div');
    actions.className = 'flex flex-wrap gap-2';
    const message = document.createElement('p');
    message.setAttribute('role','status');
    for (const [decision,label] of [['approved','Approve for email notification'],['rejected','Reject match'],['needs_clarification','Request more information']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = decision==='approved' ? 'primary-button' : 'secondary-button';
      button.textContent = label;
      button.addEventListener('click',async () => {
        if (!reason.value.trim() || decision==='approved' && !recipient.value) { message.textContent = 'Enter a reason and choose a recipient for approval.'; return; }
        for (const control of actions.querySelectorAll('button')) control.disabled = true;
        try {
          const result = await callAgent('record_match_decision',{case_id:item.id,decision,reason:reason.value.trim(),recipient_report_id:decision==='approved' ? recipient.value : null});
          reviewQueueStatus.textContent = `Decision recorded: ${displayStatus(result.status)}.${result.email_status ? ` Email ${result.email_status}.` : ''}`;
          await refreshReviewQueue();
          await refreshClaimableCases();
          await refreshEmailQueue();
          await refreshReportQueue();
        } catch (error) { message.textContent = `Could not record decision: ${error.message}`; for (const control of actions.querySelectorAll('button')) control.disabled = false; }
      });
      actions.append(button);
    }
    card.append(reasonLabel,recipientLabel,actions,message);
    reviewQueue.append(card);
  }
}

function correctionControl(labelText,name,value,type='text') {
  const label=document.createElement('label'); label.className='field-label'; label.textContent=labelText;
  const control=type==='textarea'?document.createElement('textarea'):document.createElement('input');
  control.className='field-control'; control.name=name; control.value=String(value||'');
  if (type==='textarea') control.rows=3; else control.type=type;
  label.append(control); return label;
}

async function refreshClarificationQueue() {
  if (!client || !current) return;
  clarificationQueue.textContent='Loading clarification requests…';
  const response=await callAgent('get_clarification_queue');
  clarificationQueue.replaceChildren();
  if (!response.cases.length) { clarificationQueue.textContent='No reports are waiting for clarification.'; return; }
  for (const item of response.cases) {
    const report=item.report || {};
    const proposed=item.correction?.proposed_fields || {};
    const card=document.createElement('article'); card.className='queue-card space-y-4';
    const heading=document.createElement('h3'); heading.textContent=`${report.item_type || 'Item'} · report ${displayReportId(item.report_id)}`;
    const original=document.createElement('p'); original.textContent=`Current report: ${report.description || 'No description'} · ${displayLocation(report.location,report.location_details) || 'Location unknown'} · ${report.occurred_on || 'Date unknown'}`;
    const reason=document.createElement('p'); reason.className='rounded-lg border border-amber-200 bg-amber-50 p-3'; reason.textContent=`Reviewer request: ${item.decision_reason || 'Additional information is required.'}`;
    const correctionState=document.createElement('p'); correctionState.textContent=item.correction ? 'Student correction submitted. Check the fields below before resuming.' : 'No student correction has been submitted. You may edit the permitted fields directly.';
    const form=document.createElement('form'); form.className='grid gap-3';
    form.append(correctionControl('Item type','item_type',proposed.item_type ?? report.item_type),correctionControl('Description','description',proposed.description ?? report.description,'textarea'),
      correctionControl('Location','location',proposed.location ?? report.location),correctionControl('Date','occurred_on',proposed.occurred_on ?? report.occurred_on,'date'),correctionControl('Approximate time','occurred_at',proposed.occurred_at ?? report.occurred_at,'time'));
    const reviewReason=correctionControl('Reviewer action reason','reason','', 'textarea');
    form.append(reviewReason);
    const actions=document.createElement('div'); actions.className='flex flex-wrap gap-2';
    const resume=document.createElement('button'); resume.type='submit'; resume.className='primary-button'; resume.value='resume'; resume.textContent='Save and resume processing';
    const requestMore=document.createElement('button'); requestMore.type='submit'; requestMore.className='secondary-button'; requestMore.value='request_more'; requestMore.textContent='Request more information';
    actions.append(resume,requestMore); form.append(actions);
    const message=document.createElement('p'); message.setAttribute('role','status');
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const decision=event.submitter?.value || 'resume';
      const values=Object.fromEntries(new FormData(form));
      if (!values.reason.trim()) { message.textContent='Enter a reason for the reviewer action.'; return; }
      for (const control of actions.querySelectorAll('button')) control.disabled=true;
      try {
        const result=await callAgent('review_report_correction',{report_id:item.report_id,correction_id:item.correction?.id || null,decision,
          fields:{item_type:values.item_type,description:values.description,location:values.location,occurred_on:values.occurred_on,occurred_at:values.occurred_at},reason:values.reason.trim()});
        clarificationQueueStatus.textContent=result.message || 'Clarification action recorded.';
        await refreshClarificationQueue(); await refreshReviewQueue(); await refreshReportQueue();
      } catch (error) { message.textContent=`Could not save reviewer action: ${error.message}`; for (const control of actions.querySelectorAll('button')) control.disabled=false; }
    });
    card.append(heading,original,reason,correctionState,form,message); clarificationQueue.append(card);
  }
}

async function refreshAutoQueue() {
  if (!client || !current) return;
  autoQueue.textContent='Loading agent decisions…';
  const response=await callAgent('get_auto_approved_cases');
  autoQueue.replaceChildren();
  if (!response.cases.length) {autoQueue.textContent='No active agent-approved matches.';return;}
  for (const item of response.cases) {
    const card=document.createElement('article');card.className='queue-card space-y-3';
    const heading=document.createElement('h3');heading.textContent=`${item.report?.item_type || 'Item'} · ${displayReportId(item.report_id)}`;
    const detail=document.createElement('p');
    detail.textContent=`Score ${Number(item.auto_score).toFixed(2)} · ${displayLocation(item.report?.location,item.report?.location_details) || 'Location unknown'} · ${item.report?.occurred_on || 'Date unknown'} · ${displayStatus(item.report?.status)}`;
    const conditions=evidenceList('Conditions passed',[
      'Same category, color and item wording',`Same location: ${item.report?.location || 'unknown'}`,
      `Dates ${item.auto_conditions?.days_apart ?? '?'} day(s) apart`,'Matching labels; no AI ambiguity']);
    const reasonLabel=document.createElement('label');reasonLabel.className='field-label';reasonLabel.textContent='Reason to reverse';
    const reason=document.createElement('textarea');reason.className='field-control';reason.rows=2;reason.maxLength=1000;
    reason.placeholder='Explain why this match needs human review';reasonLabel.append(reason);
    const button=document.createElement('button');button.type='button';button.className='secondary-button';button.textContent='Reverse';
    const message=document.createElement('p');message.setAttribute('role','status');
    button.addEventListener('click',async()=>{
      if (!reason.value.trim()) {message.textContent='Enter a reversal reason first.';return;}
      button.disabled=true;
      try {await callAgent('reverse_auto_approval',{case_id:item.id,reason:reason.value.trim()});
        autoQueueStatus.textContent='Agent approval reversed; pair moved to Needs your review.';
        await refreshAutoQueue();await refreshReviewQueue();await refreshClaimableCases();await refreshReportQueue();await refreshEmailQueue();
      } catch(error) {message.textContent=`Could not reverse: ${error.message}`;button.disabled=false;}
    });
    card.append(heading,detail,conditions,reasonLabel,button,message);autoQueue.append(card);
  }
}

async function refreshPublicClaims(reset=true) {
  if (!client || !current) return;
  if (reset) {nextPublicClaimOffset=0;publicClaimQueue.textContent='Loading pickup requests…';}
  if (nextPublicClaimOffset===null) return;
  const offset=nextPublicClaimOffset;
  const response=await callAgent('get_report_queue',{status_filter:'claim_pending_pickup',offset});
  if (reset) publicClaimQueue.replaceChildren();
  for (const item of response.items) {
    const card=document.createElement('article');card.className='queue-card space-y-2';
    const id=document.createElement('h4');id.className='font-mono text-2xl font-bold';id.textContent=displayReportId(item.report_id);
    const details=document.createElement('p');details.textContent=`${item.item_type || 'Found item'} · ${displayLocation(item.location,item.location_details) || 'Location unknown'} · ${item.occurred_on || 'Date unknown'}`;
    const status=document.createElement('p');status.textContent=item.public_claim
      ? `Requested ${new Date(item.public_claim.requested_at).toLocaleString()} · confirmation email ${item.public_claim.email_status}`
      : 'Pickup request recorded';
    card.append(id,details,status);publicClaimQueue.append(card);
  }
  if (reset && !response.items.length) publicClaimQueue.textContent='No public pickup requests are waiting.';
  nextPublicClaimOffset=response.next_offset;
  loadMorePublicClaims.hidden=nextPublicClaimOffset===null;
  publicClaimQueueStatus.textContent=`Showing ${offset+response.items.length} of ${response.total} pickup request(s).`;
}

async function refreshClaimableCases() {
  if (!client || !current) return;
  claimQueue.textContent='Loading approved cases…';
  const response=await callAgent('get_claimable_cases');
  claimQueue.replaceChildren();
  if (!response.cases.length) {claimQueue.textContent='No approved cases are awaiting pickup.';return;}
  for (const item of response.cases) {
    const card=document.createElement('article');card.className='queue-card space-y-3';
    const heading=document.createElement('h3');heading.textContent=`${item.item_type || 'Item'} · report ${displayReportId(item.report_id)}`;
    const recipient=document.createElement('p');recipient.textContent=`Approved recipient report: ${displayReportId(item.recipient_report_id)}`;
    const checkboxLabel=document.createElement('label');checkboxLabel.className='flex items-start gap-2 text-sm';
    const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.className='mt-1';
    const confirmation=document.createElement('span');confirmation.textContent='I checked the claimant’s student ID or government ID in person. Do not enter or upload ID details.';
    checkboxLabel.append(checkbox,confirmation);
    const thanksLabel=document.createElement('label');thanksLabel.className='field-label';thanksLabel.textContent='Optional thank-you from the owner to the finder';
    const thanks=document.createElement('textarea');thanks.className='field-control';thanks.rows=2;thanks.maxLength=500;
    thanks.placeholder='Enter only the owner’s message, with no names, email addresses, or phone numbers.';thanksLabel.append(thanks);
    const button=document.createElement('button');button.type='button';button.className='primary-button';button.textContent='Mark claimed';
    const message=document.createElement('p');message.setAttribute('role','status');
    button.addEventListener('click',async()=>{
      if (!checkbox.checked) {message.textContent='Confirm the in-person ID check first.';return;}
      button.disabled=true;
      try {const result=await callAgent('mark_claimed',{case_id:item.id,identity_checked_in_person:true,thank_you_message:thanks.value.trim()});
        claimQueueStatus.textContent=`Claimed at ${new Date(result.claimed_at).toLocaleString()}.${result.thank_you_email_status ? ` Thank-you email ${result.thank_you_email_status}.` : ''}`;
        await refreshClaimableCases();await refreshReportQueue();await refreshEmailQueue();
      } catch(error) {message.textContent=`Could not mark claimed: ${error.message}`;button.disabled=false;}
    });
    card.append(heading,recipient,checkboxLabel,thanksLabel,button,message);claimQueue.append(card);
  }
}

async function refreshEmailQueue() {
  if (!client || !current) return;
  emailQueue.textContent='Loading pending email…';
  const response=await callAgent('get_email_queue');
  emailQueue.replaceChildren();
  if (!response.messages.length) {emailQueue.textContent='No email is waiting to be sent.';return;}
  for (const item of response.messages) {
    const card=document.createElement('article');card.className='queue-card space-y-3';
    const heading=document.createElement('h3');heading.textContent=item.subject;
    const status=document.createElement('p');status.textContent=`${item.kind.replaceAll('_',' ')} · ${item.last_attempt_status || 'not attempted'} · ${item.attempt_count} attempt(s)`;
    const error=document.createElement('p');error.textContent=item.last_error || '';
    const button=document.createElement('button');button.type='button';button.className='secondary-button';button.textContent='Retry email';
    button.addEventListener('click',async()=>{
      button.disabled=true;
      try {const result=await callAgent('retry_email',{email_id:item.id});emailQueueStatus.textContent=`Email ${result.email_status}.${result.email_error ? ` ${result.email_error}` : ''}`;await refreshEmailQueue();await refreshClaimableCases();await refreshReportQueue();}
      catch(failure) {emailQueueStatus.textContent=`Could not retry: ${failure.message}`;button.disabled=false;}
    });
    card.append(heading,status,error,button);emailQueue.append(card);
  }
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!client) return;
  const values = Object.fromEntries(new FormData(event.currentTarget));
  loginStatus.textContent = 'Signing in…';
  const { error } = await client.auth.signInWithPassword({ email:values.email, password:values.password });
  if (error) { loginStatus.textContent = error.message; return; }
  try { await refresh(); loginStatus.textContent = 'Signed in as an ItemTrace reviewer.'; document.querySelector('#sign-out').hidden = false; }
  catch (error) { loginStatus.textContent = error.message; current = null; document.querySelector('#controls').hidden = true; await client.auth.signOut(); }
});

if (client) {
  void (async () => {
    try {
      const {data:{session}} = await client.auth.getSession();
      if (!session?.access_token) return;
      await refresh();
      loginStatus.textContent = 'Signed in as an ItemTrace reviewer.';
      document.querySelector('#sign-out').hidden = false;
    } catch (error) {
      loginStatus.textContent = `Could not load reviewer workspace: ${error.message}`;
    }
  })();
}

document.querySelector('#save-setting').addEventListener('click', async () => {
  if (!current) return;
  const paused = document.querySelector('#paused').checked;
  const matching = document.querySelector('#matching-enabled').checked;
  const limit = Number(document.querySelector('#candidate-limit').value);
  const threshold = Number(document.querySelector('#review-threshold').value);
  const autoThreshold = Number(document.querySelector('#auto-approve-threshold').value);
  const implausibleItems = document.querySelector('#implausible-items').value.trim();
  const reason = document.querySelector('#reason').value.trim();
  if (!reason) { saveStatus.textContent = 'Enter a reason first.'; return; }
  let change;
  if (paused !== current.paused.enabled) change = { key:'paused', enabled:paused };
  else if (matching !== current.matching_enabled.enabled) change = { key:'matching_enabled', enabled:matching };
  else if (limit !== current.candidate_limit.number_value) change = { key:'candidate_limit', number_value:limit };
  else if (threshold !== Number(current.review_threshold.decimal_value)) change = { key:'review_threshold', decimal_value:threshold };
  else if (autoThreshold !== Number(current.auto_approve_threshold.decimal_value)) change = { key:'auto_approve_threshold', decimal_value:autoThreshold };
  else if (implausibleItems !== (current.implausible_items?.text_value || '')) change = { key:'implausible_items', items:implausibleItems };
  else { saveStatus.textContent = 'No setting changed.'; return; }
  try {
    const result = await callAgent(change.key === 'implausible_items' ? 'change_implausible_items' : 'change_setting', { ...change, reason });
    saveStatus.textContent = change.key === 'implausible_items' ? 'Saved implausible item types.' : `Saved ${change.key.replaceAll('_',' ')}. Processed ${result.processed_pending || 0} waiting reports; ${result.pending_remaining || 0} remain.`;
    document.querySelector('#reason').value = '';
    await refresh();
  } catch (error) { saveStatus.textContent = `Could not save: ${error.message}`; await refresh(); }
});

document.querySelector('#process-pending').addEventListener('click', async () => {
  try {
    const result = await callAgent('process_pending');
    saveStatus.textContent = `Processed ${result.processed_pending} waiting reports; ${result.pending_remaining} remain.`;
    await refresh();
  } catch (error) { saveStatus.textContent = `Could not continue: ${error.message}`; }
});

document.querySelector('#sign-out').addEventListener('click', async () => {
  await client.auth.signOut();
  current = null;
  document.querySelector('#controls').hidden = true;
  document.querySelector('#sign-out').hidden = true;
  loginStatus.textContent = 'Signed out.';
  reviewQueue.textContent = 'Sign in to load the queue.';
  document.querySelector('#quick-nav-pending').hidden = true;
  clarificationQueue.textContent = 'Sign in to load clarification requests.';
  autoQueue.textContent = 'Sign in to load agent decisions.';
  suspendedQueue.textContent = 'Sign in to load suspended reports.';
  for (const badge of [document.querySelector('#quick-nav-suspended'),document.querySelector('#suspended-heading-count')]) badge.hidden = true;
  claimQueue.textContent = 'Sign in to load approved cases.';
  emailQueue.textContent = 'Sign in to load pending email.';
  reportQueue.textContent = 'Sign in to load reports.';
  reportQueueStatus.textContent = '';
  clarificationQueueStatus.textContent = '';
  loadMoreReports.hidden = true;
  for (const id of ['#stat-pending','#stat-today','#stat-matched']) document.querySelector(id).textContent='Sign in';
});

document.querySelector('#refresh-review-queue').addEventListener('click', async () => {
  try { await refreshReviewQueue(); await refreshStats(); reviewQueueStatus.textContent = 'Queue refreshed.'; }
  catch (error) { reviewQueueStatus.textContent = `Could not load queue: ${error.message}`; }
});
document.querySelector('#refresh-suspended-queue').addEventListener('click', async () => {
  try { await refreshSuspendedQueue(); suspendedQueueStatus.textContent = 'Suspended reports refreshed.'; }
  catch (error) { suspendedQueueStatus.textContent = `Could not load suspended reports: ${error.message}`; }
});
document.querySelector('#refresh-clarification-queue').addEventListener('click', async () => {
  try { await refreshClarificationQueue(); clarificationQueueStatus.textContent = 'Clarification queue refreshed.'; }
  catch (error) { clarificationQueueStatus.textContent = `Could not load corrections: ${error.message}`; }
});
document.querySelector('#refresh-auto-queue').addEventListener('click',async()=>{
  try {await refreshAutoQueue();autoQueueStatus.textContent='Agent decisions refreshed.';}
  catch(error){autoQueueStatus.textContent=`Could not load agent decisions: ${error.message}`;}
});
document.querySelector('#refresh-claim-queue').addEventListener('click',async()=>{
  try {await refreshClaimableCases();await refreshStats();claimQueueStatus.textContent='Approved cases refreshed.';}
  catch(error){claimQueueStatus.textContent=`Could not load approved cases: ${error.message}`;}
});
document.querySelector('#refresh-public-claims').addEventListener('click',async()=>{
  try {await refreshPublicClaims();publicClaimQueueStatus.textContent+=' Refreshed.';}
  catch(error){publicClaimQueueStatus.textContent=`Could not load pickup requests: ${error.message}`;}
});
loadMorePublicClaims.addEventListener('click',async()=>{
  loadMorePublicClaims.disabled=true;
  try {await refreshPublicClaims(false);}
  catch(error){publicClaimQueueStatus.textContent=`Could not load more pickup requests: ${error.message}`;}
  finally {loadMorePublicClaims.disabled=false;}
});
document.querySelector('#refresh-email-queue').addEventListener('click',async()=>{
  try {await refreshEmailQueue();emailQueueStatus.textContent='Email queue refreshed.';}
  catch(error) {emailQueueStatus.textContent=`Could not load email queue: ${error.message}`;}
});
document.querySelector('#send-approved-notices').addEventListener('click',async event=>{
  event.currentTarget.disabled=true;
  try {const result=await callAgent('send_pending_approved');
    emailQueueStatus.textContent=`Approved notices: ${result.sent} sent, ${result.pending} still pending.`;
    await refreshEmailQueue();await refreshClaimableCases();await refreshReportQueue();
  } catch(error) {emailQueueStatus.textContent=`Could not send approved notices: ${error.message}`;}
  finally {event.currentTarget.disabled=false;}
});

document.querySelector('#refresh-report-queue').addEventListener('click', async () => {
  try { await refreshReportQueue(); }
  catch (error) { reportQueueStatus.textContent = `Could not load reports: ${error.message}`; }
});
document.querySelector('#report-status-filter').addEventListener('change', async () => {
  try { await refreshReportQueue(); }
  catch (error) { reportQueueStatus.textContent = `Could not filter reports: ${error.message}`; }
});
loadMoreReports.addEventListener('click', async () => {
  loadMoreReports.disabled = true;
  try { await refreshReportQueue(false); }
  catch (error) { reportQueueStatus.textContent = `Could not load more: ${error.message}`; }
  finally { loadMoreReports.disabled = false; }
});
