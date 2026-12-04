export const PUBLIC_BOARD_URL='https://bella940118-lgtm.github.io/-BUS4498_Team_Build/browse.html';

export function safeItemName(value) {
  return String(value || 'item').replace(/[\r\n\t]+/g,' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g,'[contact removed]')
    .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,'[contact removed]')
    .trim().slice(0,120) || 'item';
}

export function shortItemId(reportId) {
  return `IT-${String(reportId || '').slice(0,8).toUpperCase()}`;
}

function reportedLocationLine(location, details) {
  const interior=String(details || '').trim();
  if (!interior) return '';
  const clean=value=>String(value || '').replace(/[\r\n\t]+/g,' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g,'[contact removed]')
    .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,'[contact removed]')
    .trim().slice(0,240);
  return `Reported item location: ${clean(location)} — ${clean(interior)}\n`;
}

export function claimConfirmationEmail(item,reportId,desk,location='',details='') {
  const name=safeItemName(item),itemId=shortItemId(reportId);
  return {subject:`ItemTrace: claim confirmation for ${itemId}`,
    text:`Your ${name} is being held at the Lost & Found Center.\n\nITEM ID: ${itemId}\n\n${reportedLocationLine(location,details)}Bring this item ID AND your student ID to collect it. Staff will verify ownership in person.\n\nDesk address: ${desk.location}\nPhone: ${desk.phone}\nHours: ${desk.hours}\n\nThe finder's and other reporters' contact details remain private.`};
}

export function claimConfirmationHtml(text) {
  const escape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const itemId=/\bIT-[0-9A-F]{8}\b/.exec(text)?.[0] || '';
  return `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#154734;max-width:560px">${itemId ? `<p style="font-size:14px;font-weight:700">Bring this item ID to the desk</p><p style="font-size:32px;font-weight:800;letter-spacing:.06em;margin:8px 0 20px">${itemId}</p>` : ''}<p>${escape(text).replace(/\n/g,'<br>')}</p></div>`;
}

export function approvedMatchEmail(item,desk,approvedBy='reviewer',location='',details='') {
  const name=safeItemName(item);
  return {subject:`ItemTrace: possible match for ${name}`,
    text:`${approvedBy==='agent'?'The ItemTrace agent':'A reviewer'} approved a possible match for your ${name}. Please bring your student ID or government ID to the Lost and Found desk to claim the item. Staff will verify ownership in person.\n\n${reportedLocationLine(location,details)}Location: ${desk.location}\nHours: ${desk.hours}\nPhone: ${desk.phone}\n\nA match is not proof of ownership. The other reporter's contact details remain private.`};
}

export function approvedFinderEmail(item,desk,approvedBy='reviewer',location='',details='') {
  const name=safeItemName(item);
  return {subject:`ItemTrace: match approved for ${name}`,
    text:`${approvedBy==='agent'?'The ItemTrace agent':'A reviewer'} approved a possible match for the ${name} you found. The person who reported it lost has been asked to visit the Lost and Found desk with an ID. Staff will verify ownership in person.\n\n${reportedLocationLine(location,details)}Location: ${desk.location}\nHours: ${desk.hours}\nPhone: ${desk.phone}\n\nThe other reporter's contact details remain private.`};
}

export function foundCandidateEmail(item,location='',details='') {
  const name=safeItemName(item);
  return {subject:`ItemTrace: a possible found item for ${name}`,
    text:`A newly reported found item may be similar to your lost ${name}. A reviewer has not approved a match. Browse the public item list for details: ${PUBLIC_BOARD_URL}\n\n${reportedLocationLine(location,details)}The other reporter's contact details remain private.`};
}

export function thankYouEmail(item,message) {
  const name=safeItemName(item);
  return {subject:`ItemTrace: a thank-you for finding ${name}`,
    text:`The owner of the ${name} left this message after pickup:\n\n${message}\n\nThank you for helping return a lost item. Contact details remain private.`};
}

export async function sendRecordedEmail({db,apiKey,eventKey,kind,reportId=null,to,subject,text,fetcher=fetch}) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to || '')) || !eventKey || !subject || !text) throw new Error('Valid email delivery fields required');
  const row={event_key:eventKey,kind,report_id:reportId,recipient_email:to.toLowerCase(),subject,body_text:text};
  const {error:insertError}=await db.from('itemtrace_email_deliveries').upsert(row,{onConflict:'event_key',ignoreDuplicates:true});
  if (insertError) throw new Error('Could not record pending email');
  const {data:existing,error:readError}=await db.from('itemtrace_email_deliveries').select('*').eq('event_key',eventKey).single();
  if (readError || !existing) throw new Error('Could not read pending email');
  if (existing.recipient_email!==row.recipient_email || existing.subject!==subject || existing.body_text!==text || existing.kind!==kind) throw new Error('Email event payload changed');
  if (existing.delivery_status==='canceled') throw new Error('Approval was reversed; notice canceled');
  if (existing.delivery_status==='sent') return {status:'sent',provider_id:existing.provider_message_id,already_sent:true};
  const attemptedAt=new Date().toISOString();
  let providerId=null,errorText=null;
  try {
    if (!apiKey) throw new Error('RESEND_API_KEY is unavailable');
    const response=await fetcher('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':eventKey},
      body:JSON.stringify({from:'ItemTrace <onboarding@resend.dev>',to:[row.recipient_email],subject,text,
        ...(kind==='claim_confirmation'?{html:claimConfirmationHtml(text)}:{})}),
      signal:AbortSignal.timeout(15000),
    });
    const body=await response.json().catch(()=>({}));
    if (!response.ok || typeof body.id!=='string' || !body.id) throw new Error(`Resend HTTP ${response.status}: ${String(body.message || body.name || 'No receipt').slice(0,240)}`);
    providerId=body.id;
  } catch(error) {errorText=String(error instanceof Error?error.message:error).slice(0,500);}
  const patch=providerId
    ? {delivery_status:'sent',last_attempt_status:'accepted',last_error:null,attempted_at:attemptedAt,sent_at:attemptedAt,provider_message_id:providerId,attempt_count:Number(existing.attempt_count||0)+1}
    : {delivery_status:'pending',last_attempt_status:'failed',last_error:errorText,attempted_at:attemptedAt,attempt_count:Number(existing.attempt_count||0)+1};
  const {error:saveError}=await db.from('itemtrace_email_deliveries').update(patch).eq('event_key',eventKey).eq('delivery_status','pending');
  if (saveError) throw new Error('Could not save email delivery receipt');
  return providerId?{status:'sent',provider_id:providerId}:{status:'pending',error:errorText};
}
