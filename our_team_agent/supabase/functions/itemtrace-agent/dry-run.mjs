const has=(record,key)=>Object.prototype.hasOwnProperty.call(record,key);

export function normalizeDryRunReport(input) {
  const source=input && typeof input==='object' && !Array.isArray(input) ? input : {};
  const report={...source};
  for (const [field,alias] of [['report_type','type'],['item_type','title'],['contact_value','contact']]) {
    if (!has(source,field) && has(source,alias)) report[field]=source[alias];
  }
  if (!has(source,'contact_method') && has(source,'contact')) report.contact_method='email';
  if (has(source,'datetime')) {
    const value=typeof source.datetime==='string'?source.datetime:'';
    if (!has(source,'occurred_on')) report.occurred_on=value ? value.slice(0,10) : '';
    if (!has(source,'occurred_at')) report.occurred_at=value ? value.slice(11,16) : '';
  }
  return report;
}
