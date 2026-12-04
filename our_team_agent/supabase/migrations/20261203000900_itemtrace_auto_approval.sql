-- G8: conservative agent approval, reversible before physical pickup.
alter table public.itemtrace_settings drop constraint itemtrace_setting_shape_check;
alter table public.itemtrace_settings add constraint itemtrace_setting_shape_check check (
  (key in ('paused','matching_enabled') and enabled is not null and number_value is null and decimal_value is null and text_value is null)
  or (key='candidate_limit' and enabled is null and number_value between 1 and 10 and decimal_value is null and text_value is null)
  or (key='review_threshold' and enabled is null and number_value is null and decimal_value between 0.300 and 1.000 and text_value is null)
  or (key='auto_approve_threshold' and enabled is null and number_value is null and decimal_value between 0.700 and 1.000 and text_value is null)
  or (key in ('desk_location','desk_phone','desk_hours') and enabled is null and number_value is null and decimal_value is null and text_value is not null and length(trim(text_value)) between 1 and 240)
);
insert into public.itemtrace_settings(key,enabled,number_value,decimal_value,text_value,reason)
values('auto_approve_threshold',null,null,0.850,null,'Minimum score for strict agent auto-approval')
on conflict(key) do nothing;

create or replace function public.itemtrace_change_setting(p_reviewer uuid,p_key text,p_enabled boolean,
  p_number_value integer,p_reason text,p_decimal_value numeric default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare old_row public.itemtrace_settings%rowtype; new_value text;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Reason required'; end if;
  select * into old_row from public.itemtrace_settings where key=p_key for update;
  if old_row.key is null then raise exception 'Unknown setting'; end if;
  if p_key in ('paused','matching_enabled') then
    if p_enabled is null or p_number_value is not null or p_decimal_value is not null then raise exception 'Boolean value required'; end if;
    new_value:=p_enabled::text;
    update public.itemtrace_settings set enabled=p_enabled,reason=p_reason,changed_by=p_reviewer,changed_at=now() where key=p_key;
  elsif p_key='candidate_limit' then
    if p_enabled is not null or p_decimal_value is not null or p_number_value not between 1 and 10 then raise exception 'Candidate limit must be 1 to 10'; end if;
    new_value:=p_number_value::text;
    update public.itemtrace_settings set number_value=p_number_value,reason=p_reason,changed_by=p_reviewer,changed_at=now() where key=p_key;
  elsif p_key in ('review_threshold','auto_approve_threshold') then
    if p_enabled is not null or p_number_value is not null or p_decimal_value not between
      (case when p_key='auto_approve_threshold' then 0.700 else 0.300 end) and 1.000 then raise exception 'Invalid score threshold'; end if;
    new_value:=p_decimal_value::text;
    update public.itemtrace_settings set decimal_value=p_decimal_value,reason=p_reason,changed_by=p_reviewer,changed_at=now() where key=p_key;
  else raise exception 'Unknown setting'; end if;
  insert into public.itemtrace_setting_history(key,old_value,new_value,reason,changed_by)
    values(p_key,case when p_key='candidate_limit' then old_row.number_value::text
      when p_key in ('review_threshold','auto_approve_threshold') then old_row.decimal_value::text else old_row.enabled::text end,
      new_value,p_reason,p_reviewer);
  return jsonb_build_object('key',p_key,'value',new_value);
end; $$;

alter table public.itemtrace_review_cases add column approval_source text
  check(approval_source in ('agent','reviewer'));
alter table public.itemtrace_review_cases add column approval_round integer not null default 0;
alter table public.itemtrace_review_cases add column auto_score numeric(4,3);
alter table public.itemtrace_review_cases add column auto_conditions jsonb;
alter table public.itemtrace_review_cases add column auto_approved_at timestamptz;
alter table public.itemtrace_review_cases add column reversed_at timestamptz;
alter table public.itemtrace_review_cases add column reversed_by uuid references auth.users(id) on delete restrict;
alter table public.itemtrace_review_cases add column reversal_reason text;
alter table public.itemtrace_review_cases add column auto_review_reasons jsonb not null default '[]'::jsonb
  check(jsonb_typeof(auto_review_reasons)='array');
alter table public.itemtrace_review_cases drop constraint itemtrace_review_cases_check;
alter table public.itemtrace_review_cases add constraint itemtrace_review_cases_check check (
  (status in ('pending','review_overdue') and reviewer_id is null and decision_reason is null and decided_at is null
    and recipient_report_id is null and approval_source is null)
  or (status='approved' and recipient_report_id is not null and recipient_report_id in (report_id,candidate_id)
    and decided_at is not null and decision_reason is not null and length(trim(decision_reason))>0
    and ((approval_source='agent' and reviewer_id is null and auto_score is not null and auto_conditions is not null)
      or (coalesce(approval_source,'reviewer')='reviewer' and reviewer_id is not null)))
  or (status in ('rejected','needs_clarification') and reviewer_id is not null and decision_reason is not null
    and length(trim(decision_reason))>0 and decided_at is not null and recipient_report_id is null)
);
grant select(approval_source,approval_round,auto_score,auto_conditions,auto_approved_at,reversed_at,reversed_by,reversal_reason,auto_review_reasons)
  on public.itemtrace_review_cases to authenticated;

alter table public.itemtrace_report_status_history add column actor_type text
  check(actor_type in ('agent','reviewer'));
alter table public.itemtrace_report_status_history add column actor_id uuid references auth.users(id) on delete restrict;
alter table public.itemtrace_report_status_history add column details jsonb;
grant select(actor_type,actor_id,details) on public.itemtrace_report_status_history to authenticated;

alter table public.itemtrace_email_deliveries drop constraint itemtrace_email_deliveries_delivery_status_check;
alter table public.itemtrace_email_deliveries add constraint itemtrace_email_deliveries_delivery_status_check
  check(delivery_status in ('pending','sent','canceled'));
alter table public.itemtrace_email_deliveries drop constraint itemtrace_email_deliveries_check;
alter table public.itemtrace_email_deliveries add constraint itemtrace_email_deliveries_check check (
  (delivery_status='sent' and sent_at is not null and provider_message_id is not null)
  or (delivery_status in ('pending','canceled') and sent_at is null and provider_message_id is null));

create or replace function public.itemtrace_keep_review_decision() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'Review decisions cannot be deleted'; end if;
  if old.status='pending' and new.status='pending' and
    current_setting('itemtrace.setting_reasons',true)='on' and
    (to_jsonb(new)-'auto_review_reasons')=(to_jsonb(old)-'auto_review_reasons') then return new; end if;
  if old.status='approved' and old.approval_source='agent' and new.status='pending'
    and current_setting('itemtrace.reversing_auto',true)='on' and new.reversed_by is not null then return new; end if;
  if old.status<>'pending' then raise exception 'Review decisions cannot be changed'; end if;
  if new.status='pending' then raise exception 'Pending review cannot be rewritten'; end if;
  return new;
end; $$;

create function public.itemtrace_record_auto_review_reasons(p_report_id uuid,p_reasons jsonb)
  returns void language plpgsql security definer set search_path=public as $$
begin
  if jsonb_typeof(p_reasons)<>'array' then raise exception 'Review reasons must be an array'; end if;
  perform set_config('itemtrace.setting_reasons','on',true);
  update public.itemtrace_review_cases set auto_review_reasons=p_reasons
    where report_id=p_report_id and status='pending';
end; $$;
revoke all on function public.itemtrace_record_auto_review_reasons(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.itemtrace_record_auto_review_reasons(uuid,jsonb) to service_role;

create function public.itemtrace_auto_approve(p_report_id uuid,p_candidate_id uuid,p_conditions jsonb)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; r public.itemtrace_reports%rowtype;
  other public.itemtrace_reports%rowtype; s public.itemtrace_match_scores%rowtype; cutoff numeric;
  lost_id uuid; history_id bigint;
begin
  if (select enabled from public.itemtrace_settings where key='paused') or
    not (select enabled from public.itemtrace_settings where key='matching_enabled') then raise exception 'Agent cannot approve while paused or matching is off'; end if;
  select decimal_value into cutoff from public.itemtrace_settings where key='auto_approve_threshold';
  select * into c from public.itemtrace_review_cases where report_id=p_report_id for update;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  select * into other from public.itemtrace_reports where id=p_candidate_id;
  select * into s from public.itemtrace_match_scores where report_id=p_report_id and candidate_id=p_candidate_id;
  if c.id is null or c.status<>'pending' or c.candidate_id<>p_candidate_id or r.status<>'awaiting_review'
    or s.id is null or not s.plausible or s.score<cutoff or
    (s.model_assessment is not null and s.model_assessment<>'null'::jsonb) then raise exception 'Auto-approval prerequisites failed'; end if;
  if r.report_type=other.report_type or r.category is distinct from other.category or
    lower(regexp_replace(trim(r.location),'\s+',' ','g'))<>lower(regexp_replace(trim(other.location),'\s+',' ','g')) or
    r.occurred_on !~ '^\d{4}-\d{2}-\d{2}$' or other.occurred_on !~ '^\d{4}-\d{2}-\d{2}$' or
    abs(r.occurred_on::date-other.occurred_on::date)>7 or
    (case when r.report_type='found' then r.occurred_on::date else other.occurred_on::date end)<
    (case when r.report_type='lost' then r.occurred_on::date else other.occurred_on::date end)
    then raise exception 'Category, location, or date gate failed'; end if;
  if p_conditions->>'same_category'<>'true' or p_conditions->>'same_location'<>'true' or
    p_conditions->>'dates_within_7_days'<>'true' or p_conditions->>'no_ai_ambiguity'<>'true' or
    jsonb_array_length(coalesce(p_conditions->'matching_color','[]'::jsonb))=0 or
    jsonb_array_length(coalesce(p_conditions->'matching_item_keywords','[]'::jsonb))=0 or
    jsonb_array_length(coalesce(p_conditions->'shared_description_keywords','[]'::jsonb))<2 or
    p_conditions->>'exact_labels'<>'true' then raise exception 'Description evidence is not strong enough'; end if;
  lost_id:=case when r.report_type='lost' then r.id else other.id end;
  update public.itemtrace_review_cases set status='approved',approval_source='agent',approval_round=approval_round+1,
    auto_score=s.score,auto_conditions=p_conditions,auto_approved_at=now(),decision_reason='Agent auto-approval: strict gates passed',
    decided_at=now(),recipient_report_id=lost_id where id=c.id;
  update public.itemtrace_reports set status='awaiting_notification' where id=r.id;
  select max(id) into history_id from public.itemtrace_report_status_history where report_id=r.id;
  update public.itemtrace_report_status_history set actor_type='agent',
    details=jsonb_build_object('case_id',c.id,'score',s.score,'conditions',p_conditions,'decision','auto_approved') where id=history_id;
  return jsonb_build_object('case_id',c.id,'status','approved','report_status','awaiting_notification','score',s.score);
end; $$;
revoke all on function public.itemtrace_auto_approve(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.itemtrace_auto_approve(uuid,uuid,jsonb) to service_role;

create function public.itemtrace_reverse_auto_approval(p_reviewer uuid,p_case_id uuid,p_reason text)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; r public.itemtrace_reports%rowtype; history_id bigint;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Reversal reason required'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  select * into r from public.itemtrace_reports where id=c.report_id for update;
  if c.id is null or c.status<>'approved' or c.approval_source<>'agent'
    or r.status not in ('awaiting_notification','notified')
    or exists(select 1 from public.itemtrace_claims where case_id=c.id) then raise exception 'Auto-approval cannot be reversed after pickup'; end if;
  perform set_config('itemtrace.reversing_auto','on',true);
  update public.itemtrace_review_cases set status='pending',approval_source=null,reviewer_id=null,decision_reason=null,
    decided_at=null,recipient_report_id=null,reversed_at=now(),reversed_by=p_reviewer,reversal_reason=trim(p_reason),
    review_due_at=public.itemtrace_next_business_day(now()) where id=c.id;
  update public.itemtrace_email_deliveries set delivery_status='canceled',
    last_error='Agent approval reversed before delivery' where delivery_status='pending'
    and kind='match_approved' and event_key like 'match-approved:'||c.id::text||'%';
  update public.itemtrace_reports set status='awaiting_review' where id=r.id;
  select max(id) into history_id from public.itemtrace_report_status_history where report_id=r.id;
  update public.itemtrace_report_status_history set actor_type='reviewer',actor_id=p_reviewer,
    details=jsonb_build_object('case_id',c.id,'decision','auto_approval_reversed','reason',trim(p_reason)) where id=history_id;
  return jsonb_build_object('case_id',c.id,'status','pending','report_status','awaiting_review');
end; $$;
revoke all on function public.itemtrace_reverse_auto_approval(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.itemtrace_reverse_auto_approval(uuid,uuid,text) to service_role;

create or replace function public.itemtrace_record_match_decision(p_reviewer uuid,p_case_id uuid,p_decision text,
  p_reason text,p_recipient_report_id uuid default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; next_status text; history_id bigint;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if p_decision not in ('approved','rejected','needs_clarification') or length(trim(coalesce(p_reason,'')))=0 then raise exception 'Decision and reason required'; end if;
  if (select enabled from public.itemtrace_settings where key='paused') then raise exception 'Agent is paused'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  if c.id is null or c.status<>'pending' then raise exception 'Case is not pending'; end if;
  if c.review_due_at<now() then raise exception 'Review is overdue; route to exception'; end if;
  if p_decision='approved' and (p_recipient_report_id is null or p_recipient_report_id not in (c.report_id,c.candidate_id)) then raise exception 'Choose one report as recipient'; end if;
  if p_decision<>'approved' and p_recipient_report_id is not null then raise exception 'Recipient is only for approval'; end if;
  update public.itemtrace_review_cases set status=p_decision,reviewer_id=p_reviewer,approval_source='reviewer',
    approval_round=approval_round+case when p_decision='approved' then 1 else 0 end,
    decision_reason=trim(p_reason),decided_at=now(),recipient_report_id=p_recipient_report_id where id=p_case_id;
  next_status:=case p_decision when 'approved' then 'awaiting_notification' when 'rejected' then 'no_match_found' else 'needs_review' end;
  update public.itemtrace_reports set status=next_status where id=c.report_id;
  select max(id) into history_id from public.itemtrace_report_status_history where report_id=c.report_id;
  update public.itemtrace_report_status_history set actor_type='reviewer',actor_id=p_reviewer,
    details=jsonb_build_object('case_id',c.id,'decision',p_decision,'reason',trim(p_reason)) where id=history_id;
  if p_decision='needs_clarification' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(c.report_id,'T5','pending',trim(p_reason)) on conflict(report_id) do nothing;
  end if;
  return jsonb_build_object('status',p_decision,'report_status',next_status,'case_id',p_case_id);
end; $$;
