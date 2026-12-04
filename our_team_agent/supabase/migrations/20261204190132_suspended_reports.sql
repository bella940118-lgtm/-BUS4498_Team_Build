-- Reviewer-owned intake moderation. Suspended reports never enter matching.
alter table public.itemtrace_reports add column suspension_reason text not null default ''
  constraint itemtrace_suspension_reason_length check (char_length(suspension_reason)<=240);
alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check check (
  status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found',
    'awaiting_analysis','awaiting_review','awaiting_notification','notified','claimed',
    'claim_pending_pickup','suspended'));
alter table public.itemtrace_reports add constraint itemtrace_suspended_reason_check
  check (status<>'suspended' or length(trim(suspension_reason))>0);

alter table public.itemtrace_settings drop constraint itemtrace_setting_shape_check;
alter table public.itemtrace_settings add constraint itemtrace_setting_shape_check check (
  (key in ('paused','matching_enabled') and enabled is not null and number_value is null and decimal_value is null and text_value is null)
  or (key='candidate_limit' and enabled is null and number_value between 1 and 10 and decimal_value is null and text_value is null)
  or (key='review_threshold' and enabled is null and number_value is null and decimal_value between 0.300 and 1.000 and text_value is null)
  or (key='auto_approve_threshold' and enabled is null and number_value is null and decimal_value between 0.700 and 1.000 and text_value is null)
  or (key in ('desk_location','desk_phone','desk_hours') and enabled is null and number_value is null and decimal_value is null
    and text_value is not null and length(trim(text_value)) between 1 and 240)
  or (key='implausible_items' and enabled is null and number_value is null and decimal_value is null
    and text_value is not null and length(trim(text_value)) between 1 and 2000)
);
insert into public.itemtrace_settings(key,enabled,number_value,decimal_value,text_value,reason)
values('implausible_items',null,null,null,
  'yacht, boat, house, apartment, condo, car, motorcycle, truck, piano, sofa, refrigerator',
  'Campus-scale objects are held for reviewer moderation')
on conflict(key) do nothing;

create function public.itemtrace_change_implausible_items(p_reviewer uuid,p_items text,p_reason text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare old_items text;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if length(trim(coalesce(p_reason,'')))=0 or length(p_reason)>240 then raise exception 'Reason required (240 characters or fewer)'; end if;
  if length(trim(coalesce(p_items,''))) not between 1 and 2000
    or cardinality(string_to_array(p_items,',')) not between 1 and 50
    or exists(select 1 from unnest(string_to_array(p_items,',')) item
      where length(trim(item)) not between 1 and 60 or trim(item) !~ '^[a-z]+([ -][a-z]+)*$')
    then raise exception 'Invalid implausible-items list'; end if;
  select text_value into old_items from public.itemtrace_settings where key='implausible_items' for update;
  if old_items is null then raise exception 'Implausible-items setting unavailable'; end if;
  update public.itemtrace_settings set text_value=p_items,reason=p_reason,changed_by=p_reviewer,changed_at=now()
    where key='implausible_items';
  insert into public.itemtrace_setting_history(key,old_value,new_value,reason,changed_by)
    values('implausible_items',old_items,p_items,p_reason,p_reviewer);
  return jsonb_build_object('key','implausible_items','items',p_items);
end; $$;
revoke all on function public.itemtrace_change_implausible_items(uuid,text,text) from public,anon,authenticated;
grant execute on function public.itemtrace_change_implausible_items(uuid,text,text) to service_role;

create or replace function public.itemtrace_submit_report(
  p_owner_id uuid,p_client_request_id uuid,p_report jsonb,
  p_validation_status text,p_validation_errors jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; choice text; flag text;
begin
  if p_validation_status not in ('valid','needs_review') then raise exception 'Invalid validation status'; end if;
  if jsonb_typeof(coalesce(p_report->'tags','[]'::jsonb))<>'array' then raise exception 'Invalid report tags'; end if;
  choice:=nullif(lower(trim(coalesce(p_report->>'category',''))),'');
  if choice is not null and choice not in ('bags','electronics','keys','cards','wallets','clothing','other') then
    raise exception 'Invalid report category';
  end if;
  flag:=trim(coalesce(p_report->>'suspension_reason',''));
  if flag<>'' and (flag not like 'Implausible item type: %' or length(flag)>240) then raise exception 'Invalid suspension reason'; end if;
  insert into public.itemtrace_reports
    (owner_id,client_request_id,report_type,item_type,description,location,location_details,
     occurred_on,occurred_at,contact_method,contact_value,validation_status,
     validation_errors,status,suspension_reason,photo_url,tags,category)
  values
    (p_owner_id,p_client_request_id,coalesce(p_report->>'report_type',''),
     coalesce(p_report->>'item_type',''),coalesce(p_report->>'description',''),
     coalesce(p_report->>'location',''),coalesce(p_report->>'location_details',''),
     coalesce(p_report->>'occurred_on',''),coalesce(p_report->>'occurred_at',''),
     coalesce(p_report->>'contact_method',''),coalesce(p_report->>'contact_value',''),
     p_validation_status,p_validation_errors,
     case when flag<>'' then 'suspended' when p_validation_status='valid' then 'validated' else 'needs_review' end,
     flag,nullif(p_report->>'photo_url',''),coalesce(p_report->'tags','[]'::jsonb),choice)
  on conflict (owner_id,client_request_id) do nothing returning * into r;
  if r.id is null then
    select * into r from public.itemtrace_reports where owner_id=p_owner_id and client_request_id=p_client_request_id;
  elsif r.status='needs_review' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(r.id,'T1','pending','Report has missing or invalid fields') on conflict(report_id) do nothing;
  end if;
  return jsonb_build_object('report_id',r.id,'status',r.status,
    'validation_errors',r.validation_errors);
end; $$;
revoke all on function public.itemtrace_submit_report(uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.itemtrace_submit_report(uuid,uuid,jsonb,text,jsonb) to service_role;

create function public.itemtrace_restore_suspended(p_reviewer uuid,p_report_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; next_status text; history_id bigint;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.status<>'suspended' then raise exception 'Suspended report unavailable'; end if;
  next_status:=case when r.validation_status='valid' then 'waiting_paused' else 'needs_review' end;
  update public.itemtrace_reports set status=next_status,suspension_reason='' where id=p_report_id;
  if next_status='needs_review' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(p_report_id,'T1','pending','Report has missing or invalid fields') on conflict(report_id) do nothing;
  end if;
  select max(id) into history_id from public.itemtrace_report_status_history where report_id=p_report_id;
  update public.itemtrace_report_status_history set actor_type='reviewer',actor_id=p_reviewer,
    details=jsonb_build_object('decision','restored_from_suspension','reason',r.suspension_reason)
    where id=history_id;
  return jsonb_build_object('report_id',p_report_id,'status',next_status);
end; $$;
revoke all on function public.itemtrace_restore_suspended(uuid,uuid) from public,anon,authenticated;
grant execute on function public.itemtrace_restore_suspended(uuid,uuid) to service_role;

create function public.itemtrace_delete_suspended(p_reviewer uuid,p_report_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.status<>'suspended' then raise exception 'Suspended report unavailable'; end if;
  if exists(select 1 from public.itemtrace_review_cases where report_id=r.id or candidate_id=r.id or recipient_report_id=r.id)
    or exists(select 1 from public.itemtrace_match_scores where report_id=r.id or candidate_id=r.id)
    or exists(select 1 from public.itemtrace_claims where report_id=r.id or recipient_report_id=r.id)
    or exists(select 1 from public.itemtrace_public_claim_requests where report_id=r.id)
    or exists(select 1 from public.itemtrace_email_deliveries where report_id=r.id)
    or exists(select 1 from public.itemtrace_ai_calls where report_id=r.id)
    or exists(select 1 from public.itemtrace_report_corrections where report_id=r.id)
    or exists(select 1 from public.itemtrace_report_audit where report_id=r.id and event_type<>'status_transition')
    then raise exception 'Suspended report has dependent decisions and cannot be deleted'; end if;
  delete from public.itemtrace_exception_cases where report_id=r.id;
  delete from public.itemtrace_report_audit where report_id=r.id;
  delete from public.itemtrace_report_status_history where report_id=r.id;
  delete from public.itemtrace_reports where id=r.id;
  return jsonb_build_object('report_id',r.id,'deleted',true,'photo_url',r.photo_url);
end; $$;
revoke all on function public.itemtrace_delete_suspended(uuid,uuid) from public,anon,authenticated;
grant execute on function public.itemtrace_delete_suspended(uuid,uuid) to service_role;
