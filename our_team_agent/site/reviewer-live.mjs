import { ITEMTRACE_SUPABASE_URL, ITEMTRACE_PUBLISHABLE_KEY } from './itemtrace-config.mjs';

const loginStatus = document.querySelector('#login-status');
const saveStatus = document.querySelector('#save-status');
const reviewQueue = document.querySelector('#review-queue');
const reviewQueueStatus = document.querySelector('#review-queue-status');
const reportQueue = document.querySelector('#report-queue');
const reportQueueStatus = document.querySelector('#report-queue-status');
const loadMoreReports = document.querySelector('#load-more-reports');
let nextReportOffset = null;
const statusLabels = { validated:'Validated',needs_review:'Held for reviewer',waiting_paused:'Saved · agent paused',
  waiting_matching:'Standardized · matching off',no_match_found:'No Match Found',awaiting_analysis:'Analyzing candidates',
  awaiting_review:'Awaiting human review',awaiting_notification:'Approved · notification pending' };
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
  current = response.settings;
  document.querySelector('#controls').hidden = false;
  document.querySelector('#paused').checked = current.paused.enabled;
  document.querySelector('#matching-enabled').checked = current.matching_enabled.enabled;
  document.querySelector('#candidate-limit').value = current.candidate_limit.number_value;
  document.querySelector('#review-threshold').value = Number(current.review_threshold.decimal_value).toFixed(3);
  document.querySelector('#current-state').textContent = current.paused.enabled ? 'Paused: reports are saved; downstream processing waits.' : current.matching_enabled.enabled ? 'Running: standardization and candidate search are enabled.' : 'Standardization runs; candidate search is off.';
  await refreshReviewQueue();
  await refreshReportQueue();
}

function renderReport(item) {
  const card = document.createElement('article');
  card.className = 'report-card space-y-3';
  const head = document.createElement('div');
  head.className = 'flex flex-wrap items-start justify-between gap-2';
  const title = document.createElement('h3');
  title.textContent = `${item.item_type || 'Unspecified item'} · ${item.report_type || 'Unknown type'}`;
  const badge = document.createElement('span');
  badge.className = `result-badge ${['needs_review','waiting_paused'].includes(item.status) ? 'held' : ''}`;
  badge.textContent = statusLabels[item.status] || item.status;
  head.append(title,badge);
  const code = document.createElement('code');
  code.className = 'block rounded bg-stone-100 px-2 py-1 font-mono text-xs text-neutral-900';
  code.textContent = `Status: ${item.status}`;
  const id = document.createElement('p');
  id.textContent = `Report ID: ${item.report_id}`;
  const detail = document.createElement('p');
  detail.textContent = `${item.description || 'No description'} · ${item.location || 'Location unknown'} · ${item.occurred_on || 'Date unknown'}`;
  const meta = document.createElement('p');
  meta.textContent = `Category: ${item.category || 'not standardized'} · candidates: ${item.candidate_count} · submitted ${new Date(item.created_at).toLocaleString()}`;
  const historyTitle = document.createElement('h4');
  historyTitle.className = 'border-t border-stone-200 pt-3 text-xs font-bold uppercase tracking-wide text-stone-600';
  historyTitle.textContent = 'Status history';
  const history = document.createElement('ol');
  for (const step of item.status_history || []) {
    const row = document.createElement('li');
    const from = step.from_status ? `${step.from_status} → ` : '';
    row.textContent = `${from}${step.to_status} · ${new Date(step.changed_at).toLocaleString()}`;
    history.append(row);
  }
  if (!history.children.length) { const row=document.createElement('li'); row.textContent='No earlier transition recorded'; history.append(row); }
  card.append(head,code,id,detail,meta,historyTitle,history);
  return card;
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
  reviewQueue.replaceChildren();
  if (!response.cases.length) { reviewQueue.textContent = 'No potential matches are waiting for a reviewer.'; return; }
  for (const item of response.cases) {
    const card = document.createElement('article');
    card.className = 'queue-card space-y-4';
    const title = document.createElement('h3');
    title.textContent = `${item.report?.item_type || 'Item'} · ${item.report_id}`;
    const detail = document.createElement('p');
    detail.textContent = `${item.report?.report_type || 'Report'}: ${item.report?.description || 'No description'} · ${item.report?.location || 'Location unknown'} · ${item.report?.occurred_on || 'Date unknown'}`;
    const candidate = document.createElement('p');
    candidate.textContent = `Candidate ${item.candidate_id} · ${item.candidate?.description || 'No description'} · ${item.candidate?.location || 'Location unknown'} · ${item.candidate?.occurred_on || 'Date unknown'}`;
    const due = document.createElement('p');
    due.textContent = `Review due: ${new Date(item.review_due_at).toLocaleString()}`;
    card.append(title,detail,candidate,due);
    const ranked = document.createElement('div');
    ranked.className = 'space-y-4 border-t border-stone-200 pt-4';
    for (const score of item.ranked) {
      const block = document.createElement('div');
      block.className = 'rounded-lg bg-stone-50 p-4';
      const label = document.createElement('p');
      label.className = 'font-bold';
      label.textContent = `${score.candidate_id} · score ${Number(score.score).toFixed(2)} · ${score.plausible ? 'plausible' : 'not plausible'}`;
      const reportDetail = document.createElement('p');
      reportDetail.textContent = `${score.candidate?.report_type || 'Candidate'} · ${score.candidate?.item_type || 'Item'} · ${score.candidate?.description || 'No description'} · ${score.candidate?.location || 'Location unknown'} · ${score.candidate?.occurred_on || 'Date unknown'}`;
      const checked = document.createElement('p');
      checked.textContent = `Rules ${score.rule_version}; threshold ${score.checked_settings?.review_threshold ?? 'unknown'}. Model: ${score.model_assessment?.explanation || 'not used'}.`;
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
    for (const [value,label] of [['','Choose a report'],[item.report_id,`New report ${item.report_id}`],[item.candidate_id,`Candidate report ${item.candidate_id}`]]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; recipient.append(option);
    }
    recipientLabel.append(recipient);
    const actions = document.createElement('div');
    actions.className = 'flex flex-wrap gap-2';
    const message = document.createElement('p');
    message.setAttribute('role','status');
    for (const [decision,label] of [['approved','Approve for T6'],['rejected','Reject match'],['needs_clarification','Request more information']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = decision==='approved' ? 'primary-button' : 'secondary-button';
      button.textContent = label;
      button.addEventListener('click',async () => {
        if (!reason.value.trim() || decision==='approved' && !recipient.value) { message.textContent = 'Enter a reason and choose a recipient for approval.'; return; }
        for (const control of actions.querySelectorAll('button')) control.disabled = true;
        try {
          const result = await callAgent('record_match_decision',{case_id:item.id,decision,reason:reason.value.trim(),recipient_report_id:decision==='approved' ? recipient.value : null});
          reviewQueueStatus.textContent = `Decision recorded: ${result.status}. No notification is sent in G3.`;
          await refreshReviewQueue();
          await refreshReportQueue();
        } catch (error) { message.textContent = `Could not record decision: ${error.message}`; for (const control of actions.querySelectorAll('button')) control.disabled = false; }
      });
      actions.append(button);
    }
    card.append(reasonLabel,recipientLabel,actions,message);
    reviewQueue.append(card);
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
  catch (error) { loginStatus.textContent = error.message; await client.auth.signOut(); }
});

document.querySelector('#save-setting').addEventListener('click', async () => {
  if (!current) return;
  const paused = document.querySelector('#paused').checked;
  const matching = document.querySelector('#matching-enabled').checked;
  const limit = Number(document.querySelector('#candidate-limit').value);
  const threshold = Number(document.querySelector('#review-threshold').value);
  const reason = document.querySelector('#reason').value.trim();
  if (!reason) { saveStatus.textContent = 'Enter a reason first.'; return; }
  let change;
  if (paused !== current.paused.enabled) change = { key:'paused', enabled:paused };
  else if (matching !== current.matching_enabled.enabled) change = { key:'matching_enabled', enabled:matching };
  else if (limit !== current.candidate_limit.number_value) change = { key:'candidate_limit', number_value:limit };
  else if (threshold !== Number(current.review_threshold.decimal_value)) change = { key:'review_threshold', decimal_value:threshold };
  else { saveStatus.textContent = 'No setting changed.'; return; }
  try {
    const result = await callAgent('change_setting', { ...change, reason });
    saveStatus.textContent = `Saved ${change.key.replaceAll('_',' ')}. Processed ${result.processed_pending || 0} waiting reports; ${result.pending_remaining || 0} remain.`;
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
  reportQueue.textContent = 'Sign in to load reports.';
  reportQueueStatus.textContent = '';
  loadMoreReports.hidden = true;
});

document.querySelector('#refresh-review-queue').addEventListener('click', async () => {
  try { await refreshReviewQueue(); reviewQueueStatus.textContent = 'Queue refreshed.'; }
  catch (error) { reviewQueueStatus.textContent = `Could not load queue: ${error.message}`; }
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
