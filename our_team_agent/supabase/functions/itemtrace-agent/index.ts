import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { analyzeCandidates } from './t4.mjs';
import { applyAutoApproval, needsAutoApprovalKeywordJudgment } from './auto-approve.mjs';
import { assessAmbiguousDescriptions } from './ambiguity.mjs';
import { analyzePhoto, parseUserTags } from './photo-tags.mjs';
import { selectModel } from './model-selection.mjs';
import { publicBoardItem } from './public-board.mjs';
import { loadDeskInfo } from './desk-info.mjs';
import { approvedMatchEmail, approvedFinderEmail, claimConfirmationEmail, foundCandidateEmail, thankYouEmail, safeItemName, sendRecordedEmail } from './email.mjs';
import { correctionReport, isActiveClarification, latestActiveClarificationCases, permittedCorrectionFields } from './clarification.mjs';
import { DEFAULT_IMPLAUSIBLE_ITEMS, implausibleItemReason, parseImplausibleItems } from './implausible-items.mjs';
import { classifyCategory } from './category.mjs';
import { normalizeDryRunReport } from './dry-run.mjs';

// Deploy with the bundled T4 skill and scoring modules; the Dashboard editor omits static files.
function validateReport(input: Record<string, unknown> | undefined) {
  const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const report = {
    report_type: clean(input?.report_type).toLowerCase(), item_type: clean(input?.item_type),
    category: clean(input?.category).toLowerCase(), suspension_reason:'',
    description: clean(input?.description), location: clean(input?.location),
    location_details: clean(input?.location_details),
    occurred_on: clean(input?.occurred_on), occurred_at: clean(input?.occurred_at),
    contact_method: clean(input?.contact_method).toLowerCase(),
    contact_value: clean(input?.contact_value).toLowerCase(), photo_url:clean(input?.photo_url),
    tags:[] as Array<{source:string;kind:string;value:string}>,
  };
  const errors: Record<string, string> = {};
  try { report.tags=parseUserTags(input?.user_tags); } catch (error) { errors.user_tags=error instanceof Error ? error.message : 'Invalid tags'; }
  for (const field of ['report_type','item_type','description','location','occurred_on','occurred_at','contact_method','contact_value'] as const) if (!report[field]) errors[field] = 'Required';
  if (report.report_type && !['lost','found'].includes(report.report_type)) errors.report_type = 'Choose lost or found';
  if (report.category && !['bags','electronics','keys','cards','wallets','clothing','other'].includes(report.category)) errors.category = 'Choose a listed category';
  if (report.item_type.length > 120) errors.item_type = 'Use 120 characters or fewer';
  if (report.description.length > 2000) errors.description = 'Use 2000 characters or fewer';
  if (report.location.length > 240) errors.location = 'Use 240 characters or fewer';
  if (report.location_details.length > 240) errors.location_details = 'Use 240 characters or fewer';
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

const colourNames: Record<string,string> = { gray:'grey', grey:'grey', red:'red', orange:'orange', yellow:'yellow', green:'green', blue:'blue', purple:'purple', pink:'pink', brown:'brown', black:'black', white:'white', silver:'silver', gold:'gold' };

function uuid(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function clarificationForReport(db: ReturnType<typeof createClient>, reportId: string, reportStatus: string) {
  if (reportStatus !== 'needs_review') return null;
  const {data:review,error:reviewError} = await db.from('itemtrace_review_cases')
    .select('id,decision_reason,decided_at,review_round').eq('report_id',reportId).eq('status','needs_clarification')
    .order('decided_at',{ascending:false}).limit(1).maybeSingle();
  if (reviewError) throw new Error('Could not load clarification request');
  if (!review) return null;
  const {data:exception,error:exceptionError}=await db.from('itemtrace_exception_cases')
    .select('reason,source_task,status').eq('report_id',reportId).eq('source_task','T5').eq('status','pending').maybeSingle();
  if (exceptionError) throw new Error('Could not load clarification reason');
  if (!isActiveClarification(reportStatus, {...review,status:'needs_clarification'}, exception)) return null;
  const {data:correction,error:correctionError} = await db.from('itemtrace_report_corrections')
    .select('id,status,proposed_fields,student_note,created_at').eq('report_id',reportId).eq('status','pending')
    .order('created_at',{ascending:false}).limit(1).maybeSingle();
  if (correctionError) throw new Error('Could not load correction status');
  return { reason:exception?.reason || review.decision_reason, requested_at:review.decided_at, review_round:review.review_round,
    correction:correction ? { id:correction.id, status:correction.status, fields:correction.proposed_fields,
      note:correction.student_note, submitted_at:correction.created_at } : null };
}
function standardize(report: Record<string,string>) {
  const description = report.description.trim().replace(/\s+/g,' ');
  const words = description.toLowerCase().match(/[a-z]+/g) || [];
  const colours = [...new Set(words.map(x => colourNames[x]).filter(Boolean))];
  const category = classifyCategory(report);
  return { original:report, report_type:report.report_type, category,
    normalized_description:description, location:report.location.trim().replace(/\s+/g,' '),
    occurred_on:report.occurred_on, occurred_at:report.occurred_at, colours,
    uncertainty:{ category_unmapped:category==='other', colour_not_stated:colours.length===0 } };
}

async function signedInUser(request: Request, body: Record<string,unknown>, projectUrl: string) {
  const apiKey = request.headers.get('apikey');
  if (!apiKey?.startsWith('sb_publishable_') || typeof body.session_token !== 'string') return null;
  const response = await fetch(`${projectUrl}/auth/v1/user`, { headers:{ apikey:apiKey, Authorization:`Bearer ${body.session_token}` } });
  return response.ok ? await response.json() : null;
}

async function loadSettings(db: ReturnType<typeof createClient>) {
  const { data, error } = await db.from('itemtrace_settings').select('key,enabled,number_value,decimal_value,text_value,reason,changed_at').in('key',['paused','matching_enabled','candidate_limit','review_threshold','auto_approve_threshold','implausible_items']);
  if (error || !data) throw new Error('ItemTrace settings unavailable');
  const settings=Object.fromEntries(data.map(row => [row.key, row])) as Record<string, { enabled:boolean|null; number_value:number|null; decimal_value:number|null; text_value:string|null; reason:string; changed_at:string }>;
  if (!settings.paused || !settings.matching_enabled || !settings.candidate_limit) throw new Error('ItemTrace core settings unavailable');
  for (const [key,defaultValue,minimum] of [['review_threshold',0.3,0.3],['auto_approve_threshold',0.85,0.7]] as const) {
    const value=Number(settings[key]?.decimal_value);
    if (!Number.isFinite(value) || value<minimum || value>1)
      settings[key]={...(settings[key]||{enabled:null,number_value:null,reason:'Default numeric setting',changed_at:''}),key,decimal_value:defaultValue};
    else settings[key]={...settings[key],decimal_value:Number(value.toFixed(3))};
  }
  if (!settings.implausible_items?.text_value) settings.implausible_items={key:'implausible_items',enabled:null,number_value:null,
    decimal_value:null,text_value:DEFAULT_IMPLAUSIBLE_ITEMS.join(', '),reason:'Default moderation list',changed_at:''};
  return settings;
}

async function notifyNewFound(db: ReturnType<typeof createClient>,reportId:string,candidateId:string|null|undefined) {
  if (!candidateId) return;
  const {data:rows,error}=await db.from('itemtrace_reports').select('id,report_type,item_type,location,location_details,contact_value').in('id',[reportId,candidateId]);
  if (error) throw new Error('Could not prepare found-item notice');
  const found=rows?.find(row=>row.id===reportId && row.report_type==='found');
  const lost=rows?.find(row=>row.id===candidateId && row.report_type==='lost');
  if (!found || !lost) return;
  const mail=foundCandidateEmail(lost.item_type,found.location,found.location_details,found.id);
  await sendRecordedEmail({db,apiKey:Deno.env.get('RESEND_API_KEY'),eventKey:`found-candidate:${reportId}:${candidateId}`,
    kind:'found_candidate',reportId,to:lost.contact_value,...mail});
}

async function notifyApprovedMatch(db: ReturnType<typeof createClient>,caseId:string) {
  const {data:review,error}=await db.from('itemtrace_review_cases').select('id,report_id,candidate_id,recipient_report_id,status,approval_source,approval_round').eq('id',caseId).single();
  if (error || !review || review.status!=='approved' || !review.recipient_report_id) throw new Error('Approved match unavailable');
  const {data:recipients,error:recipientError}=await db.from('itemtrace_reports').select('id,item_type,location,location_details,contact_value,report_type').in('id',[review.report_id,review.candidate_id]);
  const lost=recipients?.find(row=>row.report_type==='lost');
  const found=recipients?.find(row=>row.report_type==='found');
  if (recipientError || !lost || !found || lost.id!==review.recipient_report_id) throw new Error('Approved recipients unavailable');
  const desk=await loadDeskInfo(db);
  const key=`match-approved:${caseId}:round${review.approval_round}`;
  const outcomes=[];
  for (const [role,recipient,mail] of [
    ['lost',lost,approvedMatchEmail(lost.item_type,desk,review.approval_source,found.location,found.location_details,found.id)],
    ['found',found,approvedFinderEmail(found.item_type,desk,review.approval_source,found.location,found.location_details,found.id)],
  ] as const) {
    try { outcomes.push(await sendRecordedEmail({db,apiKey:Deno.env.get('RESEND_API_KEY'),eventKey:`${key}:${role}`,
      kind:'match_approved',reportId:review.report_id,to:recipient.contact_value,...mail})); }
    catch (failure) { outcomes.push({status:'pending',error:failure instanceof Error?failure.message:'Email could not be sent'}); }
  }
  if (outcomes.every(delivery=>delivery.status==='sent')) {
    const {error:statusError}=await db.from('itemtrace_reports').update({status:'notified'}).eq('id',review.report_id).eq('status','awaiting_notification');
    if (statusError) throw new Error('Email accepted, but notified status was not saved');
  }
  return {status:outcomes.every(delivery=>delivery.status==='sent')?'sent':'pending',
    error:outcomes.filter(delivery=>delivery.status!=='sent').map(delivery=>delivery.error).filter(Boolean).join('; ')||undefined};
}

async function notifyPublicClaim(db: ReturnType<typeof createClient>,claimId:string) {
  const {data:claim,error}=await db.from('itemtrace_public_claim_requests')
    .select('id,report_id,item_type,claimant_email,email_status').eq('id',claimId).single();
  if (error || !claim) throw new Error('Claim confirmation unavailable');
  const desk=await loadDeskInfo(db);
  const {data:claimedReport,error:claimedReportError}=await db.from('itemtrace_reports')
    .select('location,location_details').eq('id',claim.report_id).single();
  if (claimedReportError || !claimedReport) throw new Error('Claimed item location unavailable');
  const mail=claimConfirmationEmail(claim.item_type,claim.report_id,desk,claimedReport.location,claimedReport.location_details);
  const delivery=await sendRecordedEmail({db,apiKey:Deno.env.get('RESEND_API_KEY'),eventKey:`claim-confirmation:${claimId}`,
    kind:'claim_confirmation',reportId:claim.report_id,to:claim.claimant_email,...mail});
  if (delivery.status==='sent' && claim.email_status!=='sent') {
    const {error:saveError}=await db.from('itemtrace_public_claim_requests')
      .update({email_status:'sent',email_sent_at:new Date().toISOString(),email_message_id:delivery.provider_id}).eq('id',claimId);
    if (saveError) throw new Error('Email accepted, but claim receipt was not saved');
  }
  return delivery;
}

async function notifyThankYou(db: ReturnType<typeof createClient>,caseId:string,message:string) {
  const {data:review,error}=await db.from('itemtrace_review_cases').select('id,report_id,candidate_id,status').eq('id',caseId).single();
  if (error || !review || review.status!=='approved') throw new Error('Claimed case unavailable');
  const {data:rows,error:reportError}=await db.from('itemtrace_reports').select('id,report_type,item_type,contact_value').in('id',[review.report_id,review.candidate_id]);
  if (reportError) throw new Error('Could not prepare thank-you email');
  const found=rows?.find(row=>row.report_type==='found');
  if (!found) throw new Error('Finder contact unavailable');
  const mail=thankYouEmail(found.item_type,message,found.id);
  return sendRecordedEmail({db,apiKey:Deno.env.get('RESEND_API_KEY'),eventKey:`thank-you:${caseId}`,
    kind:'thank_you',reportId:review.report_id,to:found.contact_value,...mail});
}

async function analyzeReport(db: ReturnType<typeof createClient>, reportId: string,
  usage: {model:string;input_tokens:number;output_tokens:number}, model = 'gpt-4.1-mini') {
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
        apiKey:Deno.env.get('OPENAI_API_KEY'),description,candidates,usage,model,
        reserve:async () => { const {data,error} = await db.rpc('itemtrace_reserve_ai_call',{p_report_id:reportId,p_model:model,p_task:'ambiguity'});
          if (error) throw new Error('Could not check T4 model-call limit'); return data===true; },
      }));
    const topScore=result.scores.find(row=>row.report_id===result.top_candidate_id);
    const topCandidate=record.retrieval?.candidates?.find(row=>row.report_id===result.top_candidate_id);
    let keywordAssessment=null;
    if (topScore && topCandidate && topScore.score>=Number(settings.auto_approve_threshold.decimal_value)
      && needsAutoApprovalKeywordJudgment(record.standardized,topCandidate) && !topScore.model_assessment) {
      try {
        const judgments=await assessAmbiguousDescriptions({
          apiKey:Deno.env.get('OPENAI_API_KEY'),
          description:`Item type: ${record.standardized.original?.item_type||''}; Description: ${record.standardized.normalized_description||''}`,
          candidates:[{report_id:topCandidate.report_id,
            description:`Item type: ${topCandidate.item_type||''}; Description: ${topCandidate.description||''}`}],usage,model,purpose:'item_keyword',
          reserve:async()=>{const {data,error}=await db.rpc('itemtrace_reserve_ai_call',{
            p_report_id:reportId,p_model:model,p_task:'ambiguity'});
            if (error) throw new Error('Could not check T4 model-call limit');return data===true;},
        });
        keywordAssessment=judgments[topCandidate.report_id]||null;
      } catch { /* An unavailable judgment leaves the pair with a reviewer. */ }
    }
    const { data, error:saveError } = await db.rpc('itemtrace_apply_analysis',{ p_report_id:reportId,p_scores:result.scores,
      p_top_candidate_id:result.top_candidate_id,p_rule_version:result.rule_version,p_error:null });
    if (saveError) throw new Error('Could not save T4 analysis');
    if (data.status==='awaiting_review' && result.top_candidate_id) {
      const score=result.scores.find(row=>row.report_id===result.top_candidate_id);
      const candidate=record.retrieval?.candidates?.find(row=>row.report_id===result.top_candidate_id);
      if (!score || !candidate) return {...data,analysis:{ranked:result.scores,top_candidate_id:result.top_candidate_id}};
      let outcome;
      try {outcome=await applyAutoApproval({report:record.standardized,candidate,score,
        threshold:settings.auto_approve_threshold.decimal_value,modelUsed:result.model_used,keywordAssessment,
        recordReasons:async (reasons:string[])=>{
          const {error}=await db.rpc('itemtrace_record_auto_review_reasons',{p_report_id:reportId,p_reasons:reasons});
          if (error) throw new Error('Could not save auto-review reasons');
        },
        approve:async (conditions:Record<string,unknown>)=>{
          const {data:approval,error}=await db.rpc('itemtrace_auto_approve',{
            p_report_id:reportId,p_candidate_id:result.top_candidate_id,p_conditions:conditions});
          if (error) throw new Error('Could not record agent approval');
          return approval;
        },
        notify:(caseId:string)=>notifyApprovedMatch(db,caseId)});}
      catch {return {...data,analysis:{ranked:result.scores,top_candidate_id:result.top_candidate_id}};}
      return {...data,...outcome,analysis:{ranked:result.scores,top_candidate_id:result.top_candidate_id}};
    }
    return { ...data, analysis:{ ranked:result.scores, top_candidate_id:result.top_candidate_id } };
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : 'T4 analysis failed';
    const { data, error:holdError } = await db.rpc('itemtrace_apply_analysis',{p_report_id:reportId,p_scores:[],p_top_candidate_id:null,p_rule_version:'',p_error:reason});
    if (holdError) throw new Error('Could not hold T4 exception');
    return { ...data, error:reason };
  }
}

async function processReport(db: ReturnType<typeof createClient>, reportId: string,
  usage: {model:string;input_tokens:number;output_tokens:number}, model = 'gpt-4.1-mini') {
  const { data:report, error:readError } = await db.from('itemtrace_reports')
    .select('id,report_type,item_type,description,location,occurred_on,occurred_at,contact_method,contact_value,validation_status,status,created_at,photo_url,tags,photo_tagged_at,category')
    .eq('id',reportId).single();
  if (readError || !report || report.validation_status !== 'valid' || report.status==='suspended') throw new Error('Valid report unavailable');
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
      const aiTags=await analyzePhoto({bytes:await file.arrayBuffer(),mime,apiKey:Deno.env.get('OPENAI_API_KEY'),usage,model,
        reserve:async()=>{const {data,error}=await db.rpc('itemtrace_reserve_ai_call',{p_report_id:reportId,p_model:model,p_task:'photo_tags'});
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
  standardized.category=classifyCategory(report);
  let retrieval = null;
  let status = 'waiting_matching';
  if (settings.matching_enabled.enabled) {
    const limit = Math.min(10, Math.max(1, Number(settings.candidate_limit.number_value || 10)));
    const opposite = report.report_type === 'lost' ? 'found' : 'lost';
    const { data:candidates, error } = await db.from('itemtrace_reports')
      .select('id,report_type,item_type,description,location,occurred_on,occurred_at,standardized,created_at')
      .eq('report_type',opposite).eq('category',standardized.category)
      .in('status',['waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','notified']).neq('id',reportId)
      .order('created_at',{ascending:true}).limit(limit);
    if (error) {
      await db.rpc('itemtrace_apply_processing',{p_report_id:reportId,p_standardized:standardized,p_retrieval:null,p_status:'needs_review',p_error:'T3 candidate query failed'});
      throw new Error('Candidate query failed; case held for reviewer');
    }
    retrieval = { query_status:'succeeded', result_count:candidates.length,
      candidates:candidates.map(c => ({ report_id:c.id, report_type:c.report_type,item_type:c.item_type,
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
    const analysis = await analyzeReport(db,reportId,usage,model);
    if (report.report_type==='found' && analysis.status==='awaiting_review') {
      try { await notifyNewFound(db,reportId,analysis.candidate_id || analysis.analysis?.top_candidate_id); }
      catch { /* The report remains in review; the mail queue retains a failed attempt when possible. */ }
    }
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
  for (const row of pending || []) {
    if (row.status==='awaiting_analysis') {
      const analysis=await analyzeReport(db,row.id,usage);
      if (analysis.status==='awaiting_review') {
        try { await notifyNewFound(db,row.id,analysis.candidate_id || analysis.analysis?.top_candidate_id); }
        catch { /* A mail failure does not overwrite the match-review state. */ }
      }
    } else await processReport(db,row.id,usage);
    processed++;
  }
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
    const { data, error } = await db.from('itemtrace_settings').select('key').in('key', ['paused','matching_enabled','candidate_limit','review_threshold','auto_approve_threshold']);
    const ready = !error && data?.length === 5 && Boolean(Deno.env.get('OPENAI_API_KEY'));
    return answer(200, { ok: true, ready, model_ready:Boolean(Deno.env.get('OPENAI_API_KEY')),
      message: ready ? 'ItemTrace G3 is ready' : 'ItemTrace G3 migration or model secret is unavailable',
      statuses: ['needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','notified','claimed','claim_pending_pickup'] });
  }
  if (request.method !== 'POST') return answer(405, { ok: false, status: 'error', reasons: ['Method not allowed'], dry_run: false, ms: Math.round(performance.now() - started), usage });
  try {
    if (Number(request.headers.get('content-length') || 0) > 16000) return answer(413, { ok: false, status: 'error', reasons: ['Request too large'], dry_run: false, ms: Math.round(performance.now() - started), usage });
    const body = await request.json();
    const selected = selectModel(body);
    if (!selected.ok) return answer(400, { ok: false, status: 'error', reasons: [selected.reason], dry_run: body.dry_run === true, ms: Math.round(performance.now() - started), usage });
    const model = selected.model;
    const action = body.action || 'submit_report';
    const validation = action === 'submit_report' ? validateReport(body.dry_run === true
      ? normalizeDryRunReport(body.report ?? body) : body.report) : null;
    const reasons = validation ? Object.entries(validation.errors).map(([field, message]) => `${field}: ${message}`) : [];
    if (body.dry_run === true) {
      if (action !== 'submit_report') return answer(400, { ok:false, status:'error', reasons:['Settings cannot change in test mode'], dry_run:true, ms:Math.round(performance.now()-started), usage });
      usage.model = model;
      const suspension=implausibleItemReason(validation!.report.item_type);
      return answer(200, { ok: true, status: suspension ? 'suspended' : validation!.status,
        reasons:suspension ? [...reasons,suspension] : reasons, dry_run: true, ms: Math.round(performance.now() - started), usage });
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
      let delivery={status:'pending'} as {status:string;error?:string};
      try { delivery=await notifyPublicClaim(db,data.claim_id); }
      catch(error) { delivery={status:'pending',error:error instanceof Error?error.message:'Email could not be sent'}; }
      return answer(200,{ok:true,...data,email_status:delivery.status,email_error:delivery.error||null});
    }
    if (action === 'browse_public_reports') {
      const offset=Number(body.offset || 0);
      if (!Number.isInteger(offset) || offset<0 || offset>100000) return answer(400,{ok:false,status:'error',reasons:['Invalid page'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const db=createClient(projectUrl,key,{auth:{persistSession:false}});
      const {data:rows,error,count}=await db.from('itemtrace_reports')
        .select('id,report_type,item_type,category,tags,location,location_details,occurred_on,occurred_at,status,created_at,photo_url',{count:'exact'})
        .eq('validation_status','valid').neq('status','suspended').order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+49);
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
      const intakeSettings=await loadSettings(db);
      validation!.report.suspension_reason=implausibleItemReason(validation!.report.item_type,
        parseImplausibleItems(intakeSettings.implausible_items.text_value)) || '';
      const { data, error } = await db.rpc('itemtrace_submit_report', { p_owner_id:user.id, p_client_request_id:body.client_request_id, p_report:validation!.report, p_validation_status:validation!.status, p_validation_errors:validation!.errors });
      if (error) return answer(503, { ok:false, status:'error', reasons:['Could not save report; retry with the same request ID'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      let processing = null;
      if (validation!.status === 'valid' && ['validated','waiting_paused','waiting_matching'].includes(data.status)) {
        try { processing = await processReport(db,data.report_id,usage,model); }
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
        .select('id,report_type,item_type,description,location,location_details,occurred_on,occurred_at,status,created_at').eq('owner_id',user.id)
        .order('created_at',{ascending:false}).limit(50);
      if (error) throw new Error('Could not load your reports');
      const detailed = await Promise.all((reports || []).map(async r => ({
        report_id:r.id,report_type:r.report_type,item_type:r.item_type,description:r.description,location:r.location,location_details:r.location_details,
        occurred_on:r.occurred_on,occurred_at:r.occurred_at,status:r.status,created_at:r.created_at,
        clarification:await clarificationForReport(db,r.id,r.status),
      })));
      return answer(200,{ok:true,status:'ready',reports:detailed,dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_report_status') {
      if (typeof body.report_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.report_id))
        return answer(400,{ok:false,status:'error',reasons:['Valid report ID required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data:report,error} = await db.from('itemtrace_reports').select('id,report_type,item_type,description,location,location_details,occurred_on,occurred_at,status')
        .eq('id',body.report_id).eq('owner_id',user.id).maybeSingle();
      if (error) throw new Error('Could not load report status');
      if (!report) return answer(404,{ok:false,status:'error',reasons:['Report not found'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      return answer(200,{ok:true,status:report.status,report_id:report.id,report:{report_type:report.report_type,item_type:report.item_type,
        description:report.description,location:report.location,location_details:report.location_details,occurred_on:report.occurred_on,occurred_at:report.occurred_at},
        clarification:await clarificationForReport(db,report.id,report.status),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'submit_report_correction') {
      if (!uuid(body.report_id) || !body.fields || typeof body.fields !== 'object' || Array.isArray(body.fields))
        return answer(400,{ok:false,status:'error',reasons:['Report and correction fields are required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      if (body.student_note !== undefined && (typeof body.student_note !== 'string' || body.student_note.trim().length>500))
        return answer(400,{ok:false,status:'error',reasons:['Correction note must be 500 characters or fewer'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data:existing,error:existingError}=await db.from('itemtrace_reports')
        .select('id,owner_id,report_type,item_type,description,location,occurred_on,occurred_at,contact_method,contact_value,status,photo_url,tags,category').eq('id',body.report_id).eq('owner_id',user.id).single();
      if (existingError || !existing) return answer(404,{ok:false,status:'error',reasons:['Report not found'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const merged=correctionReport(existing,body.fields as Record<string,unknown>);
      const validation=validateReport(merged);
      if (validation.status!=='valid') return answer(400,{ok:false,status:'error',reasons:Object.entries(validation.errors).map(([field,message])=>`${field}: ${message}`),dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data,error}=await db.rpc('itemtrace_submit_report_correction',{p_owner_id:user.id,p_report_id:body.report_id,
        p_fields:permittedCorrectionFields(body.fields as Record<string,unknown>,existing),p_student_note:typeof body.student_note==='string'?body.student_note.trim():null});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      return answer(200,{ok:true,status:'needs_review',report_id:body.report_id,correction_id:data?.correction_id,
        message:'Your additional information was sent to a reviewer.',dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    const { data:reviewer, error:reviewerError } = await db.from('itemtrace_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
    if (reviewerError || !reviewer) return answer(403,{ ok:false, status:'error', reasons:['Reviewer access required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
    if (action === 'get_settings') {
      const settings = await loadSettings(db);
      return answer(200,{ ok:true, status:'ready', settings, dry_run:false, ms:Math.round(performance.now()-started), usage });
    }
    if (action === 'get_suspended_reports') {
      const {data:reports,error,count}=await db.from('itemtrace_reports')
        .select('id,report_type,item_type,description,location,location_details,occurred_on,created_at,suspension_reason',{count:'exact'})
        .eq('status','suspended').order('created_at',{ascending:true}).limit(100);
      if (error) throw new Error('Suspended reports unavailable');
      return answer(200,{ok:true,status:'ready',reports:reports||[],total:count||0});
    }
    if (action === 'restore_suspended_report' || action === 'delete_suspended_report') {
      if (!uuid(body.report_id)) return answer(400,{ok:false,reasons:['Valid suspended report ID required']});
      if (action === 'restore_suspended_report') {
        const {data,error}=await db.rpc('itemtrace_restore_suspended',{p_reviewer:user.id,p_report_id:body.report_id});
        if (error) return answer(409,{ok:false,reasons:[error.message]});
        if (data.status==='waiting_paused') {
          try {const processed=await processReport(db,body.report_id,usage);return answer(200,{ok:true,report_id:body.report_id,status:processed.status});}
          catch {return answer(503,{ok:false,report_id:body.report_id,reasons:['Report restored; processing needs reviewer follow-up']});}
        }
        return answer(200,{ok:true,...data});
      }
      const {data,error}=await db.rpc('itemtrace_delete_suspended',{p_reviewer:user.id,p_report_id:body.report_id});
      if (error) return answer(409,{ok:false,reasons:[error.message]});
      let photoCleanup='not_needed';
      if (typeof data.photo_url==='string' && /^itemtrace-photos\/[0-9a-f-]+\/[0-9a-f-]+\.(?:jpg|png)$/.test(data.photo_url)) {
        try {
          const {error:photoError}=await db.storage.from('itemtrace-photos').remove([data.photo_url.slice('itemtrace-photos/'.length)]);
          photoCleanup=photoError?'failed':'removed';
        } catch { photoCleanup='failed'; }
      }
      return answer(200,{ok:true,deleted:true,report_id:body.report_id,photo_cleanup:photoCleanup});
    }
    if (action === 'get_report_queue') {
      const filter = body.status_filter || 'all';
      const allowed = ['all','validated','needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification','notified','claimed','claim_pending_pickup','suspended'];
      if (!allowed.includes(filter)) return answer(400,{ok:false,status:'error',reasons:['Invalid report status filter'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const offset = Number(body.offset || 0);
      if (!Number.isInteger(offset) || offset<0 || offset>100000) return answer(400,{ok:false,status:'error',reasons:['Invalid report offset'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      let query = db.from('itemtrace_reports').select('id,report_type,item_type,description,location,location_details,occurred_on,validation_status,validation_errors,status,suspension_reason,category,retrieval,created_at,photo_url,tags',{count:'exact'});
      if (filter!=='all') query = query.eq('status',filter);
      const {data:reports,error,count} = await query.order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+49);
      if (error) throw new Error('Report queue unavailable');
      const ids = (reports || []).map(r => r.id);
      const {data:history,error:historyError} = ids.length ? await db.from('itemtrace_report_status_history')
        .select('id,report_id,from_status,to_status,changed_at,actor_type,details').in('report_id',ids).order('id',{ascending:true}) : {data:[],error:null};
      if (historyError) throw new Error('Report status history unavailable');
      const {data:claims,error:claimError}=ids.length?await db.from('itemtrace_claims')
        .select('report_id,recipient_report_id,claimed_by,claimed_at').in('report_id',ids):{data:[],error:null};
      if (claimError) throw new Error('Claim history unavailable');
      const {data:publicClaims,error:publicClaimError}=ids.length?await db.from('itemtrace_public_claim_requests')
        .select('report_id,requested_at,email_status').in('report_id',ids):{data:[],error:null};
      if (publicClaimError) throw new Error('Public claim history unavailable');
      const {data:audit,error:auditError}=ids.length?await db.from('itemtrace_report_audit')
        .select('id,report_id,event_type,actor_role,from_status,to_status,reason,created_at').in('report_id',ids).order('id',{ascending:true}):{data:[],error:null};
      if (auditError) throw new Error('Report audit unavailable');
      const claimByReport=Object.fromEntries((claims||[]).map(claim=>[claim.report_id,claim]));
      const publicClaimByReport=Object.fromEntries((publicClaims||[]).map(claim=>[claim.report_id,claim]));
      const byReport: Record<string,unknown[]> = {};
      for (const entry of history || []) (byReport[entry.report_id] ||= []).push(entry);
      const auditByReport: Record<string,unknown[]> = {};
      for (const entry of audit || []) (auditByReport[entry.report_id] ||= []).push(entry);
      const items = (reports || []).map(r => ({ report_id:r.id,report_type:r.report_type,item_type:r.item_type,
        description:r.description,location:r.location,location_details:r.location_details,occurred_on:r.occurred_on,validation_status:r.validation_status,
        suspension_reason:r.suspension_reason,
        validation_errors:r.validation_errors,status:r.status,category:r.category,photo_url:r.photo_url,tags:r.tags,
        candidate_count:Number(r.retrieval?.result_count || 0),created_at:r.created_at,status_history:byReport[r.id] || [],audit:auditByReport[r.id] || [],
        claim:claimByReport[r.id]||null,public_claim:publicClaimByReport[r.id]||null }));
      return answer(200,{ok:true,status:'ready',items,total:count || 0,next_offset:offset+items.length<(count || 0) ? offset+items.length : null,
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_clarification_queue') {
      const {data:cases,error}=await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,review_round,status,decision_reason,decided_at,created_at')
        .eq('status','needs_clarification').order('decided_at',{ascending:true}).limit(50);
      if (error) throw new Error('Clarification queue unavailable');
      const ids=(cases||[]).map(row=>row.report_id);
      const {data:reports,error:reportError}=ids.length?await db.from('itemtrace_reports')
        .select('id,report_type,item_type,description,location,location_details,occurred_on,occurred_at,status,validation_errors,tags,category').in('id',ids):{data:[],error:null};
      if (reportError) throw new Error('Clarification reports unavailable');
      const {data:corrections,error:correctionError}=ids.length?await db.from('itemtrace_report_corrections')
        .select('id,report_id,submitted_by,submitted_role,status,proposed_fields,student_note,created_at').in('report_id',ids).eq('status','pending'):{data:[],error:null};
      if (correctionError) throw new Error('Pending corrections unavailable');
      const {data:exceptions,error:exceptionError}=ids.length?await db.from('itemtrace_exception_cases')
        .select('report_id,reason,source_task,status').in('report_id',ids).eq('source_task','T5').eq('status','pending'):{data:[],error:null};
      if (exceptionError) throw new Error('Clarification reasons unavailable');
      const byId=Object.fromEntries((reports||[]).map(row=>[row.id,row]));
      const correctionByReport=Object.fromEntries((corrections||[]).map(row=>[row.report_id,row]));
      const exceptionByReport=Object.fromEntries((exceptions||[]).map(row=>[row.report_id,row]));
      const activeCases=latestActiveClarificationCases(cases||[],reports||[],exceptions||[]);
      return answer(200,{ok:true,status:'ready',cases:activeCases.map(row=>({...row,decision_reason:exceptionByReport[row.report_id]?.reason || row.decision_reason,
        report:byId[row.report_id]||null,correction:correctionByReport[row.report_id]||null})),
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'review_report_correction') {
      if (!uuid(body.report_id) || (body.correction_id!==null && body.correction_id!==undefined && !uuid(body.correction_id))
        || !['resume','request_more'].includes(String(body.decision)) || typeof body.reason!=='string' || !body.reason.trim())
        return answer(400,{ok:false,status:'error',reasons:['Report, decision, and reason are required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data:existing,error:existingError}=await db.from('itemtrace_reports')
        .select('id,report_type,item_type,description,location,occurred_on,occurred_at,contact_method,contact_value,status,photo_url,tags,category').eq('id',body.report_id).single();
      if (existingError || !existing) return answer(404,{ok:false,status:'error',reasons:['Report not found'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const merged=correctionReport(existing,(body.fields && typeof body.fields==='object' && !Array.isArray(body.fields)) ? body.fields as Record<string,unknown> : {});
      const validation=validateReport(merged);
      if (body.decision==='resume' && validation.status!=='valid')
        return answer(400,{ok:false,status:'error',reasons:Object.entries(validation.errors).map(([field,message])=>`${field}: ${message}`),dry_run:false,ms:Math.round(performance.now()-started),usage});
      const fields=permittedCorrectionFields((body.fields && typeof body.fields==='object' && !Array.isArray(body.fields)) ? body.fields as Record<string,unknown> : {},existing);
      const {data,error}=await db.rpc('itemtrace_apply_clarification',{p_reviewer:user.id,p_report_id:body.report_id,
        p_correction_id:body.correction_id || null,p_decision:body.decision,p_fields:fields,
        p_validation_status:validation.status,p_validation_errors:validation.errors,p_reason:body.reason.trim()});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      let processing=null;
      if (data?.status==='waiting_matching') {
        try { processing=await processReport(db,body.report_id,usage); }
        catch { return answer(503,{ok:false,status:'error',report_id:body.report_id,reasons:['Correction saved, but processing needs reviewer follow-up'],dry_run:false,ms:Math.round(performance.now()-started),usage}); }
      }
      return answer(200,{ok:true,status:processing?.status || data?.status,report_id:body.report_id,processed:!!processing,
        message:body.decision==='resume'?'Correction accepted and processing resumed.':'The report remains waiting for more information.',
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_review_queue') {
      const { error:overdueError } = await db.rpc('itemtrace_mark_overdue_reviews');
      if (overdueError) throw new Error('Could not reconcile overdue reviews');
      const { data:cases, error } = await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,review_round,status,created_at,review_due_at,auto_review_reasons,reversed_at,reversal_reason').eq('status','pending').order('created_at',{ascending:true}).limit(50);
      if (error) throw new Error('Review queue unavailable');
      const { data:scores, error:scoreError } = cases?.length ? await db.from('itemtrace_match_scores')
        .select('report_id,review_round,candidate_id,score,plausible,evidence,contradictions,unknowns,model_assessment,rule_version,checked_settings')
        .in('report_id',(cases || []).map(c => c.report_id)) : {data:[],error:null};
      if (scoreError) throw new Error('Review scores unavailable');
      const reportIds = [...new Set([...(cases || []).flatMap(c => [c.report_id,c.candidate_id]),...(scores || []).map(s => s.candidate_id)])];
      const { data:reports, error:reportError } = reportIds.length ? await db.from('itemtrace_reports')
        .select('id,report_type,item_type,description,location,location_details,occurred_on,occurred_at,standardized,status,photo_url,tags').in('id',reportIds) : {data:[],error:null};
      if (reportError) throw new Error('Review evidence unavailable');
      const byId = Object.fromEntries((reports || []).map(r => [r.id,r]));
      return answer(200,{ok:true,status:'ready',cases:(cases || []).map(c => ({...c,report:byId[c.report_id],candidate:byId[c.candidate_id],
        ranked:(scores || []).filter(s => s.report_id===c.report_id && s.review_round===c.review_round).sort((a,b) => b.score-a.score).map(s => ({...s,candidate:byId[s.candidate_id]}))})),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_auto_approved_cases') {
      const {data:cases,error}=await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,auto_score,auto_conditions,auto_approved_at,approval_round')
        .eq('status','approved').eq('approval_source','agent').order('auto_approved_at',{ascending:false}).limit(50);
      if (error) throw new Error('Auto-approved cases unavailable');
      const ids=[...new Set((cases||[]).flatMap(c=>[c.report_id,c.candidate_id]))];
      const {data:reports,error:reportError}=ids.length?await db.from('itemtrace_reports')
        .select('id,item_type,report_type,status,location,location_details,occurred_on').in('id',ids):{data:[],error:null};
      if (reportError) throw new Error('Auto-approved reports unavailable');
      const byId=Object.fromEntries((reports||[]).map(r=>[r.id,r]));
      return answer(200,{ok:true,cases:(cases||[]).filter(c=>['awaiting_notification','notified'].includes(byId[c.report_id]?.status))
        .map(c=>({...c,report:byId[c.report_id],candidate:byId[c.candidate_id]}))});
    }
    if (action === 'reverse_auto_approval') {
      if (typeof body.case_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.case_id)
        || typeof body.reason!=='string' || !body.reason.trim() || body.reason.length>1000)
        return answer(400,{ok:false,reasons:['Case and reversal reason required']});
      const {data,error}=await db.rpc('itemtrace_reverse_auto_approval',{
        p_reviewer:user.id,p_case_id:body.case_id,p_reason:body.reason.trim()});
      if (error) return answer(409,{ok:false,reasons:[error.message]});
      return answer(200,{ok:true,...data});
    }
    if (action === 'get_auto_approved_cases') {
      const {data:cases,error}=await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,auto_score,auto_conditions,auto_approved_at,approval_round')
        .eq('status','approved').eq('approval_source','agent').order('auto_approved_at',{ascending:false}).limit(50);
      if (error) throw new Error('Auto-approved cases unavailable');
      const ids=[...new Set((cases||[]).flatMap(c=>[c.report_id,c.candidate_id]))];
      const {data:reports,error:reportError}=ids.length?await db.from('itemtrace_reports')
        .select('id,item_type,report_type,status,location,location_details,occurred_on').in('id',ids):{data:[],error:null};
      if (reportError) throw new Error('Auto-approved reports unavailable');
      const byId=Object.fromEntries((reports||[]).map(r=>[r.id,r]));
      return answer(200,{ok:true,cases:(cases||[]).filter(c=>['awaiting_notification','notified'].includes(byId[c.report_id]?.status))
        .map(c=>({...c,report:byId[c.report_id],candidate:byId[c.candidate_id]}))});
    }
    if (action === 'reverse_auto_approval') {
      if (typeof body.case_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.case_id)
        || typeof body.reason!=='string' || !body.reason.trim() || body.reason.length>1000)
        return answer(400,{ok:false,reasons:['Case and reversal reason required']});
      const {data,error}=await db.rpc('itemtrace_reverse_auto_approval',{
        p_reviewer:user.id,p_case_id:body.case_id,p_reason:body.reason.trim()});
      if (error) return answer(409,{ok:false,reasons:[error.message]});
      return answer(200,{ok:true,...data});
    }
    if (action === 'record_match_decision') {
      if (typeof body.case_id!=='string' || !['approved','rejected','needs_clarification'].includes(body.decision)
        || typeof body.reason!=='string' || !body.reason.trim()) return answer(400,{ok:false,status:'error',reasons:['Case, decision, and reason required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      if (body.decision==='approved') {
        const {data:caseRow,error:caseError}=await db.from('itemtrace_review_cases').select('report_id,candidate_id').eq('id',body.case_id).single();
        if (caseError || !caseRow) return answer(404,{ok:false,reasons:['Review case unavailable']});
        const {data:lostReport,error:lostError}=await db.from('itemtrace_reports').select('id').in('id',[caseRow.report_id,caseRow.candidate_id]).eq('report_type','lost').single();
        if (lostError || !lostReport || body.recipient_report_id!==lostReport.id) return answer(400,{ok:false,reasons:['Choose the lost report as notification recipient']});
      }
      const {data,error} = await db.rpc('itemtrace_record_match_decision',{p_reviewer:user.id,p_case_id:body.case_id,
        p_decision:body.decision,p_reason:body.reason.trim(),p_recipient_report_id:body.decision==='approved' ? body.recipient_report_id : null});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      let delivery=null;
      if (body.decision==='approved') {
        try { delivery=await notifyApprovedMatch(db,body.case_id); }
        catch(error) { delivery={status:'pending',error:error instanceof Error?error.message:'Email could not be sent'}; }
      }
      return answer(200,{ok:true,...data,report_status:delivery?.status==='sent'?'notified':data.report_status,email_status:delivery?.status||null,email_error:delivery?.error||null,
        pickup_message:body.decision==='approved'?'請帶學生證或身分證到失物招領處領取':null,
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_claimable_cases') {
      const {data:reports,error:reportError}=await db.from('itemtrace_reports')
        .select('id,item_type,location,location_details').eq('status','notified').order('created_at',{ascending:false}).limit(50);
      if (reportError) throw new Error('Approved report statuses unavailable');
      const ids=(reports||[]).map(row=>row.id);
      const {data:cases,error}=ids.length?await db.from('itemtrace_review_cases')
        .select('id,report_id,candidate_id,recipient_report_id,decided_at').in('report_id',ids).eq('status','approved'):{data:[],error:null};
      if (error) throw new Error('Approved cases unavailable');
      const byId=Object.fromEntries((reports||[]).map(row=>[row.id,row]));
      return answer(200,{ok:true,status:'ready',cases:(cases||[]).sort((a,b)=>String(b.decided_at).localeCompare(String(a.decided_at)))
        .map(row=>({...row,item_type:byId[row.report_id].item_type,
          location:byId[row.report_id].location,location_details:byId[row.report_id].location_details})),dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'mark_claimed') {
      if (typeof body.case_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.case_id)
        || body.identity_checked_in_person!==true || (body.thank_you_message!==undefined && (typeof body.thank_you_message!=='string' || body.thank_you_message.trim().length>500
          || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(body.thank_you_message) || /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.test(body.thank_you_message))))
        return answer(400,{ok:false,status:'error',reasons:['Approved case, in-person ID confirmation, and a short optional thank-you are required'],dry_run:false,ms:Math.round(performance.now()-started),usage});
      const {data,error}=await db.rpc('itemtrace_mark_claimed',{p_reviewer:user.id,p_case_id:body.case_id,p_identity_checked:true});
      if (error) return answer(409,{ok:false,status:'error',reasons:[error.message],dry_run:false,ms:Math.round(performance.now()-started),usage});
      let delivery=null;
      const thanks=typeof body.thank_you_message==='string'?body.thank_you_message.trim():'';
      if (thanks) {
        const {error:saveError}=await db.from('itemtrace_claims').update({thank_you_message:thanks}).eq('case_id',body.case_id);
        if (saveError) delivery={status:'pending',error:'Thank-you message could not be saved'};
        else try {delivery=await notifyThankYou(db,body.case_id,thanks);}
        catch(error) {delivery={status:'pending',error:error instanceof Error?error.message:'Thank-you email could not be sent'};}
      }
      return answer(200,{ok:true,...data,thank_you_email_status:delivery?.status||null,thank_you_email_error:delivery?.error||null,
        dry_run:false,ms:Math.round(performance.now()-started),usage});
    }
    if (action === 'get_email_queue') {
      const {data:messages,error}=await db.from('itemtrace_email_deliveries')
        .select('id,kind,subject,delivery_status,last_attempt_status,last_error,attempt_count,created_at')
        .eq('delivery_status','pending').order('created_at',{ascending:true}).limit(50);
      if (error) throw new Error('Email queue unavailable');
      return answer(200,{ok:true,messages});
    }
    if (action === 'send_pending_approved') {
      const {data:reports,error:reportError}=await db.from('itemtrace_reports').select('id').eq('status','awaiting_notification').limit(20);
      if (reportError) throw new Error('Approved notices unavailable');
      const ids=(reports||[]).map(row=>row.id);
      const {data:cases,error:caseError}=ids.length?await db.from('itemtrace_review_cases').select('id').in('report_id',ids).eq('status','approved'):{data:[],error:null};
      if (caseError) throw new Error('Approved cases unavailable');
      let sent=0,pending=0;
      for (const row of cases||[]) {
        try {const result=await notifyApprovedMatch(db,row.id); if (result.status==='sent') sent++; else pending++;}
        catch {pending++;}
      }
      return answer(200,{ok:true,sent,pending});
    }
    if (action === 'retry_email') {
      if (typeof body.email_id!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.email_id))
        return answer(400,{ok:false,reasons:['Valid email ID required']});
      const {data:message,error}=await db.from('itemtrace_email_deliveries').select('*').eq('id',body.email_id).single();
      if (error || !message || message.delivery_status!=='pending') return answer(404,{ok:false,reasons:['Pending email not found']});
      if (message.kind==='match_approved') {
        const caseId=/^match-approved:([0-9a-f-]{36})/.exec(message.event_key)?.[1];
        if (!caseId) return answer(409,{ok:false,reasons:['Match case unavailable']});
        const {data:caseRow}=await db.from('itemtrace_review_cases').select('status,approval_round').eq('id',caseId).single();
        if (caseRow?.status!=='approved' || (message.event_key.includes(':round') &&
          !message.event_key.includes(`:round${caseRow.approval_round}:`)))
          return answer(409,{ok:false,reasons:['Approval was reversed or superseded']});
        const result=await notifyApprovedMatch(db,caseId);
        return answer(200,{ok:true,email_status:result.status,email_error:result.error||null});
      }
      const delivery=await sendRecordedEmail({db,apiKey:Deno.env.get('RESEND_API_KEY'),eventKey:message.event_key,kind:message.kind,
        reportId:message.report_id,to:message.recipient_email,subject:message.subject,text:message.body_text});
      if (delivery.status==='sent' && message.kind==='claim_confirmation') {
        const claimId=message.event_key.slice('claim-confirmation:'.length);
        const {error:claimError}=await db.from('itemtrace_public_claim_requests')
          .update({email_status:'sent',email_sent_at:new Date().toISOString(),email_message_id:delivery.provider_id}).eq('id',claimId).eq('email_status','pending');
        if (claimError) throw new Error('Email accepted, but claim receipt was not saved');
      }
      return answer(200,{ok:true,email_status:delivery.status,email_error:delivery.error||null});
    }
    if (action === 'change_implausible_items') {
      if (typeof body.items!=='string' || typeof body.reason!=='string' || !body.reason.trim())
        return answer(400,{ok:false,reasons:['Item list and reason required']});
      let items;
      try {items=parseImplausibleItems(body.items).join(', ');}
      catch(error) {return answer(400,{ok:false,reasons:[error instanceof Error?error.message:'Invalid item list']});}
      const {error}=await db.rpc('itemtrace_change_implausible_items',{
        p_reviewer:user.id,p_items:items,p_reason:body.reason.trim()});
      if (error) return answer(409,{ok:false,reasons:[error.message]});
      return answer(200,{ok:true,status:'ready',settings:await loadSettings(db)});
    }
    if (action === 'change_setting') {
      if (!['paused','matching_enabled','candidate_limit','review_threshold','auto_approve_threshold'].includes(body.key) || typeof body.reason !== 'string' || !body.reason.trim()) return answer(400,{ ok:false, status:'error', reasons:['Setting and reason required'], dry_run:false, ms:Math.round(performance.now()-started), usage });
      const bool = ['candidate_limit','review_threshold','auto_approve_threshold'].includes(body.key) ? null : body.enabled;
      const number = body.key === 'candidate_limit' ? body.number_value : null;
      const decimal = ['review_threshold','auto_approve_threshold'].includes(body.key) ? body.decimal_value : null;
      if (body.key === 'candidate_limit' ? !Number.isInteger(number) || number < 1 || number > 10
        : ['review_threshold','auto_approve_threshold'].includes(body.key) ? typeof decimal!=='number' || decimal<(body.key==='auto_approve_threshold'?0.7:0.3) || decimal>1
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
