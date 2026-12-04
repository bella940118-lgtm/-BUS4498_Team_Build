const tokens=value=>new Set(String(value||'').toLowerCase().match(/[a-z0-9]+/g)||[]);
const meaningful=new Set(['a','all','an','and','are','at','for','found','had','has','have','here','in','inside','is','it','item','just','like','looked','looks','lost','my','near','of','on','one','outside','please','really','some','that','the','there','these','this','those','very','was','were','with','small','large']);
const materials=new Set(['canvas','cotton','fabric','leather','metal','plastic','rubber','wood','wool']);
const colors=new Set(['black','blue','brown','green','grey','gray','orange','pink','purple','red','silver','tan','white','yellow']);
const location=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?Date.parse(`${value}T00:00:00Z`):NaN;
const comparableTags=tags=>(tags||[]).filter(tag=>['color','shape_style','distinctive_feature','brand_model'].includes(tag.kind))
  .map(tag=>`${tag.kind}:${String(tag.value||'').trim().toLowerCase()}`).sort();

const reportText=(item,standardized)=>`${item.item_type||standardized.original?.item_type||''} ${item.description||standardized.normalized_description||''}`.trim();
const itemWords=(item,standardized)=>[...tokens(item.item_type||standardized.original?.item_type)]
  .filter(word=>!meaningful.has(word)&&!colors.has(word)&&!materials.has(word));
const namesItem=phrase=>[...tokens(phrase)].some(word=>!meaningful.has(word)&&!colors.has(word)&&!materials.has(word));

export function needsAutoApprovalKeywordJudgment(report,candidate) {
  const left=report.standardized||report,right=candidate.standardized||candidate;
  const leftWords=tokens(reportText(report,left)),rightWords=tokens(reportText(candidate,right));
  const shared=[...new Set([...itemWords(report,left),...itemWords(candidate,right)])]
    .filter(word=>leftWords.has(word)&&rightWords.has(word));
  return !shared.length;
}

export function autoApprovalAssessment(report,candidate,score,threshold,modelUsed=false,keywordAssessment=null) {
  const reasons=[];
  const left=report.standardized||report;
  const right=candidate.standardized||candidate;
  const leftWords=tokens(reportText(report,left));
  const rightWords=tokens(reportText(candidate,right));
  const sharedItem=[...new Set([...itemWords(report,left),...itemWords(candidate,right)])]
    .filter(word=>leftWords.has(word)&&rightWords.has(word));
  const leftColor=new Set((left.colours||[]).map(value=>String(value).toLowerCase()));
  const rightColor=new Set((right.colours||[]).map(value=>String(value).toLowerCase()));
  const sharedColor=[...leftColor].filter(value=>rightColor.has(value));
  const sharedDescription=[...leftWords].filter(word=>rightWords.has(word)&&!meaningful.has(word)&&!sharedItem.includes(word));
  const modelJudgment=keywordAssessment||score.model_assessment;
  const groundedModelSupport=modelJudgment?.supported===true &&
    String(modelJudgment.new_phrase||'').trim().length>0 && String(modelJudgment.candidate_phrase||'').trim().length>0 &&
    namesItem(modelJudgment.new_phrase)&&namesItem(modelJudgment.candidate_phrase)&&
    reportText(report,left).toLowerCase().includes(String(modelJudgment.new_phrase).trim().toLowerCase()) &&
    reportText(candidate,right).toLowerCase().includes(String(modelJudgment.candidate_phrase).trim().toLowerCase());
  const keywordMatch=sharedItem.length>0 ? sharedDescription.length>0 : groundedModelSupport;
  const leftTags=comparableTags(left.tags||report.tags),rightTags=comparableTags(right.tags||candidate.tags);
  const tagsExact=JSON.stringify(leftTags)===JSON.stringify(rightTags);
  const sameCategory=Boolean(left.category)&&left.category===right.category;
  const sameLocation=Boolean(location(left.location))&&location(left.location)===location(right.location);
  const leftDate=day(left.occurred_on),rightDate=day(right.occurred_on);
  const datesKnown=Number.isFinite(leftDate)&&Number.isFinite(rightDate);
  const daysApart=datesKnown?Math.abs(leftDate-rightDate)/86400000:null;
  const lostDate=left.report_type==='lost'?leftDate:rightDate;
  const foundDate=left.report_type==='found'?leftDate:rightDate;
  const datesFit=datesKnown&&daysApart<=7&&foundDate>=lostDate;
  if (!sameCategory) reasons.push('Category differs');
  if (!sharedColor.length) reasons.push('Color does not clearly match');
  if (!keywordMatch) reasons.push('Item keywords or description do not clearly match');
  if (score.contradictions?.length) reasons.push('Matching evidence has contradictions');
  if (!tagsExact) reasons.push('Labels almost match but are not identical');
  if (!sameLocation) reasons.push('Location differs');
  if (!datesKnown) reasons.push('Report dates are incomplete');
  else if (!datesFit) reasons.push(foundDate<lostDate?'Found date precedes the loss':`Found ${daysApart} days after the loss`);
  if (modelUsed && !score.model_assessment && !keywordAssessment) reasons.push('AI judgment flagged ambiguous wording');
  else if (score.model_assessment?.supported===false || (modelJudgment && !groundedModelSupport && !sharedItem.length)) reasons.push('AI judgment did not support the item match');
  if (!score.plausible) reasons.push('Matching rules did not confirm a plausible pair');
  if (Number(score.score)<Number(threshold)) reasons.push(`Score ${score.score} is below auto-approve threshold ${threshold}`);
  return {approved:reasons.length===0,reasons,score:Number(score.score),conditions:{
    same_category:sameCategory,matching_color:sharedColor,matching_item_keywords:sharedItem,
    shared_description_keywords:sharedDescription,model_supported_item_match:!sharedItem.length&&groundedModelSupport,
    same_location:sameLocation,days_apart:daysApart,
    dates_within_7_days:datesFit,exact_labels:tagsExact,no_ai_ambiguity:!modelJudgment||groundedModelSupport,
    threshold:Number(threshold),
  }};
}

export async function applyAutoApproval({report,candidate,score,threshold,modelUsed=false,
  keywordAssessment=null,recordReasons,approve,notify}) {
  const assessment=autoApprovalAssessment(report,candidate,score,threshold,modelUsed,keywordAssessment);
  await recordReasons(assessment.reasons);
  if (!assessment.approved) return {status:'awaiting_review',assessment};
  let approval;
  try {approval=await approve(assessment.conditions);} catch { /* A failed approval stays with a reviewer. */ }
  if (!approval?.case_id) {
    await recordReasons(['Automatic approval could not be recorded; reviewer decision required']);
    return {status:'awaiting_review',assessment};
  }
  let delivery={status:'pending'};
  try {delivery=await notify(approval.case_id);} catch { /* An unsent notice remains pending. */ }
  return {status:delivery.status==='sent'?'notified':'awaiting_notification',assessment,
    auto_approved:true,email_status:delivery.status};
}
