import { ITEMTRACE_SUPABASE_URL, ITEMTRACE_PUBLISHABLE_KEY } from './itemtrace-config.mjs';
import { uploadPhoto } from './photo-upload.mjs';
import { displayReportId, displayStatus, statusBadgeClass } from './display.mjs';

const form = document.querySelector('#report-form');
const result = document.querySelector('#result');
const loginForm = document.querySelector('#student-login');
const authStatus = document.querySelector('#student-auth-status');
const myReports = document.querySelector('#my-reports');
const refreshReports = document.querySelector('#refresh-my-reports');
const signOutButton = document.querySelector('#student-sign-out');
const signUpButton = document.querySelector('#student-sign-up');
const ITEMTRACE_EMAIL_REDIRECT_URL = 'https://bella940118-lgtm.github.io/-BUS4498_Team_Build/';
let client = null;
let pendingRequestId;
let currentAccountKey = null;
let currentAccountEmail = '';
let accountVersion = 0;
let selectedReportType = null;
let selectedCategory = null;

const details = { needs_review:'A reviewer requested follow-up. Read the request below and send a correction when ready:',
  suspended:'Report saved. A reviewer will check the item type before it appears or is matched.',
  waiting_paused:'Intake succeeded. No standardization or search runs while paused.',
  waiting_matching:'Validation and standardization finished. Candidate search waits for the matching switch.',
  no_match_found:'No candidate met the matching rules.',
  awaiting_analysis:'Opposite-type candidates were found. Scoring is in progress.',
  awaiting_review:'The strongest supported candidate is waiting for a signed-in reviewer.',
  awaiting_notification:'A reviewer approved this match. The pickup email is waiting to be sent.',
  notified:'A reviewer approved this match and sent the pickup email.',
  claimed:'Pickup was recorded after an in-person ID check at Lost and Found.' };

function requestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure browser random numbers are unavailable');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(x => x.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

async function callAgent(action, fields = {}, sessionToken) {
  if (!client) throw new Error('ItemTrace is not connected. Ask the team to configure the publishable key.');
  if (!sessionToken) {
    const {data:{session},error} = await client.auth.getSession();
    if (error || !session?.access_token) throw new Error('Sign in again before continuing');
    sessionToken = session.access_token;
  }
  const response = await fetch(`${ITEMTRACE_SUPABASE_URL}/functions/v1/itemtrace-agent`, {
    method:'POST',headers:{apikey:ITEMTRACE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({action,session_token:sessionToken,...fields}),
  });
  const body = await response.json().catch(() => { throw new Error('ItemTrace service returned an unreadable response'); });
  if (!response.ok || !body.ok) throw new Error(body.reasons?.join('; ') || 'ItemTrace request failed');
  return body;
}

function clearErrors() {
  for (const item of form.querySelectorAll('.field-error')) item.remove();
  for (const field of form.elements) field.removeAttribute?.('aria-invalid');
}

function resetReportForm(email = '') {
  form.reset();
  clearErrors();
  if (selectedReportType) {
    document.querySelector('#lost-option').checked = selectedReportType === 'lost';
    document.querySelector('#found-option').checked = selectedReportType === 'found';
  }
  if (selectedCategory) form.elements.namedItem('category').value = selectedCategory;
  const contact = form.elements.namedItem('contact_value');
  if (contact) contact.value = email;
  pendingRequestId = undefined;
}

for (const link of document.querySelectorAll?.('[data-report-type]') || []) {
  link.addEventListener('click', () => {
    selectedReportType = link.dataset.reportType;
    document.querySelector('#lost-option').checked = selectedReportType === 'lost';
    document.querySelector('#found-option').checked = selectedReportType === 'found';
  });
}
for (const link of document.querySelectorAll?.('[data-form-category]') || []) {
  link.addEventListener('click', () => {
    selectedCategory = link.dataset.formCategory;
    form.elements.namedItem('category').value = selectedCategory;
  });
}

function showFieldErrors(reasons) {
  const list = document.createElement('ul'); list.className = 'errors';
  for (const reason of reasons || []) {
    const [name,...parts] = reason.split(': ');
    const message = parts.join(': ') || reason;
    const field = form.elements.namedItem(name);
    if (field) {
      field.setAttribute('aria-invalid','true');
      const error = document.createElement('span'); error.className = 'field-error'; error.textContent = message;
      field.insertAdjacentElement('afterend',error);
    }
    const item = document.createElement('li'); item.textContent = `${name.replaceAll('_',' ')}: ${message}`; list.append(item);
  }
  return list;
}

function correctionInput(label, name, value, type = 'text') {
  const wrapper = document.createElement('label'); wrapper.className = 'field-label'; wrapper.textContent = label;
  const input = type === 'textarea' ? document.createElement('textarea') : document.createElement('input');
  input.className = 'field-control'; input.name = name; input.value = String(value || '');
  if (type === 'textarea') input.rows = 3; else input.type = type;
  wrapper.append(input); return wrapper;
}

function appendClarification(row, report) {
  if (!report.clarification) return;
  const box = document.createElement('div'); box.className = 'mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3';
  const heading = document.createElement('strong'); heading.textContent = 'Reviewer request';
  const reason = document.createElement('p'); reason.className = 'mt-1'; reason.textContent = report.clarification.reason || 'The reviewer needs more information.';
  box.append(heading,reason);
  if (report.clarification.correction) {
    const pending = document.createElement('p'); pending.className = 'mt-2 text-sm'; pending.textContent = 'Your additional information was submitted and is waiting for reviewer review.';
    box.append(pending);
    row.append(box); return;
  }
  const open = document.createElement('button'); open.type = 'button'; open.className = 'secondary-button mt-3'; open.textContent = 'Provide more information';
  const form = document.createElement('form'); form.className = 'mt-4 grid gap-3'; form.hidden = true;
  form.append(correctionInput('Item type','item_type',report.item_type),correctionInput('Description','description',report.description,'textarea'),
    correctionInput('Location','location',report.location),correctionInput('Date','occurred_on',report.occurred_on,'date'),correctionInput('Approximate time','occurred_at',report.occurred_at,'time'));
  form.append(correctionInput('Optional note','student_note','', 'textarea'));
  const actions = document.createElement('div'); actions.className = 'flex flex-wrap gap-2';
  const submit = document.createElement('button'); submit.type='submit'; submit.className='primary-button'; submit.textContent='Send to reviewer';
  const message = document.createElement('p'); message.className='status-message'; message.setAttribute('role','status');
  actions.append(submit); form.append(actions,message);
  open.addEventListener('click',()=>{form.hidden=false;open.hidden=true;});
  form.addEventListener('submit',async event=>{
    event.preventDefault(); submit.disabled=true; message.textContent='Sending…';
    const values=Object.fromEntries(new FormData(form));
    try {
      await callAgent('submit_report_correction',{report_id:report.report_id,fields:{item_type:values.item_type,description:values.description,location:values.location,occurred_on:values.occurred_on,occurred_at:values.occurred_at},student_note:values.student_note});
      message.textContent='Sent. Your report will remain waiting until a reviewer checks the correction.';
      await loadMyReports();
    } catch (error) { message.textContent=`Could not send correction: ${error.message}`; submit.disabled=false; }
  });
  box.append(open,form); row.append(box);
}

async function loadMyReports(expectedAccountVersion = accountVersion) {
  if (expectedAccountVersion !== accountVersion) return;
  const data = await callAgent('get_my_reports');
  if (expectedAccountVersion !== accountVersion) return;
  myReports.replaceChildren();
  if (!data.reports.length) { myReports.textContent = 'No saved reports yet.'; return; }
  for (const item of data.reports) {
    const row = document.createElement('div'); row.className = 'rounded-lg border border-stone-200 p-3';
    const heading = document.createElement('strong'); heading.textContent = `${item.item_type || 'Item'} · ${item.report_type}`;
    const code = document.createElement('code'); code.className = 'block font-mono text-xs'; code.textContent = displayReportId(item.report_id);
    const state = document.createElement('span'); state.className = statusBadgeClass(item.status); state.textContent = displayStatus(item.status);
    row.append(heading,code,state); appendClarification(row,item); myReports.append(row);
  }
}

async function showSession() {
  if (!client) return;
  const {data:{session}} = await client.auth.getSession();
  const user = session?.user;
  const email = user?.email || '';
  const accountKey = user ? (user.id || email) : null;
  const accountChanged = accountKey !== currentAccountKey || email !== currentAccountEmail;
  if (accountChanged) {
    accountVersion += 1;
    currentAccountKey = accountKey;
    currentAccountEmail = email;
    resetReportForm(email);
    loginForm.reset();
    result.replaceChildren();
    myReports.textContent = accountKey ? 'Loading your reports…' : 'Sign in to load your reports.';
  }
  if (!accountKey) {
    resetReportForm();
    loginForm.reset();
    result.replaceChildren();
    myReports.textContent = 'Sign in to load your reports.';
    form.hidden = true;
    loginForm.hidden = false;
    signUpButton.hidden = false;
    signOutButton.hidden = true;
    refreshReports.hidden = true;
    authStatus.textContent = 'Sign in or create an account to save a report.';
    return;
  }
  form.hidden = false;
  loginForm.hidden = true;
  signUpButton.hidden = true;
  signOutButton.hidden = false;
  refreshReports.hidden = false;
  form.elements.namedItem('contact_value').value = email || '';
  authStatus.textContent = email ? `Signed in as ${email}.` : 'Sign in or create an account to save a report.';
  try { await loadMyReports(accountVersion); } catch (error) { myReports.textContent = `Could not load your reports: ${error.message}`; }
}

loginForm.addEventListener('submit',async event => {
  event.preventDefault();
  if (!client) return;
  const values = Object.fromEntries(new FormData(loginForm));
  authStatus.textContent = 'Signing in…';
  const {error} = await client.auth.signInWithPassword({email:values.email,password:values.password});
  if (error) { authStatus.textContent = error.message; return; }
  await showSession();
});

signUpButton.addEventListener('click',async () => {
  if (!client) return;
  const values = Object.fromEntries(new FormData(loginForm));
  if (!values.email || !values.password) { authStatus.textContent = 'Enter an email and password first.'; return; }
  authStatus.textContent = 'Creating account…';
  const {data,error} = await client.auth.signUp({email:values.email,password:values.password,
    options:{emailRedirectTo:ITEMTRACE_EMAIL_REDIRECT_URL}});
  if (error) { authStatus.textContent = error.message; return; }
  if (data.session) await showSession();
  else authStatus.textContent = 'Check your email to confirm your account, then sign in.';
});

signOutButton.addEventListener('click',async () => { await client.auth.signOut(); await showSession(); });
refreshReports.addEventListener('click',async () => {
  try { await loadMyReports(); } catch (error) { myReports.textContent = `Could not refresh: ${error.message}`; }
});

form.addEventListener('submit',async event => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]'); button.disabled = true;
  try {
    clearErrors();
    const submissionVersion = accountVersion;
    const {data:{session},error:sessionError} = await client.auth.getSession();
    const sessionEmail = session?.user?.email || '';
    const sessionAccountKey = session?.user ? (session.user.id || sessionEmail) : null;
    if (sessionError || !session?.access_token || sessionAccountKey !== currentAccountKey) throw new Error('Sign in again before continuing');
    const report = Object.fromEntries(new FormData(form));
    delete report.photo;
    report.contact_value = sessionEmail;
    pendingRequestId ||= requestId();
    const photo = form.elements.namedItem('photo')?.files?.[0];
    if (photo) {
      if (!session?.user?.id) throw new Error('Sign in again before uploading a photo');
      report.photo_url = await uploadPhoto(client,session.user.id,pendingRequestId,photo);
    }
    const data = await callAgent('submit_report',{report,client_request_id:pendingRequestId},session.access_token);
    if (submissionVersion !== accountVersion || sessionAccountKey !== currentAccountKey) return;
    resetReportForm(currentAccountEmail);
    result.replaceChildren();
    const badge = document.createElement('span'); badge.className = statusBadgeClass(data.status);
    badge.textContent = displayStatus(data.status);
    const code = document.createElement('code'); code.className = 'block font-mono text-sm'; code.textContent = `Status: ${displayStatus(data.status)}`;
    const title = document.createElement('h3'); title.textContent = data.status==='needs_review' ? 'Report needs follow-up' : report.report_type==='found' ? 'Thank you for reporting this found item' : 'Report saved';
    const id = document.createElement('p'); id.className = 'result-id'; id.textContent = `Report ${displayReportId(data.report_id)}`;
    const detail = document.createElement('p'); detail.textContent = details[data.status] || '';
    result.append(badge,code,title,id,detail);
    if (report.report_type==='found' && data.desk) {
      const desk=document.createElement('div');desk.className='desk-confirmation';
      desk.textContent=`Lost & Found counter: ${data.desk.location}. Hours: ${data.desk.hours}. Phone: ${data.desk.phone}.`;
      result.append(desk);
    }
    if (data.status==='needs_review') result.append(showFieldErrors(data.reasons));
    if (data.standardized) { const row=document.createElement('p'); row.textContent=`Standard category: ${data.standardized.category==='other' ? 'Other' : data.standardized.category}; colours: ${data.standardized.colours.join(', ') || 'not stated'}.`; result.append(row); }
    if (data.retrieval) { const row=document.createElement('p'); row.textContent=`${data.retrieval.result_count} candidate report(s) retrieved.`; result.append(row); }
    const refresh = document.createElement('button'); refresh.type='button'; refresh.textContent='Refresh this status';
    refresh.addEventListener('click',async () => {
      try {
        const latest = await callAgent('get_report_status',{report_id:data.report_id});
        badge.className = statusBadgeClass(latest.status);
        badge.textContent = displayStatus(latest.status);
        code.textContent = `Status: ${displayStatus(latest.status)}`;
        detail.textContent = details[latest.status] || '';
        const oldClarification = result.querySelector('.mt-3.rounded-lg.border-amber-200');
        if (oldClarification) oldClarification.remove();
        if (latest.clarification) appendClarification(result,{...latest.report,report_id:latest.report_id,clarification:latest.clarification});
        await loadMyReports();
      } catch (error) { detail.textContent = `Could not refresh: ${error.message}`; }
    });
    result.append(refresh);
    await loadMyReports(submissionVersion);
  } catch (error) {
    result.replaceChildren();
    const message = document.createElement('p'); message.textContent = `Could not save: ${error.message}. You can retry with the same request ID.`;
    result.append(message);
  } finally { button.disabled = false; }
});

if (!ITEMTRACE_PUBLISHABLE_KEY || !window.supabase?.createClient) {
  authStatus.textContent = 'ItemTrace is not connected yet. The team must add the Supabase publishable key.';
  loginForm.hidden = true; signUpButton.hidden = true;
} else {
  client = window.supabase.createClient(ITEMTRACE_SUPABASE_URL,ITEMTRACE_PUBLISHABLE_KEY);
  client.auth.onAuthStateChange(() => { setTimeout(() => { void showSession(); },0); });
  await showSession();
}
