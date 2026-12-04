const aliases={bag:'bags',backpack:'bags',purse:'bags',handbag:'bags',phone:'electronics','cell phone':'electronics',laptop:'electronics',tablet:'electronics',key:'keys',keys:'keys',wallet:'wallets','id card':'cards','student id':'cards',jacket:'clothing',coat:'clothing',sweater:'clothing'};

function safeText(value,limit=240) {
  if (typeof value!=='string') return '';
  return value.slice(0,limit).replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[private]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g,'[private]').trim();
}

export function publicBoardItem(row,photoSignedUrl=null) {
  const category=safeText(row.category || aliases[String(row.item_type||'').trim().toLowerCase()] || row.item_type,120);
  const tags=Array.isArray(row.tags) ? row.tags.filter(tag=>tag && ['ai','user'].includes(tag.source))
    .slice(0,30).map(tag=>({source:tag.source,kind:safeText(tag.kind,40),value:safeText(tag.value,80)}))
    .filter(tag=>tag.value && tag.value!=='[private]') : [];
  return {
    report_id:row.id,
    report_type:row.report_type==='found'?'found':'lost',
    item_type:safeText(row.item_type,120) || 'Item',
    category:category || 'Other',
    tags,
    location:safeText(row.location) || 'Location not provided',
    location_details:safeText(row.location_details),
    occurred_on:row.occurred_on || null,
    occurred_at:row.occurred_at || null,
    status:row.status,
    created_at:row.created_at,
    photo_url:photoSignedUrl,
  };
}
