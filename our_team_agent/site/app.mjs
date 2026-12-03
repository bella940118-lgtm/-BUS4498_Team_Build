const form = document.querySelector('#report-form');
const result = document.querySelector('#result');
let pendingRequestId;

function clearErrors() {
  for (const item of form.querySelectorAll('.field-error')) item.remove();
  for (const field of form.elements) field.removeAttribute?.('aria-invalid');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    clearErrors();
    const report = Object.fromEntries(new FormData(form));
    // Some local preview contexts do not expose crypto.randomUUID().
    pendingRequestId ||= globalThis.crypto?.randomUUID?.() ||
      `preview-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const response = await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report, client_request_id: pendingRequestId }) });
    const data = await response.json().catch(() => { throw new Error('Preview API is unavailable. Start the page with node dev-server.mjs'); });
    if (!response.ok) throw new Error(data.error || 'Could not save report');
    pendingRequestId = undefined;
    result.replaceChildren();
    const badge = document.createElement('span');
    badge.className = `result-badge ${data.status === 'needs_review' || data.status === 'waiting_paused' ? 'held' : ''}`;
    const labels = { needs_review:'Held for reviewer', waiting_paused:'Saved · agent paused', waiting_matching:'Standardized · matching off', no_match_found:'No Match Found', awaiting_analysis:'Candidates ready for G3', awaiting_review:'Awaiting human review', awaiting_notification:'Approved · notification pending' };
    badge.textContent = labels[data.status] || data.status;
    const statusCode = document.createElement('code');
    statusCode.className = 'block font-mono text-sm';
    statusCode.textContent = `Status: ${data.status}`;
    const title = document.createElement('h3');
    title.textContent = data.status === 'needs_review' ? 'Report needs follow-up' : 'Report saved in this preview';
    const reportId = document.createElement('p');
    reportId.className = 'result-id';
    reportId.textContent = data.report_id;
    const detail = document.createElement('p');
    const details = { needs_review:'A reviewer would ask for these corrections before processing:', waiting_paused:'Intake succeeded. No standardization or search runs while paused.', waiting_matching:'Validation and standardization finished. Candidate search waits for the matching switch.', no_match_found:'No candidate met the matching rules.', awaiting_analysis:'Opposite-type candidates were found. Scoring and review begin in G3.', awaiting_review:'The strongest supported candidate is waiting for a signed-in reviewer.', awaiting_notification:'A reviewer approved this match. Notification is a later workflow step.' };
    detail.textContent = details[data.status] || '';
    result.append(badge, statusCode, title, reportId, detail);
    if (data.status === 'needs_review') {
      const list = document.createElement('ul');
      list.className = 'errors';
      for (const [name, message] of Object.entries(data.reasons)) {
        const field = form.elements.namedItem(name);
        if (field) {
          field.setAttribute('aria-invalid', 'true');
          const error = document.createElement('span');
          error.className = 'field-error';
          error.textContent = message;
          field.insertAdjacentElement('afterend', error);
        }
        const item = document.createElement('li');
        item.textContent = `${name.replaceAll('_', ' ')}: ${message}`;
        list.append(item);
      }
      result.append(list);
    }
    if (data.standardized) {
      const normalized = document.createElement('p');
      normalized.textContent = `Standard category: ${data.standardized.category}; colours: ${data.standardized.colours.join(', ') || 'not stated'}.`;
      result.append(normalized);
    }
    if (data.retrieval) {
      const count = document.createElement('p');
      count.textContent = `${data.retrieval.result_count} candidate report(s) retrieved, oldest first.`;
      result.append(count);
    }
    if (data.status === 'awaiting_analysis') {
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.textContent = 'Preview T4 analysis';
      const analysis = document.createElement('div');
      preview.addEventListener('click', async () => {
        preview.disabled = true;
        analysis.textContent = 'Analyzing supplied candidates…';
        try {
          const response = await fetch(`/api/score-preview?id=${encodeURIComponent(data.report_id)}`);
          const scored = await response.json();
          if (!response.ok) throw new Error(scored.error || 'T4 preview unavailable');
          analysis.replaceChildren();
          const summary = document.createElement('p');
          summary.textContent = scored.strongest_report_id ? `Strongest candidate for human review: ${scored.strongest_report_id}.` : 'No plausible candidate met the T4 rules.';
          analysis.append(summary);
          for (const candidate of scored.ranked) {
            const row = document.createElement('p');
            row.textContent = `${candidate.report_id}: ${candidate.score.toFixed(2)} · ${candidate.plausible ? 'plausible' : 'not plausible'} · Evidence: ${candidate.evidence.join('; ') || 'none'} · Contradictions: ${candidate.contradictions.join('; ') || 'none'} · Unknowns: ${candidate.unknowns.join('; ') || 'none'}`;
            analysis.append(row);
          }
        } catch (error) { analysis.textContent = `Could not analyze: ${error.message}`; }
        finally { preview.disabled = false; }
      });
      result.append(preview, analysis);
    }
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.textContent = 'Refresh this status';
    refresh.addEventListener('click', async () => {
      try {
        const response = await fetch(`/api/report-status?id=${encodeURIComponent(data.report_id)}`);
        if (!response.ok) throw new Error('Status unavailable');
        const latest = await response.json();
        badge.textContent = labels[latest.status] || latest.status;
        statusCode.textContent = `Status: ${latest.status}`;
        detail.textContent = details[latest.status] || '';
      } catch (error) { detail.textContent = `Could not refresh: ${error.message}`; }
    });
    result.append(refresh);
  } catch (error) {
    result.replaceChildren();
    const message = document.createElement('p');
    message.textContent = `Could not save: ${error.message}. You can try again with the same request ID.`;
    result.append(message);
  } finally { button.disabled = false; }
});
