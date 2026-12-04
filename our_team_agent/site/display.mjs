export const statusLabels = {
  validated:'Validated',
  needs_review:'Waiting for review',
  suspended:'Suspended · awaiting reviewer cleanup',
  waiting_paused:'Saved · processing paused',
  waiting_matching:'Waiting for matching',
  no_match_found:'No Match Found',
  awaiting_analysis:'Analyzing candidates',
  awaiting_review:'Waiting for match review',
  awaiting_notification:'Approved · email notification pending',
  notified:'Approved · pickup email sent',
  claimed:'Claimed',
  claim_pending_pickup:'Claimed by someone · awaiting pickup',
};

export function displayStatus(status) {
  return statusLabels[status] || String(status || 'Unknown status').replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase());
}

export function displayReportId(id) {
  const value=String(id || '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? `IT-${value.slice(0,8).toUpperCase()}` : value;
}

export function displayLocation(location, details) {
  const main = String(location || '').trim();
  const interior = String(details || '').trim();
  return interior && main ? `${main} — ${interior}` : main || interior;
}

export function statusBadgeClass(status) {
  const allowed=new Set(Object.keys(statusLabels));
  return `result-badge status-${allowed.has(status) ? status.replaceAll('_','-') : 'unknown'}${['needs_review','waiting_paused'].includes(status) ? ' held' : ''}`;
}

export function countReportStats(reports, now=new Date()) {
  const today=now.toDateString();
  return {
    pending:reports.filter(item=>['needs_review','awaiting_review'].includes(item.status)).length,
    today:reports.filter(item=>item.created_at && new Date(item.created_at).toDateString()===today).length,
    matched:reports.filter(item=>['awaiting_review','awaiting_notification','notified','claimed'].includes(item.status)).length,
  };
}
