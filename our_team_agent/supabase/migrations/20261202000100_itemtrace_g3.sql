-- ItemTrace G3 only. Apply after the two ItemTrace G1/G2 migrations.
alter table public.itemtrace_settings add column decimal_value numeric(4,3);
alter table public.itemtrace_settings drop constraint itemtrace_setting_shape_check;
alter table public.itemtrace_settings add constraint itemtrace_setting_shape_check check (
  (key in ('paused','matching_enabled') and enabled is not null and number_value is null and decimal_value is null)
  or (key = 'candidate_limit' and enabled is null and number_value between 1 and 10 and decimal_value is null)
  or (key = 'review_threshold' and enabled is null and number_value is null and decimal_value between 0.300 and 1.000)
);
insert into public.itemtrace_settings(key,enabled,number_value,decimal_value,reason)
values ('review_threshold',null,null,0.300,'G3 minimum review score from permissions plan')
on conflict (key) do nothing;
grant select (decimal_value) on public.itemtrace_settings to authenticated;

create table public.itemtrace_match_scores (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  candidate_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  score numeric(4,3) not null check (score between 0 and 1),
  plausible boolean not null,
  evidence jsonb not null check (jsonb_typeof(evidence)='array'),
  contradictions jsonb not null check (jsonb_typeof(contradictions)='array'),
  unknowns jsonb not null check (jsonb_typeof(unknowns)='array'),
  model_assessment jsonb,
  rule_version text not null,
  checked_settings jsonb not null,
  created_at timestamptz not null default now(),
  unique(report_id,candidate_id),
  check(report_id<>candidate_id)
);
create function public.itemtrace_next_business_day(p_at timestamptz) returns timestamptz
  language sql stable as $$
  select p_at + case extract(isodow from p_at at time zone 'America/Los_Angeles')
    when 5 then interval '3 days' when 6 then interval '2 days' else interval '1 day' end;
$$;
create table public.itemtrace_review_cases (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null unique references public.itemtrace_reports(id) on delete restrict,
  candidate_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  status text not null default 'pending' check(status in ('pending','review_overdue','approved','rejected','needs_clarification')),
  reviewer_id uuid references public.itemtrace_reviewers(user_id) on delete restrict,
  decision_reason text,
  decided_at timestamptz,
  recipient_report_id uuid references public.itemtrace_reports(id) on delete restrict,
  created_at timestamptz not null default now(),
  review_due_at timestamptz not null default public.itemtrace_next_business_day(now()),
  foreign key(report_id,candidate_id) references public.itemtrace_match_scores(report_id,candidate_id) on delete restrict,
  check((status in ('pending','review_overdue') and reviewer_id is null and decision_reason is null and decided_at is null and recipient_report_id is null)
    or (status in ('approved','rejected','needs_clarification') and reviewer_id is not null
      and decision_reason is not null and length(trim(decision_reason))>0 and decided_at is not null
      and ((status='approved' and recipient_report_id is not null and recipient_report_id in (report_id,candidate_id))
        or (status<>'approved' and recipient_report_id is null))))
);
create table public.itemtrace_ai_calls (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  model text not null,
  called_at timestamptz not null default now()
);
create index itemtrace_ai_calls_day on public.itemtrace_ai_calls(called_at);

alter table public.itemtrace_match_scores enable row level security;
alter table public.itemtrace_review_cases enable row level security;
alter table public.itemtrace_ai_calls enable row level security;
revoke all on public.itemtrace_match_scores,public.itemtrace_review_cases,public.itemtrace_ai_calls from anon,authenticated;
grant select(id,report_id,candidate_id,score,plausible,evidence,contradictions,unknowns,model_assessment,rule_version,checked_settings,created_at)
  on public.itemtrace_match_scores to authenticated;
grant select(id,report_id,candidate_id,status,reviewer_id,decision_reason,decided_at,recipient_report_id,created_at,review_due_at)
  on public.itemtrace_review_cases to authenticated;
create policy itemtrace_reviewer_score_read on public.itemtrace_match_scores for select to authenticated
  using(exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));
create policy itemtrace_reviewer_case_read on public.itemtrace_review_cases for select to authenticated
  using(exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));

alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check
  check(status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis','awaiting_review','awaiting_notification'));
alter table public.itemtrace_exception_cases drop constraint itemtrace_exception_cases_source_task_check;
alter table public.itemtrace_exception_cases add constraint itemtrace_exception_cases_source_task_check
  check(source_task in ('T1','T2','T3','T4','T5'));

-- Reviewer-visible report lifecycle. Existing rows get a baseline; later status
-- changes are logged by the database even when a function changes the status.
create table public.itemtrace_report_status_history (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  from_status text,
  to_status text not null,
  changed_at timestamptz not null default now()
);
alter table public.itemtrace_report_status_history enable row level security;
revoke all on public.itemtrace_report_status_history from anon,authenticated;
grant select(id,report_id,from_status,to_status,changed_at) on public.itemtrace_report_status_history to authenticated;
create policy itemtrace_reviewer_status_history_read on public.itemtrace_report_status_history for select to authenticated
  using(exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));
insert into public.itemtrace_report_status_history(report_id,from_status,to_status)
  select id,null,status from public.itemtrace_reports;
create function public.itemtrace_log_report_status() returns trigger language plpgsql as $$
begin
  if tg_op='INSERT' then
    insert into public.itemtrace_report_status_history(report_id,from_status,to_status) values(new.id,null,new.status);
  elsif old.status is distinct from new.status then
    insert into public.itemtrace_report_status_history(report_id,from_status,to_status) values(new.id,old.status,new.status);
  end if;
  return new;
end; $$;
create trigger itemtrace_report_status_audit after insert or update of status on public.itemtrace_reports
  for each row execute function public.itemtrace_log_report_status();

drop function public.itemtrace_change_setting(uuid,text,boolean,integer,text);
create function public.itemtrace_change_setting(p_reviewer uuid,p_key text,p_enabled boolean,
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
  elsif p_key='review_threshold' then
    if p_enabled is not null or p_number_value is not null or p_decimal_value not between 0.300 and 1.000 then raise exception 'Review threshold must be 0.300 to 1.000'; end if;
    new_value:=p_decimal_value::text;
    update public.itemtrace_settings set decimal_value=p_decimal_value,reason=p_reason,changed_by=p_reviewer,changed_at=now() where key=p_key;
  else raise exception 'Unknown setting'; end if;
  insert into public.itemtrace_setting_history(key,old_value,new_value,reason,changed_by)
    values(p_key,case when p_key='candidate_limit' then old_row.number_value::text when p_key='review_threshold' then old_row.decimal_value::text else old_row.enabled::text end,new_value,p_reason,p_reviewer);
  return jsonb_build_object('key',p_key,'value',new_value);
end; $$;
revoke all on function public.itemtrace_change_setting(uuid,text,boolean,integer,text,numeric) from public,anon,authenticated;
grant execute on function public.itemtrace_change_setting(uuid,text,boolean,integer,text,numeric) to service_role;

create function public.itemtrace_reserve_ai_call(p_report_id uuid,p_model text) returns boolean
  language plpgsql security definer set search_path=public as $$
declare used_today integer;
begin
  if p_model<>'gpt-4.1-mini' then raise exception 'Model not allowed'; end if;
  if (select enabled from public.itemtrace_settings where key='paused')
    or not (select enabled from public.itemtrace_settings where key='matching_enabled')
    or not exists(select 1 from public.itemtrace_reports where id=p_report_id and status='awaiting_analysis') then return false; end if;
  perform pg_advisory_xact_lock(4918,20261202);
  select count(*) into used_today from public.itemtrace_ai_calls where called_at>=date_trunc('day',now());
  if used_today>=20 then return false; end if;
  insert into public.itemtrace_ai_calls(report_id,model) values(p_report_id,p_model);
  return true;
end; $$;
revoke all on function public.itemtrace_reserve_ai_call(uuid,text) from public,anon,authenticated;
grant execute on function public.itemtrace_reserve_ai_call(uuid,text) to service_role;

create function public.itemtrace_apply_analysis(p_report_id uuid,p_scores jsonb,p_top_candidate_id uuid,
  p_rule_version text,p_error text default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; paused_now boolean; matching_now boolean; threshold_now numeric; item jsonb; top_score numeric; best_id uuid; final_status text;
begin
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.status<>'awaiting_analysis' then raise exception 'Report not ready for T4'; end if;
  select enabled into paused_now from public.itemtrace_settings where key='paused';
  select enabled into matching_now from public.itemtrace_settings where key='matching_enabled';
  select decimal_value into threshold_now from public.itemtrace_settings where key='review_threshold';
  if paused_now then update public.itemtrace_reports set status='waiting_paused' where id=p_report_id; return jsonb_build_object('status','waiting_paused'); end if;
  if not matching_now then update public.itemtrace_reports set status='waiting_matching' where id=p_report_id; return jsonb_build_object('status','waiting_matching'); end if;
  if p_error is not null then
    if length(trim(p_error))=0 then raise exception 'T4 hold reason required'; end if;
    update public.itemtrace_reports set status='needs_review' where id=p_report_id;
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason) values(p_report_id,'T4','pending',p_error) on conflict(report_id) do nothing;
    return jsonb_build_object('status','needs_review');
  end if;
  if threshold_now is null or length(trim(coalesce(p_rule_version,'')))=0 or jsonb_typeof(p_scores)<>'array'
    or jsonb_array_length(p_scores)=0 or jsonb_array_length(p_scores)<>coalesce((r.retrieval->>'result_count')::integer,-1) then raise exception 'Incomplete T4 result'; end if;
  if (select count(distinct value->>'report_id') from jsonb_array_elements(p_scores))<>jsonb_array_length(p_scores) then raise exception 'Duplicate score candidate'; end if;
  for item in select value from jsonb_array_elements(p_scores) loop
    if not exists(select 1 from jsonb_array_elements(r.retrieval->'candidates') c where c->>'report_id'=item->>'report_id') then raise exception 'Score candidate was not retrieved'; end if;
    if (item->>'score')::numeric not between 0 and 1 or jsonb_typeof(item->'evidence')<>'array'
      or jsonb_typeof(item->'contradictions')<>'array' or jsonb_typeof(item->'unknowns')<>'array' then raise exception 'Invalid score evidence'; end if;
    insert into public.itemtrace_match_scores(report_id,candidate_id,score,plausible,evidence,contradictions,unknowns,model_assessment,rule_version,checked_settings)
      values(p_report_id,(item->>'report_id')::uuid,(item->>'score')::numeric,(item->>'plausible')::boolean,
        item->'evidence',item->'contradictions',item->'unknowns',item->'model_assessment',p_rule_version,
        jsonb_build_object('paused',paused_now,'matching_enabled',matching_now,'review_threshold',threshold_now,'candidate_limit',(select number_value from public.itemtrace_settings where key='candidate_limit')))
      on conflict(report_id,candidate_id) do nothing;
  end loop;
  select s.candidate_id,s.score into best_id,top_score from public.itemtrace_match_scores s
    where s.report_id=p_report_id and s.plausible and s.score>=threshold_now
    order by s.score desc,jsonb_array_length(s.evidence) desc,s.candidate_id asc limit 1;
  if best_id is distinct from p_top_candidate_id then raise exception 'Only strongest eligible candidate may enter review'; end if;
  final_status:=case when best_id is null then 'no_match_found' else 'awaiting_review' end;
  if best_id is not null then insert into public.itemtrace_review_cases(report_id,candidate_id) values(p_report_id,best_id) on conflict(report_id) do nothing; end if;
  update public.itemtrace_reports set status=final_status where id=p_report_id;
  return jsonb_build_object('status',final_status,'candidate_id',best_id,'score',top_score,'threshold',threshold_now);
end; $$;
revoke all on function public.itemtrace_apply_analysis(uuid,jsonb,uuid,text,text) from public,anon,authenticated;
grant execute on function public.itemtrace_apply_analysis(uuid,jsonb,uuid,text,text) to service_role;

create function public.itemtrace_record_match_decision(p_reviewer uuid,p_case_id uuid,p_decision text,
  p_reason text,p_recipient_report_id uuid default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; paused_now boolean; next_status text;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if p_decision not in ('approved','rejected','needs_clarification') or length(trim(coalesce(p_reason,'')))=0 then raise exception 'Decision and reason required'; end if;
  select enabled into paused_now from public.itemtrace_settings where key='paused';
  if paused_now then raise exception 'Agent is paused'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  if c.id is null or c.status<>'pending' then raise exception 'Case is not pending'; end if;
  if c.review_due_at<now() then raise exception 'Review is overdue; route to T5 exception'; end if;
  if p_decision='approved' and (p_recipient_report_id is null or p_recipient_report_id not in (c.report_id,c.candidate_id)) then raise exception 'Choose one report as recipient'; end if;
  if p_decision<>'approved' and p_recipient_report_id is not null then raise exception 'Recipient is only for approval'; end if;
  update public.itemtrace_review_cases set status=p_decision,reviewer_id=p_reviewer,decision_reason=trim(p_reason),
    decided_at=now(),recipient_report_id=p_recipient_report_id where id=p_case_id;
  next_status:=case p_decision when 'approved' then 'awaiting_notification' when 'rejected' then 'no_match_found' else 'needs_review' end;
  update public.itemtrace_reports set status=next_status where id=c.report_id;
  if p_decision='needs_clarification' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(c.report_id,'T5','pending',trim(p_reason)) on conflict(report_id) do nothing;
  end if;
  return jsonb_build_object('status',p_decision,'report_status',next_status,'case_id',p_case_id);
end; $$;
revoke all on function public.itemtrace_record_match_decision(uuid,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.itemtrace_record_match_decision(uuid,uuid,text,text,uuid) to service_role;

create function public.itemtrace_mark_overdue_reviews() returns integer
  language plpgsql security definer set search_path=public as $$
declare item record; marked integer:=0;
begin
  if (select enabled from public.itemtrace_settings where key='paused') then return 0; end if;
  for item in select id,report_id from public.itemtrace_review_cases where status='pending' and review_due_at<now() for update skip locked loop
    update public.itemtrace_review_cases set status='review_overdue' where id=item.id;
    update public.itemtrace_reports set status='needs_review' where id=item.report_id;
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(item.report_id,'T5','pending','Reviewer decision overdue after one business day') on conflict(report_id) do nothing;
    marked:=marked+1;
  end loop;
  return marked;
end; $$;
revoke all on function public.itemtrace_mark_overdue_reviews() from public,anon,authenticated;
grant execute on function public.itemtrace_mark_overdue_reviews() to service_role;

create function public.itemtrace_keep_review_decision() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'Review decisions cannot be deleted'; end if;
  if old.status<>'pending' then raise exception 'Review decisions cannot be changed'; end if;
  if new.status='pending' then raise exception 'Pending review cannot be rewritten'; end if;
  return new;
end; $$;
create trigger itemtrace_review_decision_immutable before update or delete on public.itemtrace_review_cases
  for each row execute function public.itemtrace_keep_review_decision();
