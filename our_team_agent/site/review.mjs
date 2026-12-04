import { countReportStats, displayLocation, displayReportId, displayStatus, statusBadgeClass } from './display.mjs';

const queue = document.querySelector('#queue');
const settingsPanel = document.querySelector('#settings');
const status = document.querySelector('#setting-status');
let previous = null;
let reports = [];

function renderStats() {
  const counts=countReportStats(reports);
  document.querySelector('#stat-pending').textContent=String(counts.pending);
  document.querySelector('#stat-today').textContent=String(counts.today);
  document.querySelector('#stat-matched').textContent=String(counts.matched);
}

function renderReports() {
  const filter = document.querySelector('#queue-status-filter').value;
  const visible = reports.filter(item => filter === 'all' || item.status === filter);
  queue.replaceChildren();
  if (!visible.length) { queue.textContent = 'No reports match this status. Submit a fictional report to see its lifecycle here.'; return; }
  for (const item of visible) {
    const card = document.createElement('article'); card.className = 'report-card space-y-3';
    const heading = document.createElement('h3'); heading.textContent = `${item.report.item_type || 'Unspecified item'} · ${item.report.report_type || 'Unknown type'}`;
    const badge = document.createElement('span'); badge.className = statusBadgeClass(item.status);
    badge.textContent = displayStatus(item.status);
    const code = document.createElement('code'); code.className = 'block rounded bg-stone-100 px-2 py-1 font-mono text-xs'; code.textContent = `Status: ${displayStatus(item.status)}`;
    const id = document.createElement('p'); id.textContent = `Report ${displayReportId(item.report_id)}`;
    const info = document.createElement('p'); info.textContent = `${displayLocation(item.report.location,item.report.location_details) || 'Location unknown'} · ${item.report.occurred_on || 'Date unknown'}`;
    const meta = document.createElement('p'); meta.textContent = `Category: ${item.category || 'not standardized'} · candidates: ${item.candidate_count}`;
    const history = document.createElement('ol'); history.className = 'border-t border-stone-200 pt-3 text-sm';
    for (const step of item.status_history || []) { const row = document.createElement('li'); row.textContent = `${displayStatus(step.status)} · ${new Date(step.at).toLocaleString()}`; history.append(row); }
    card.append(heading,badge,code,id,info,meta,history);
    if (item.status === 'needs_review') {
      const list = document.createElement('ul');
      for (const [field, reason] of Object.entries(item.reasons || {})) { const row = document.createElement('li'); row.textContent = `${field.replaceAll('_', ' ')}: ${reason}`; list.append(row); }
      card.append(list);
    }
    queue.append(card);
  }
}

async function refresh() {
  const [queueResponse, settingsResponse] = await Promise.all([fetch('/api/reports'), fetch('/api/settings')]);
  if (!queueResponse.ok || !settingsResponse.ok) throw new Error('Preview server is unavailable');
  reports = await queueResponse.json();
  renderStats();
  previous = await settingsResponse.json();
  document.querySelector('#paused').checked = previous.paused;
  document.querySelector('#matching-enabled').checked = previous.matching_enabled;
  document.querySelector('#candidate-limit').value = previous.candidate_limit;
  renderReports();
}

document.querySelector('#queue-status-filter').addEventListener('change', renderReports);

document.querySelector('#demo-login').addEventListener('click', () => {
  settingsPanel.hidden = false;
  document.querySelector('#login-state').textContent = 'Synthetic reviewer mode active (local preview only)';
  document.querySelector('#demo-login').hidden = true;
});

document.querySelector('#save-settings').addEventListener('click', async () => {
  const paused = document.querySelector('#paused').checked;
  const matching = document.querySelector('#matching-enabled').checked;
  const limit = Number(document.querySelector('#candidate-limit').value);
  const changed = paused !== previous.paused ? ['paused', paused] : matching !== previous.matching_enabled ? ['matching_enabled', matching] : limit !== previous.candidate_limit ? ['candidate_limit', limit] : null;
  if (!changed) { status.textContent = 'No switch changed.'; return; }
  const reason = document.querySelector('#setting-reason').value.trim();
  if (!reason) { status.textContent = 'Enter a reason first.'; return; }
  try {
    const response = await fetch('/api/settings', { method:'POST', headers:{ 'Content-Type':'application/json', 'x-itemtrace-demo-reviewer':'synthetic-reviewer' }, body:JSON.stringify({ key:changed[0], enabled:changed[0] === 'candidate_limit' ? undefined : changed[1], number_value:changed[0] === 'candidate_limit' ? changed[1] : undefined, reason }) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Change failed');
    status.textContent = `${changed[0].replaceAll('_',' ')} saved with reason. ${body.paused ? 'Agent is paused.' : 'Agent is not paused.'}`;
    document.querySelector('#setting-reason').value = '';
    await refresh();
  } catch (error) { status.textContent = `Could not save: ${error.message}`; await refresh(); }
});

try { await refresh(); } catch (error) { queue.textContent = `Could not load: ${error.message}`; }
