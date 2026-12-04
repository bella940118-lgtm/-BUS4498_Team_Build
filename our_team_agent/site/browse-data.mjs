export function filterBoardItems(items,filters={}) {
  const query=String(filters.query||'').trim().toLocaleLowerCase();
  const filtered=items.filter(item=>{
    if (filters.category && item.category.toLocaleLowerCase()!==filters.category.toLocaleLowerCase()) return false;
    if (filters.location && item.location!==filters.location) return false;
    if (filters.reportType && item.report_type!==filters.reportType) return false;
    if (filters.status && item.status!==filters.status) return false;
    if (query && ![item.item_type,...(item.tags||[]).map(tag=>tag.value)].some(value=>String(value||'').toLocaleLowerCase().includes(query))) return false;
    return true;
  });
  const direction=filters.sort==='oldest' ? 1 : -1;
  return filtered.sort((a,b)=>direction*((`${a.occurred_on||''}T${a.occurred_at||''}`).localeCompare(`${b.occurred_on||''}T${b.occurred_at||''}`) || String(a.created_at||'').localeCompare(String(b.created_at||''))));
}

export function boardOptions(items,key) {
  const values=items.map(item=>item[key]).filter(Boolean);
  if (key==='category') values.push('other');
  return [...new Set(values)].sort((a,b)=>String(a).localeCompare(String(b)));
}

export function canRequestPublicClaim(item) {
  return item.report_type==='found' && ['no_match_found','waiting_matching'].includes(item.status);
}
