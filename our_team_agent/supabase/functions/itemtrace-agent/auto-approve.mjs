const tokens=value=>new Set(String(value||'').toLowerCase().match(/[a-z0-9]+/g)||[]);
const meaningful=new Set(['a','an','and','at','for','in','item','lost','found','my','of','on','the','with','small','large']);
const location=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?Date.parse(`${value}T00:00:00Z`):NaN;
const comparableTags=tags=>(tags||[]).filter(tag=>['color','shape_style','distinctive_feature','brand_model'].includes(tag.kind))
  .map(tag=>`${tag.kind}:${String(tag.value||'').trim().toLowerCase()}`).sort();

export function autoApprovalAssessment(report,candidate,score,threshold,modelUsed=false) {
  const reasons=[];
  const left=report.standardized||report;
  const right=candidate.standardized||candidate;
  const leftType=tokens(report.item_type||left.original?.item_type);
  const rightType=tokens(candidate.item_type||right.original?.item_type);
  const sharedItem=[...leftType].filter(word=>rightType.has(word)&&!meaningful.has(word));
  const leftColor=new Set((left.colours||[]).map(value=>String(value).toLowerCase()));
  const rightColor=new Set((right.colours||[]).map(value=>String(value).toLowerCase()));
  const sharedColor=[...leftColor].filter(value=>rightColor.has(value));
  const leftWords=tokens(left.normalized_description||report.description);
  const rightWords=tokens(right.description||candidate.description);
  const sharedDescription=[...leftWords].filter(word=>rightWords.has(word)&&!meaningful.has(word)&&!leftColor.has(word));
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
  if (!sharedItem.length || sharedDescription.length<2) reasons.push('Item keywords or description do not clearly match');
  if (!tagsExact) reasons.push('Labels almost match but are not identical');
  if (!sameLocation) reasons.push('Location differs');
  if (!datesKnown) reasons.push('Report dates are incomplete');
  else if (!datesFit) reasons.push(foundDate<lostDate?'Found date precedes the loss':`Found ${daysApart} days after the loss`);
  if (modelUsed || score.model_assessment) reasons.push('AI judgment flagged ambiguous wording');
  if (!score.plausible) reasons.push('Matching rules did not confirm a plausible pair');
  if (Number(score.score)<Number(threshold)) reasons.push(`Score ${score.score} is below auto-approve threshold ${threshold}`);
  return {approved:reasons.length===0,reasons,score:Number(score.score),conditions:{
    same_category:sameCategory,matching_color:sharedColor,matching_item_keywords:sharedItem,
    shared_description_keywords:sharedDescription,same_location:sameLocation,days_apart:daysApart,
    dates_within_7_days:datesFit,exact_labels:tagsExact,no_ai_ambiguity:!modelUsed&&!score.model_assessment,
    threshold:Number(threshold),
  }};
}

export async function applyAutoApproval({report,candidate,score,threshold,modelUsed=false,
  recordReasons,approve,notify}) {
  const assessment=autoApprovalAssessment(report,candidate,score,threshold,modelUsed);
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
