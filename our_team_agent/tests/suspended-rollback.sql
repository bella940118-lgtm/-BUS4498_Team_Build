-- Run against a configured ItemTrace database. All test rows roll back.
begin;
do $$
declare owner_id uuid; reviewer_id uuid; removed_id uuid; restored_id uuid; result jsonb;
begin
  select user_id into reviewer_id from public.itemtrace_reviewers limit 1;
  select r.owner_id into owner_id from public.itemtrace_reports r limit 1;
  if reviewer_id is null or owner_id is null then raise exception 'Test owner or reviewer missing'; end if;
  perform public.itemtrace_change_implausible_items(reviewer_id,'yacht, boat, house','Rollback test');
  if (select text_value from public.itemtrace_settings where key='implausible_items')<>'yacht, boat, house'
    then raise exception 'Reviewer item-list edit failed'; end if;
  result:=public.itemtrace_submit_report(owner_id,gen_random_uuid(),
    jsonb_build_object('report_type','lost','item_type','yacht','description','Test moderation item',
      'location','Campus','occurred_on','2026-12-04','occurred_at','12:00',
      'contact_method','email','contact_value','test@example.com',
      'suspension_reason','Implausible item type: yacht'),'valid','{}'::jsonb);
  removed_id:=(result->>'report_id')::uuid;
  if result->>'status'<>'suspended' then raise exception 'Suspended insert failed'; end if;
  if exists(select 1 from public.itemtrace_review_cases where report_id=removed_id or candidate_id=removed_id)
    or exists(select 1 from public.itemtrace_match_scores where report_id=removed_id or candidate_id=removed_id)
    or exists(select 1 from public.itemtrace_email_deliveries where report_id=removed_id)
    then raise exception 'Suspended report has downstream records'; end if;
  perform public.itemtrace_delete_suspended(reviewer_id,removed_id);
  if exists(select 1 from public.itemtrace_reports where id=removed_id)
    or exists(select 1 from public.itemtrace_report_status_history where report_id=removed_id)
    then raise exception 'Suspended delete left dependent rows'; end if;
  result:=public.itemtrace_submit_report(owner_id,gen_random_uuid(),
    jsonb_build_object('report_type','lost','item_type','house','description','Test false positive',
      'location','Campus','occurred_on','2026-12-04','occurred_at','12:00',
      'contact_method','email','contact_value','test@example.com',
      'suspension_reason','Implausible item type: house'),'valid','{}'::jsonb);
  restored_id:=(result->>'report_id')::uuid;
  result:=public.itemtrace_restore_suspended(reviewer_id,restored_id);
  if result->>'status'<>'waiting_paused' or exists(select 1 from public.itemtrace_reports
    where id=restored_id and (status='suspended' or suspension_reason<>''))
    then raise exception 'Suspended restore failed'; end if;
end $$;
rollback;
