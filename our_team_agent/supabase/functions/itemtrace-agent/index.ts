import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { analyzeCandidates } from './t4.mjs';
import { assessAmbiguousDescriptions } from './ambiguity.mjs';
import { analyzePhoto, parseUserTags } from './photo-tags.mjs';
import { publicBoardItem } from './public-board.mjs';
import { loadDeskInfo } from './desk-info.mjs';

// Deploy with the bundled T4 skill and scoring modules; the Dashboard editor omits static files.
function validateReport(input: Record<string, unknown> | undefined) {
  const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const report = {
    report_type: clean(input?.report_type).toLowerCase(), item_type: clean(input?.item_type),
    description: clean(input?.description), location: clean(input?.location),
    occurred_on: clean(input?.occurred_on), occurred_at: clean(input?.occurred_at),
    contact_method: clean(input?.contact_method).toLowerCase(),
    contact_value: clean(input?.contact_value).toLowerCase(), photo_url:clean(input?.photo_url),
    tags:[] as Array<{source:string;kind:string;value:string}>,
  };
  const errors: Record<string, string> = {};
  try { report.tags=parseUserTags(input?.user_tags); } catch (error) { errors.user_tags=error instanceof Error ? error.message : 'Invalid tags'; }
  for (const field of ['report_type','item_type','description','location','occurred_on','occurred_at','contact_method','contact_value'] as const) if (!report[field]) errors[field] = 'Required';
  if (report.report_type && !['lost','found'].includes(report.report_type)) errors.report_type = 'Choose lost or found';
  if (report.item_type.length > 120) errors.item_type = 'Use 120 characters or fewer';
  if (report.description.length > 2000) errors.description = 'Use 2000 characters or fewer';
  if (report.location.length > 240) errors.location = 'Use 240 characters or fewer';
  if (report.occurred_on) {
    const date = new Date(`${report.occurred_on}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(report.occurred_on) || Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== report.occurred_on) errors.occurred_on = 'Enter a real date as YYYY-MM-DD';
  }
  if (report.occurred_at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(report.occurred_at)) errors.occurred_at = 'Enter a 24-hour time as HH:MM';
  if (report.contact_method && report.contact_method !== 'email') errors.contact_method = 'Email is the supported contact method';
  if (report.contact_value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(report.contact_value)) errors.contact_value = 'Enter a valid email address';
  return { status: Object.keys(errors).length ? 'needs_review' : 'valid', errors, report };
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'apikey, content-type', 'Content-Type': 'application/json' };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cors });

function secretKey(): string | undefined {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    if (typeof keys.default === 'string') return keys.default;
  } catch { /* Project may not expose the JSON variable locally. */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
}

const aliases: Record<string,string> = { bag:'bags', backpack:'bags', purse:'bags', handbag:'bags', phone:'electronics', 'cell phone':'electronics', laptop:'electronics', tablet:'electronics', key:'keys', keys:'keys', wallet:'wallets', 'id card':'cards', 'student id':'cards', jacket:'clothing', coat:'clothing', sweater:'clothing' };
const colourNames: Record<string,string> = { gray:'grey', grey:'grey', red:'red', orange:'orange', yellow:'yellow', green:'green', blue:'blue', purple:'purple', pink:'pink', brown:'brown', black:'black', white:'white', silver:'silver', gold:'gold' };

function standardize(report: Record<string,string>) {
  const type = report.item_type.trim().toLowerCase().replace(/\s+/g,' ');
  const description = report.description.trim().replace(/\s+/g,' ');
  const words = description.toLowerCase().match(/[a-z]+/g) || [];
  const colours = [...new Set(words.map(x => colourNames[x]).filter(Boolean))];
  return { original:report, report_type:report.report_type, category:aliases[type] || type,
    normalized_description:description, location:report.location.trim().replace(/\s+/g,' '),
    occurred_on:report.occurred_on, occurred_at:report.occurred_at, colours,
    uncertainty:{ category_unmapped:!aliases[type], colour_not_stated:colours.length===0 } };
}

async function signedInUser(request: Request, body: Record<string,unknown>, projectUrl: string) {
  const apiKey = request.headers.get('apikey');
  if (!apiKey?.startsWith('sb_publishable_') || typeof body.session_token !== 'string') return null;
  const response = await fetch(`${projectUrl}/auth/v1/user`, { headers:{ apikey:apiKey, Authorization:`Bearer ${body.session_token}` } });
  return response.ok ? await response.json() : null;
}

async function loadSettings(db: ReturnType<typeof createClient>) {
  const { data, error } = await db.from('itemtrace_settings').select('key,enabled,number_value,decimal_value,reason,changed_at').in('key',['paused','matching_enabled','candidate_limit','review_threshold']);
  if (error || !data || data.length !== 4) throw new Error('ItemTrace G3 settings unavailable');
  return Object.fromEntries(data.map(row => [row.key, row])) as Record<string, { enabled:boolean|null; number_value:number|null; decimal_value:number|null; reason:string; changed_at:string }>;
}

async function analyzeReport(db: ReturnType<typeof createClient>, reportId: string,
  usage: {model:string;input_tokens:number;output_tokens:number}) {
  const settings = await loadSettings(db);
  if (settings.paused.enabled || !settings.matching_enabled.enabled) {
    const {data,error} = await db.rpc('itemtrace_apply_analysis',{p_report_id:reportId,p_scores:[],p_top_candidate_id:null,p_rule_version:'',p_error:null});
    if (error) throw new Error('Could not hold T4 while matching is off');
    return data;
  }
  const { data:record, error } = await db.from('itemtrace_reports').select('id,status,standardized,retrieval').eq('id',reportId).single();
  if (error || !record || record.status!=='awaiting_analysis') throw new Error('T4 report unavailable');
  try {
    const result = await analyzeCandidates(record,Number(settings.review_threshold.decimal_value),
      (description: string, candidates: Array<Record<string,unknown>>) => assessAmbiguousDescriptions({
        apiKey:Deno.env.get('OPENAI_API_KEY'),description,candidates,usage,
        reserve:async () => { const {data,error} = await db.rpc('itemtrace_reserve_ai_call',{p_report_id:reportId,p_model:'gpt-4.1-mini',p_task:'ambiguity'});
          if (error) throw new Error('Could not check T4 model-call limit'); return data===true; },
      }));
    const { data, error:saveError } = await db.rpc('itemtrace_apply_analysis',{ p_report_id:reportId,p_scores:result.scores,
      p_top_candidate_id:result.top_candidate_id,p_rule_version:result.rule_version,p_error:null });
    if (saveError) throw new Error('Could not save T4 analysis');
    return { ...data, analysis:{ ranked:result.scores, top_candidate_id:result.top_candidate_id } };
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : 'T4 analysis failed';
    const { data, error:holdError } = await db.rpc('itemtrace_apply_analysis',{p_report_id:reportId,p_scores:[],p_top_candidate_id:null,p_rule_version:'',p_error:reason});
    if (holdError) throw new Error('Could not hold T4 exception');
    return { ...data, error:reason };
  }
}

async function processReport(db: ReturnType<typeof createClient>, reportId: string,
  usage: {model:string;input_tokens:number;output_tokens:number}) {
  const { data:report, error:readError } = await db.from('itemtrace_reports')
    .select('id,report_type,item_type,description,location,occurred_on,occurred_at,contact_method,contact_value,validation_status,status,created_at,photo_url,tags,photo_tagged_at')
    .eq('id',reportId).single();
  if (readError || !report || report.validation_status !== 'valid') throw new Error('Valid report unavailable');
  const settings = await loadSettings(db);
  if (settings.paused.enabled) {
    const { data, error } = await db.rpc('itemtrace_apply_processing',{p_report_id:reportId,p_standardized:null,p_retrieval:null,p_status:'waiting_paused',p_error:null});
    if (error) throw new Error('Could not hold paused report');
    return data;
  }
  const standardized = standardize(report) as ReturnType<typeof standardize> & {tags?: Array<{source:string;kind:string;value:string}>};
  if (report.photo_url && !report.photo_tagged_at) {
    try {
      const path=report.photo_url.replace(/^itemtrace-photos\//,'');
      const {data:file,error:downloadError}=await db.storage.from('itemtrace-photos').download(path);
      if (downloadError || !file) throw new Error('T2 photo is unavailable');
      const mime=path.endsWith('.png')?'image/png':'image/jpeg';
      const aiTags=await analyzePhoto({bytes:await file.arrayBuffer(),mime,apiKey:Deno.env.get('OPENAI_API_KEY'),usage,
        reserve:async()=>{const {data,error}=await db.rpc('itemtrace_reserve_ai_call',{p_report_id:reportId,p_model:'gpt-4.1-mini',p_task:'photo_tags'});
          if (error) throw new Error('T2 could not check model-call limit');return data===true;}});
      report.tags=[...(report.tags||[]),...aiTags];
      const {error:tagError}=await db.from('itemtrace_reports').update({tags:report.tags,photo_tagged_at:new Date().toISOString()}).eq('id',reportId);
      if (tagError) throw new Error('T2 could not save photo tags');
    } catch (failure) {
      const reason=failure instanceof Error?failure.message:'T2 photo tagging failed';
      const {data,error}=await db.rpc('itemtrace_hold_t2',{p_report_id:reportId,p_reason:reason});
      if (error) throw new Error('T2 photo exception could not be saved');
      return {...data,error:reason};
    }
  }
  if (report.tags?.length) standardized.tags=report.tags;
  let retrieval = null;
  let status = 'waiting_matching';
  if (settings.matching_enabled.enabled) {
    const limit = Math.min(10, Math.max(1, Number(settings.candidate_limit.number_value || 10)));
    const opposite = report.report_type === 'lost' ? 'found' : 'lost';
    const { data:candidates, error } = await db.from('itemtrace_reports')
      .select('id,report_type,item_type,description,location,occurred_on,occurred_at,standardized,created_at')
      .eq('report_type',opposite).eq('category',standardized.category)
      .in('status',['waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification']).neq('id',reportId)
      .order('created_at',{ascending:true}).limit(limit);
    if (error) {
      await db.rpc('itemtrace_apply_processing',{p_report_id:reportId,p_standardized:standardized,p_retrieval:null,p_status:'needs_review',p_error:'T3 candidate query failed'});
      throw new Error('Candidate query failed; case held for reviewer');
    }
    retrieval = { query_status:'succeeded', result_count:candidates.length,
      candidates:candidates.map(c => ({ report_id:c.id, report_type:c.report_type,
        category:c.standardized?.category, description:c.standardized?.normalized_description || c.description,
        location:c.location, occurred_on:c.occurred_on, occurred_at:c.occurred_at,
        colours:c.standardized?.colours || [], tags:c.standardized?.tags || [], retrieval_basis:'Opposite type, same standard category, oldest first',
        missing_comparison_fields:['description','location','occurred_on','occurred_at'].filter(k => !c[k]) })) };
    status = candidates.length ? 'awaiting_analysis' : 'no_match_found';
  }
  const { data, error } = await db.rpc('itemtrace_apply_processing',{p_report_id:reportId,p_standardized:standardized,p_retrieval:retrieval,p_status:status,p_error:null});
  if (error) throw new Error('Could not save processing result');
  if (data.status==='waiting_paused') return { ...data, standardized:null, retrieval:null };
  if (status==='awaiting_analysis' && data.status==='awaiting_analysis') {
    const analysis = await analyzeReport(db,reportId,usage);
    return { ...analysis, standardized, retrieval };
  }
  return { ...data, standardized, retrieval };
}

async function processPending(db: ReturnType<typeof createClient>, usage: {model:string;input_tokens:number;output_tokens:number}) {
  const settings = await loadSettings(db);
  if (settings.paused.enabled) return { processed:0, remaining:0 };
  const statuses = settings.matching_enabled.enabled ? ['waiting_paused','waiting_matching','awaiting_analysis'] : ['waiting_paused'];
  const { data:pending, error } = await db.from('itemtrace_reports').select('id,status').in('status',statuses).order('created_at',{ascending:true}).limit(20);
  if (error) throw new Error('Pending reports unavailable');
  let processed = 0;
  for (const row of pending || []) { if (row.status==='awaiting_analysis') await analyzeReport(db,row.id,usage); else await processReport(db,row.id,usage); processed++; }
  const { count } = await db.from('itemtrace_reports').select('id',{head:true,count:'exact'}).in('status',statuses);
  return { processed, remaining:count ?? 0 };
}

Deno.serve(async (request) => {
  const started = performance.now();
  const usage = { model: 'none', input_tokens: 0, output_tokens: 0 };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method === 'GET') {
    const url = Deno.env.get('SUPABASE_URL');
    const key = secretKey();
    if (!url || !key) return answer(200, { ok: true, ready: false, message: 'ItemTrace backend is not configured', statuses: ['valid', 'needs_review'] });
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await db.from('itemtrace_settings').select('key').in('key', ['paused','matching_enabled','candidate_limit','review_threshold']);
    const ready = !error && data?.length === 4 && Boolean(Deno.env.get('OPENAI_API_KEY'));
    return answer(200, { ok: true, ready, model_ready:Boolean(Deno.env.get('OPENAI_API_KEY')),
      message: ready ? 'ItemTrace G3 is ready' : 'ItemTrace G3 migration or model secret is unavailable',
      statuses: ['needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','claimed','claim_pending_pickup'] });
  }
  if (request.method !== 'POST') return answer(405, { ok: false, status: 'error', reasons: ['Method not allowed'], dry_run: false, ms: Math.round(performance.now() - started), usage });
  try {
    if (Number(request.headers.get('content-length') || 0) > 16000) return answer(413, { ok: false, status: 'error', reasons: ['Request too large'], dry_run: false, ms: Math.round(performance.now() - started), usage });
    const body = await request.json();
    if (body.model !== undefined) return answer(400, { ok: false, status: 'error', reasons: ['Model override is not available outside the G5 test plan'], dry_run: body.dry_run === true, ms: Math.round(performance.now() - started), usage });
    const action = body.action || 'submit_report';
    const validation = action === 'submit_report' ? validateReport(body.report) : null;
    const reasons = validation ? Object.entries(validation.errors).map(([field, message]) => `${field}: ${message}`) : [];
    if (body.dry_run === true) {
      if (action !== 'submit_report') return answer(400, { ok:false, status:'error', reasons:['Settings cannot change in test mode'], dry_run:true, ms:Math.round(performance.now()-started), usage });
      return answer(200, { ok: true, status: validation!.status, reasons, dry_run: true, ms: Math.round(performance.now() - started), usage });
    }
    const projectUrl = Deno.env.get('SUPABASE_URL');
    const key = secretKey();
    if (!projectUrl || !key) return answer(503, { ok: false, status: 'error', reasons: ['ItemTrace backend is not configured'], dry_run: false, ms: Math.round(performance.now() - started), usage });
    if (action === 'get_desk_info') {
      const db=createClient(projectUrl,key,{auth:{persistSession:false}});
      try {return answer(200,{ok:true,desk:await loadDeskInfo(db)});}
      catch {return answer(503,{ok:false,reasons:['Pickup counter details unavailable']});}
    }
    if (action === 'request_public_claim') {
      if (typeof body.report_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.report_id)
        || typeof body.email!=='string' || body.email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()))
        return answer(400,{ok:false,reasons:['Valid item and email required']});
      const db=createClient(projectUrl,key,{auth:{persistSession:false}});
      const {data,error}=await db.rpc('itemtrace_request_public_claim',{p_report_id:body.report_id,p_email:body.email.trim()});
      if (error) return answer(409,{ok:false,reasons:[error.message]});
      return answer(200,{ok:true,...data});
    }
    if (action === 'browse_public_reports') {
      const offset=Number(body.offset || 0);
      if (!Number.isInteger(offset) || offset<0 || offset>100000) return answer(400,{ok:false,status:'error',reasons:['Invalid page'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const db=createClient(projectUrl,key,{auth:{persistSession:false}});
      const {data:rows,error,count}=await db.from('itemtrace_reports')
        .select('id,report_type,item_type,category,tags,location,occurred_on,occurred_at,status,created_at,photo_url',{count:'exact'})
        .eq('validation_status','valid').order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+49);
      if (error) throw new Error('Public reports unavailable');
      const items=await Promise.all((rows||[]).map(async row=>{
        let signedUrl=null;
        if (typeof row.photo_url==='string' && /^itemtrace-photos\/[0-9a-f-]+\/[0-9a-f-]+\.(?:jpg|png)$/.test(row.photo_url)) {
          const path=row.photo_url.slice('itemtrace-photos/'.length);
          try {
            const {data:photo,error:photoError}=await db.storage.from('itemtrace-photos').createSignedUrl(path,300);
            if (!photoError) signedUrl=photo?.signedUrl || null;
          } catch { /* A missing photo should not hide the report. */ }
        }
        return publicBoardItem(row,signedUrl);
      }));
      return answer(200,{ok:true,items,total:count||0,next_offset:offset+items.length<(count||0)?offset+items.length:null});
    }
    const user = await signedInUser(request,body,projectUrl);
    if (!user?.id) return answer(401, { ok:false, status:'error', reasons:['Sign in required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
    const db = createClient(projectUrl, key, { auth: { persistSession: false } });
    if (action === 'submit_report') {
      if (!user.email || validation!.report.contact_value !== String(user.email).toLowerCase()) return answer(403, { ok:false, status:'error', reasons:['Contact email must match the signed-in student'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      if (typeof body.client_request_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.client_request_id)) return answer(400, { ok:false, status:'error', reasons:['Valid client request ID required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      if (validation!.report.photo_url) {
        const match = /^itemtrace-photos\/([0-9a-f-]+\/[0-9a-f-]+\.(?:jpg|png))$/.exec(validation!.report.photo_url);
        if (!match || !match[1].startsWith(`${user.id}/${body.client_request_id}.`)) return answer(400,{ok:false,status:'error',reasons:['Photo path must belong to this signed-in report'],dry_run:false,ms:Math.round(performance.now()-started),usage});
        const {data:photo,error:photoError} = await db.storage.from('itemtrace-photos').info(match[1]);
        if (photoError || !photo || Number(photo.size)>5242880) return answer(400,{ok:false,status:'error',reasons:['Uploaded photo is missing or exceeds 5 MB'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      }
      const { data, error } = await db.rpc('itemtrace_submit_report', { p_owner_id:user.id, p_client_request_id:body.client_request_id, p_report:validation!.report, p_validation_status:validation!.status, p_validation_errors:validation!.errors });
      if (error) return answer(503, { ok:false, status:'error', reasons:['Could not save report; retry with the same request ID'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      let processing = null;
      if (validation!.status === 'valid' && ['validated','waiting_paused','waiting_matching'].includes(data.status)) {
        try { processing = await processReport(db,data.report_id,usage); }
        catch { return answer(503,{ ok:false, status:'error', report_id:data.report_id, reasons:['Report saved, but processing could not finish; reviewer follow-up required'], dry_run:false, ms:Math.round(performance.now()-started), usage }); }
      }
      const desk=validation!.report.report_type==='found' ? await loadDeskInfo(db).catch(()=>null) : null;
      return answer(200,{ ok:true, status:processing?.status || data.status, report_id:data.report_id, desk, reasons:Object.entries(data.validation_errors || {}).map(([field,message])=>`${field}: ${message}`),
        standardized:processing?.standardized || null,
        retrieval:processing?.retrieval ? {query_status:processing.retrieval.query_status,result_count:processing.retrieval.result_count} : null,
        dry_run:false, ms:Math.round(performance.now()-started), usage });
    }
    if (action === 'get_my_reports') {
      const {data:reports,error} = await db.from('itemtrace_reports')
        .select('id,report_type,item_type,status,created_at').eq('owner_id',user.id)
        .order('created_at',{ascending:false}).limit(50);
      if (error) throw new Error('Could not load your reports');
      return answer(200,{ok:true,status:'ready',reports:(reports || []).map(r => ({
        report_id:r.id,report_type:r.report_type,item_type:r.item_type,status:r.status,created_at:r.created_at
      })),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_report_status') {
      if (typeof body.report_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.report_id))
        return answer(400,{ok:false,status:'error',reasons:['Valid report ID required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data:report,error} = await db.from('itemtrace_reports').select('id,status')
        .eq('id',body.report_id).eq('owner_id',user.id).maybeSingle();
      if (error) throw new Error('Could not load report status');
      if (!report) return answer(404,{ok:false,status:'error',reasons:['Report not found'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      return answer(200,{ok:true,status:report.status,report_id:report.id,dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    const { data:reviewer, error:reviewerError } = await db.from('itemtrace_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
    if (reviewerError || !reviewer) return answer(403,{ ok:false, status:'error', reasons:['Reviewer access required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
    if (action === 'get_settings') {
      const settings = await loadSettings(db);
      return answer(200,{ ok:true, status:'ready', settings, dry_run:false, ms:Math.round(performance.now()-started), usage });
    }
    if (action === 'get_report_queue') {
      const filter = body.status_filter || 'all';
      const allowed = ['all','validated','needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','claimed','claim_pending_pickup'];
      if (!allowed.includes(filter)) return answer(400,{ok:false,status:'error',reasons:['Invalid report status filter'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const offset = Number(body.offset || 0);
      if (!Number.isInteger(offset) || offset<0 || offset>100000) return answer(400,{ok:false,status:'error',reasons:['Invalid report offset'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      let query = db.from('itemtrace_reports').select('id,report_type,item_type,description,location,occurred_on,validation_status,validation_errors,status,category,retrieval,created_at,photo_url,tags',{count:'exact'});
      if (filter!=='all') query = query.eq('status',filter);
      const {data:reports,error,count} = await query.order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+49);
      if (error) throw new Error('Report queue unavailable');
      const ids = (reports || []).map(r => r.id);
      const {data:history,error:historyError} = ids.length ? await db.from('itemtrace_report_status_history')
        .select('id,report_id,from_status,to_status,changed_at').in('report_id',ids).order('id',{ascending:true}) : {data:[],error:null};
      if (historyError) throw new Error('Report status history unavailable');
      const {data:claims,error:claimError}=ids.length?await db.from('itemtrace_claims')
        .select('report_id,recipient_report_id,claimed_by,claimed_at').in('report_id',ids):{data:[],error:null};
      if (claimError) throw new Error('Claim history unavailable');
      const claimByReport=Object.fromEntries((claims||[]).map(claim=>[claim.report_id,claim]));
      const byReport: Record<string,unknown[]> = {};
      for (const entry of history || []) (byReport[entry.report_id] ||= []).push(entry);
      const items = (reports || []).map(r => ({ report_id:r.id,report_type:r.report_type,item_type:r.item_type,
        description:r.description,location:r.location,occurred_on:r.occurred_on,validation_status:r.validation_status,
        validation_errors:r.validation_errors,status:r.status,category:r.category,photo_url:r.photo_url,tags:r.tags,
        candidate_count:Number(r.retrieval?.result_count || 0),created_at:r.created_at,status_history:byReport[r.id] || [],claim:claimByReport[r.id]||null }));
      return answer(200,{ok:true,status:'ready',items,total:count || 0,next_offset:offset+items.length<(count || 0) ? offset+items.length : null,
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_review_queue') {
      const { error:overdueError } = await db.rpc('itemtrace_mark_overdue_reviews');
      if (overdueError) throw new Error('Could not reconcile overdue reviews');
      const { data:cases, error } = await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,status,created_at,review_due_at').eq('status','pending').order('created_at',{ascending:true}).limit(50);
      if (error) throw new Error('Review queue unavailable');
      const { data:scores, error:scoreError } = cases?.length ? await db.from('itemtrace_match_scores')
        .select('report_id,candidate_id,score,plausible,evidence,contradictions,unknowns,model_assessment,rule_version,checked_settings')
        .in('report_id',(cases || []).map(c => c.report_id)) : {data:[],error:null};
      if (scoreError) throw new Error('Review scores unavailable');
      const reportIds = [...new Set([...(cases || []).flatMap(c => [c.report_id,c.candidate_id]),...(scores || []).map(s => s.candidate_id)])];
      const { data:reports, error:reportError } = reportIds.length ? await db.from('itemtrace_reports')
        .select('id,report_type,item_type,description,location,occurred_on,occurred_at,standardized,status,photo_url,tags').in('id',reportIds) : {data:[],error:null};
      if (reportError) throw new Error('Review evidence unavailable');
      const byId = Object.fromEntries((reports || []).map(r => [r.id,r]));
      return answer(200,{ok:true,status:'ready',cases:(cases || []).map(c => ({...c,report:byId[c.report_id],candidate:byId[c.candidate_id],
        ranked:(scores || []).filter(s => s.report_id===c.report_id).sort((a,b) => b.score-a.score).map(s => ({...s,candidate:byId[s.candidate_id]}))})),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'record_match_decision') {
      if (typeof body.case_id!=='string' || !['approved','rejected','needs_clarification'].includes(body.decision)
        || typeof body.reason!=='string' || !body.reason.trim()) return answer(400,{ok:false,status:'error',reasons:['Case, decision, and reason required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data,error} = await db.rpc('itemtrace_record_match_decision',{p_reviewer:user.id,p_case_id:body.case_id,
        p_decision:body.decision,p_reason:body.reason.trim(),p_recipient_report_id:body.decision==='approved' ? body.recipient_report_id : null});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      return answer(200,{ok:true,...data,pickup_message:body.decision==='approved'?'請帶學生證或身分證到失物招領處領取':null,
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_claimable_cases') {
      const {data:reports,error:reportError}=await db.from('itemtrace_reports')
        .select('id,item_type').eq('status','awaiting_notification').order('created_at',{ascending:false}).limit(50);
      if (reportError) throw new Error('Approved report statuses unavailable');
      const ids=(reports||[]).map(row=>row.id);
      const {data:cases,error}=ids.length?await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,recipient_report_id,decided_at').in('report_id',ids).eq('status','approved'):{data:[],error:null};
      if (error) throw new Error('Approved cases unavailable');
      const byId=Object.fromEntries((reports||[]).map(row=>[row.id,row]));
      return answer(200,{ok:true,status:'ready',cases:(cases||[]).sort((a,b)=>String(b.decided_at).localeCompare(String(a.decided_at)))
        .map(row=>({...row,item_type:byId[row.report_id].item_type})),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'mark_claimed') {
      if (typeof body.case_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.case_id)
        || body.identity_checked_in_person!==true) return answer(400,{ok:false,status:'error',reasons:['Approved case and in-person ID confirmation required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data,error}=await db.rpc('itemtrace_mark_claimed',{p_reviewer:user.id,p_case_id:body.case_id,p_identity_checked:true});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      return answer(200,{ok:true,...data,dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'change_setting') {
      if (!['paused','matching_enabled','candidate_limit','review_threshold'].includes(body.key) || typeof body.reason !== 'string' || !body.reason.trim()) return answer(400,{ ok:false, status:'error', reasons:['Setting and reason required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      const bool = ['candidate_limit','review_threshold'].includes(body.key) ? null : body.enabled;
      const number = body.key === 'candidate_limit' ? body.number_value : null;
      const decimal = body.key === 'review_threshold' ? body.decimal_value : null;
      if (body.key === 'candidate_limit' ? !Number.isInteger(number) || number < 1 || number > 10
        : body.key === 'review_threshold' ? typeof decimal!=='number' || decimal<0.3 || decimal>1
        : typeof bool !== 'boolean') return answer(400,{ ok:false, status:'error', reasons:['Invalid setting value'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      const { error } = await db.rpc('itemtrace_change_setting',{p_reviewer:user.id,p_key:body.key,p_enabled:bool,p_number_value:number,p_reason:body.reason.trim(),p_decimal_value:decimal});
      if (error) return answer(503,{ ok:false, status:'error', reasons:['Could not save setting'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      const settings = await loadSettings(db);
      let pending = { processed:0, remaining:0 };
      if (!settings.paused.enabled && (body.key === 'paused' || body.key === 'matching_enabled')) {
        try { pending = await processPending(db,usage); } catch { return answer(503,{ok:false,status:'error',reasons:['Setting saved, but pending reports need reviewer follow-up'],dry_run:false,ms:Math.round(performance.now()-started),usage}); }
      }
      return answer(200,{ ok:true, status:'ready', settings, processed_pending:pending.processed, pending_remaining:pending.remaining, dry_run:false, ms:Math.round(performance.now()-started), usage });
    }
    if (action === 'process_pending') {
      const pending = await processPending(db,usage);
      return answer(200,{ ok:true,status:'ready',processed_pending:pending.processed,pending_remaining:pending.remaining,dry_run:false,ms:Math.round(performance.now()-started),usage });
    }
    return answer(400,{ ok:false, status:'error', reasons:['Unknown action'], dry_run:false, ms:Math.round(performance.now()-started), usage });
  } catch {
    return answer(400, { ok: false, status: 'error', reasons: ['Invalid request'], dry_run: false, ms: Math.round(performance.now() - started), usage });
  }
});
