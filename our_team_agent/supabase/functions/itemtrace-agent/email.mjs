export const PUBLIC_BOARD_URL='https://bella940118-lgtm.github.io/-BUS4498_Team_Build/browse.html';

export function safeItemName(value) {
  return String(value || 'item').replace(/[\r\n\t]+/g,' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g,'[contact removed]')
    .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g,'[contact removed]')
    .trim().slice(0,120) || 'item';
}

export function shortItemId(reportId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(reportId || ''))) throw new Error('Valid report ID required for email');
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

const escapeHtml=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const DEFAULT_DESK={location:'Cal Poly Lost & Found, Building 70',phone:'805-756-5555',hours:'Monday–Friday, 7:30 AM – 4:30 PM'};

export function notificationHtml({kind,subject,text}) {
  const itemId=/\bIT-[0-9A-F]{8}\b/.exec(text)?.[0] || '';
  const itemName=kind==='claim_confirmation'
    ? /Your (.+?) is being held at the Lost & Found Center\./.exec(text)?.[1] || 'item'
    : /(?:for finding|for) (.+)$/.exec(String(subject))?.[1] || 'item';
  const lines=String(text).split('\n');
  const desk={...DEFAULT_DESK};
  const body=[];
  let privacy='';
  for (const line of lines) {
    if (line.startsWith('Desk address: ')) {desk.location=line.slice(14);continue;}
    if (line.startsWith('Location: ')) {desk.location=line.slice(10);continue;}
    if (line.startsWith('Phone: ')) {desk.phone=line.slice(7);continue;}
    if (line.startsWith('Hours: ')) {desk.hours=line.slice(7);continue;}
    const privateNote=/(?:The finder's and other reporters' contact details|The other reporter's contact details|Contact details) remain private\.$/i.exec(line);
    if (privateNote) {
      const preceding=line.slice(0,privateNote.index).trim();
      if (preceding) body.push(preceding);
      privacy=privateNote[0];
      continue;
    }
    body.push(line);
  }
  const bodyHtml=escapeHtml(body.join('\n').trim()).replace(/\n\n/g,'</p><p style="margin:0 0 16px;line-height:1.6">').replace(/\n/g,'<br>');
  const keyStyle='font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:2px;';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;background:#F2F2F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#1F2933"><tr><td align="center" style="padding:28px 12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;border-collapse:collapse;background:#FFFFFF"><tr><td style="background:#154734;color:#FFFFFF;padding:24px 30px;font-size:24px;font-weight:800">ItemTrace</td></tr><tr><td style="height:4px;background:#F8E08E;font-size:0;line-height:0">&nbsp;</td></tr><tr><td style="padding:28px 30px 10px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;background:#E8F2EC;border-left:4px solid #154734"><tr><td style="padding:18px 20px"><div style="font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#456553">${kind==='claim_confirmation'?'Bring this item ID to the desk':'ItemTrace update'}</div><div style="margin-top:8px;color:#154734;font-size:24px;font-weight:700;line-height:1.3;">${escapeHtml(itemName)}</div><div style="margin-top:8px;color:#154734;${keyStyle}">${escapeHtml(itemId)}</div></td></tr></table></td></tr><tr><td style="padding:14px 30px 6px;font-size:16px"><p style="margin:0 0 16px;line-height:1.6">${bodyHtml}</p></td></tr><tr><td style="padding:4px 30px 28px"><a href="${PUBLIC_BOARD_URL}" style="display:inline-block;background:#154734;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:700;padding:13px 20px;border-radius:6px">View ItemTrace</a></td></tr><tr><td style="padding:0 30px 28px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;background:#F5F7F6"><tr><td style="padding:18px 20px;font-size:14px;line-height:1.6"><strong style="color:#154734">Lost &amp; Found desk</strong><br>${escapeHtml(desk.location)}<br>${escapeHtml(desk.phone)}<br>${escapeHtml(desk.hours)}${privacy?`<p style="margin:14px 0 0;color:#66706B;font-size:12px;line-height:1.5">${escapeHtml(privacy)}</p>`:''}</td></tr></table></td></tr></table></td></tr></table>`;
}

export function claimConfirmationHtml(text) {
  return notificationHtml({kind:'claim_confirmation',subject:'ItemTrace: claim confirmation',text});
}

export function approvedMatchEmail(item,desk,approvedBy='reviewer',location='',details='',reportId) {
  const name=safeItemName(item),itemId=shortItemId(reportId);
  return {subject:`ItemTrace: possible match for ${name}`,
    text:`${approvedBy==='agent'?'The ItemTrace agent':'A reviewer'} approved a possible match for your ${name}. Please bring item ID ${itemId} AND your student ID or government ID to the Lost and Found desk to claim the item. Staff will verify ownership in person.\n\nITEM ID: ${itemId}\n\n${reportedLocationLine(location,details)}Location: ${desk.location}\nHours: ${desk.hours}\nPhone: ${desk.phone}\n\nA match is not proof of ownership. The other reporter's contact details remain private.`};
}

export function approvedFinderEmail(item,desk,approvedBy='reviewer',location='',details='',reportId) {
  const name=safeItemName(item),itemId=shortItemId(reportId);
  return {subject:`ItemTrace: match approved for ${name}`,
    text:`${approvedBy==='agent'?'The ItemTrace agent':'A reviewer'} approved a possible match for the ${name} you found. The person who reported it lost has been asked to bring item ID ${itemId} and a student ID or government ID to the Lost and Found desk. Staff will verify ownership in person.\n\nITEM ID: ${itemId}\n\n${reportedLocationLine(location,details)}Location: ${desk.location}\nHours: ${desk.hours}\nPhone: ${desk.phone}\n\nThe other reporter's contact details remain private.`};
}

export function foundCandidateEmail(item,location='',details='',reportId) {
  const name=safeItemName(item),itemId=shortItemId(reportId);
  return {subject:`ItemTrace: a possible found item for ${name}`,
    text:`A newly reported found item may be similar to your lost ${name}. A reviewer has not approved a match. Browse the public item list for details: ${PUBLIC_BOARD_URL}\n\nITEM ID: ${itemId}\n\n${reportedLocationLine(location,details)}The other reporter's contact details remain private.`};
}

export function thankYouEmail(item,message,reportId) {
  const name=safeItemName(item),itemId=shortItemId(reportId);
  return {subject:`ItemTrace: a thank-you for finding ${name}`,
    text:`The owner of the ${name} left this message after pickup:\n\nITEM ID: ${itemId}\n\n${message}\n\nThank you for helping return a lost item. Contact details remain private.`};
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
        html:notificationHtml({kind,subject,text})}),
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
