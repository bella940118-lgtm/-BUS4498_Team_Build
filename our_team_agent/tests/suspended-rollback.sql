-- Run against a configured ItemTrace database. All test rows roll back.
begin;
do $$
declare owner_id uuid; reviewer_id uuid; removed_id uuid; restored_id uuid; test_id uuid; result jsonb; concept text;
begin
  select user_id into reviewer_id from public.itemtrace_reviewers limit 1;
  select r.owner_id into owner_id from public.itemtrace_reports r limit 1;
  if reviewer_id is null or owner_id is null then raise exception 'Test owner or reviewer missing'; end if;
  perform public.itemtrace_change_implausible_items(reviewer_id,'yacht, boat, house','Rollback test');
  if (select text_value from public.itemtrace_settings where key='implausible_items')<>'yacht, boat, house'
    then raise exception 'Reviewer item-list edit failed'; end if;
  -- Restore the seeded list within the transaction and use the real intake RPC.
  perform public.itemtrace_change_implausible_items(reviewer_id,
    'yacht, boat, house, apartment, condo, car, motorcycle, truck, piano, sofa, refrigerator',
    'Rollback test of seeded list');
  for concept in select trim(value) from unnest(string_to_array(
    'yacht,boat,house,apartment,condo,car,motorcycle,truck,piano,sofa,refrigerator',',')) as value loop
    result:=public.itemtrace_submit_report(owner_id,gen_random_uuid(),
      jsonb_build_object('report_type','lost','item_type',concept,'description','Intake gate test',
        'location','Campus','occurred_on','2026-12-04','occurred_at','12:00',
        'contact_method','email','contact_value','test@example.com'),'valid','{}'::jsonb);
    test_id:=(result->>'report_id')::uuid;
    if result->>'status'<>'suspended' or not exists(select 1 from public.itemtrace_reports
      where id=test_id and status='suspended' and suspension_reason='Implausible item type: '||concept)
      then raise exception 'Intake did not suspend %',concept; end if;
    if exists(select 1 from public.itemtrace_review_cases where report_id=test_id or candidate_id=test_id)
      or exists(select 1 from public.itemtrace_match_scores where report_id=test_id or candidate_id=test_id)
      or exists(select 1 from public.itemtrace_email_deliveries where report_id=test_id)
      then raise exception 'Suspended % has downstream work',concept; end if;
  end loop;
  for concept in select unnest(array['car keys','toy car','house key']) loop
    result:=public.itemtrace_submit_report(owner_id,gen_random_uuid(),
      jsonb_build_object('report_type','lost','item_type',concept,'description','Allowed item test',
        'location','Campus','occurred_on','2026-12-04','occurred_at','12:00',
        'contact_method','email','contact_value','test@example.com'),'valid','{}'::jsonb);
    if result->>'status'<>'validated' then raise exception 'Legitimate item % was suspended',concept; end if;
  end loop;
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
