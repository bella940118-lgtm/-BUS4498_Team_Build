-- ItemTrace clarification and correction workflow only.
-- No Event Radar objects, shared settings, credentials, or email configuration are changed.

-- Preserve prior match analyses and review decisions when a clarified report is
-- processed again. Existing rows are the first review round.
alter table public.itemtrace_match_scores
  add column review_round integer not null default 1;
alter table public.itemtrace_review_cases
  add column review_round integer not null default 1;

-- Drop the dependent foreign key before dropping the unique constraint it
-- currently relies on. Existing rows remain unchanged.
alter table public.itemtrace_review_cases
  drop constraint if exists itemtrace_review_cases_report_id_candidate_id_fkey;
alter table public.itemtrace_review_cases
  drop constraint if exists itemtrace_review_cases_report_id_key;

alter table public.itemtrace_match_scores
  drop constraint if exists itemtrace_match_scores_report_id_candidate_id_key;
alter table public.itemtrace_match_scores
  add constraint itemtrace_match_scores_report_round_candidate_key
  unique(report_id, review_round, candidate_id);
alter table public.itemtrace_match_scores
  add constraint itemtrace_match_scores_review_round_check check(review_round >= 1);

alter table public.itemtrace_review_cases
  add constraint itemtrace_review_cases_report_round_key
  unique(report_id, review_round);
alter table public.itemtrace_review_cases
  add constraint itemtrace_review_cases_review_round_check check(review_round >= 1);
alter table public.itemtrace_review_cases
  add constraint itemtrace_review_cases_score_fkey
  foreign key(report_id, review_round, candidate_id)
  references public.itemtrace_match_scores(report_id, review_round, candidate_id)
  on delete restrict;

-- A correction is one student's submission or one direct reviewer edit. A
-- pending partial unique index prevents two simultaneous student corrections
-- for the same report.
create table public.itemtrace_report_corrections (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  submitted_by uuid not null references auth.users(id) on delete restrict,
  submitted_role text not null check(submitted_role in ('student','reviewer')),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  proposed_fields jsonb not null check(jsonb_typeof(proposed_fields)='object'),
  applied_fields jsonb,
  student_note text check(student_note is null or length(trim(student_note)) <= 500),
  reviewer_id uuid references auth.users(id) on delete restrict,
  reviewer_reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create unique index itemtrace_one_pending_correction
  on public.itemtrace_report_corrections(report_id) where status='pending';
create index itemtrace_corrections_report on public.itemtrace_report_corrections(report_id,created_at desc);

-- This is the human-readable audit trail for correction submissions and
-- reviewer actions. Status transitions are also recorded in the existing
-- itemtrace_report_status_history table.
create table public.itemtrace_report_audit (
  id bigint generated always as identity primary key,
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  correction_id uuid references public.itemtrace_report_corrections(id) on delete restrict,
  event_type text not null check(event_type in (
    'status_transition','student_correction_submitted','reviewer_correction_reviewed',
    'clarification_requested','match_decision','review_overdue'
  )),
  actor_id uuid,
  actor_role text check(actor_role is null or actor_role in ('student','reviewer','agent')),
  from_status text,
  to_status text,
  reason text,
  details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
  created_at timestamptz not null default now()
);
create index itemtrace_report_audit_report on public.itemtrace_report_audit(report_id,created_at);

-- T5 exceptions can be closed only by the correction workflow. Existing
-- pending T1/T2/T3 exceptions remain valid.
alter table public.itemtrace_exception_cases
  drop constraint if exists itemtrace_exception_cases_status_check;
alter table public.itemtrace_exception_cases
  add constraint itemtrace_exception_cases_status_check
  check(status in ('pending','resolved','rejected'));
alter table public.itemtrace_exception_cases add column if not exists resolved_by uuid;
alter table public.itemtrace_exception_cases add column if not exists resolved_at timestamptz;

alter table public.itemtrace_report_corrections enable row level security;
alter table public.itemtrace_report_audit enable row level security;
revoke all on public.itemtrace_report_corrections,public.itemtrace_report_audit from anon,authenticated;
grant select(review_round) on public.itemtrace_match_scores to authenticated;
grant select(review_round) on public.itemtrace_review_cases to authenticated;
grant select(id,report_id,submitted_by,submitted_role,status,proposed_fields,applied_fields,student_note,reviewer_id,reviewer_reason,created_at,reviewed_at)
  on public.itemtrace_report_corrections to authenticated;
grant select(id,report_id,correction_id,event_type,actor_id,actor_role,from_status,to_status,reason,details,created_at)
  on public.itemtrace_report_audit to authenticated;
create policy itemtrace_owner_correction_read on public.itemtrace_report_corrections for select to authenticated
  using(exists(select 1 from public.itemtrace_reports r where r.id=report_id and r.owner_id=(select auth.uid()))
    or exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));
create policy itemtrace_owner_audit_read on public.itemtrace_report_audit for select to authenticated
  using(exists(select 1 from public.itemtrace_reports r where r.id=report_id and r.owner_id=(select auth.uid()))
    or exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));

-- The status trigger now writes the general audit trail as well as the existing
-- status-history rows. No actor is guessed for ordinary agent transitions.
create or replace function public.itemtrace_log_report_status() returns trigger language plpgsql as $$
begin
  if tg_op='INSERT' then
    insert into public.itemtrace_report_status_history(report_id,from_status,to_status)
      values(new.id,null,new.status);
    insert into public.itemtrace_report_audit(report_id,event_type,actor_role,from_status,to_status)
      values(new.id,'status_transition','agent',null,new.status);
  elsif old.status is distinct from new.status then
    insert into public.itemtrace_report_status_history(report_id,from_status,to_status)
      values(new.id,old.status,new.status);
    insert into public.itemtrace_report_audit(report_id,event_type,actor_role,from_status,to_status)
      values(new.id,'status_transition','agent',old.status,new.status);
  end if;
  return new;
end; $$;

-- T4 analysis is versioned by review round. Reprocessing never overwrites a
-- prior score or review case, and only the current round can create a new case.
create or replace function public.itemtrace_apply_analysis(p_report_id uuid,p_scores jsonb,p_top_candidate_id uuid,
  p_rule_version text,p_error text default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; paused_now boolean; matching_now boolean; threshold_now numeric;
  item jsonb; top_score numeric; best_id uuid; final_status text; current_round integer;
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
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(p_report_id,'T4','pending',p_error) on conflict(report_id) do update set source_task='T4',status='pending',reason=excluded.reason,resolved_by=null,resolved_at=null;
    return jsonb_build_object('status','needs_review');
  end if;
  if threshold_now is null or length(trim(coalesce(p_rule_version,'')))=0 or jsonb_typeof(p_scores)<>'array'
    or jsonb_array_length(p_scores)=0 or jsonb_array_length(p_scores)<>coalesce((r.retrieval->>'result_count')::integer,-1) then raise exception 'Incomplete T4 result'; end if;
  select coalesce(max(review_round),0)+1 into current_round from public.itemtrace_review_cases where report_id=p_report_id;
  for item in select value from jsonb_array_elements(p_scores) loop
    if not exists(select 1 from jsonb_array_elements(r.retrieval->'candidates') c where c->>'report_id'=item->>'report_id') then raise exception 'Score candidate was not retrieved'; end if;
    if (item->>'score')::numeric not between 0 and 1 or jsonb_typeof(item->'evidence')<>'array'
      or jsonb_typeof(item->'contradictions')<>'array' or jsonb_typeof(item->'unknowns')<>'array' then raise exception 'Invalid score evidence'; end if;
    insert into public.itemtrace_match_scores(report_id,review_round,candidate_id,score,plausible,evidence,contradictions,unknowns,model_assessment,rule_version,checked_settings)
      values(p_report_id,current_round,(item->>'report_id')::uuid,(item->>'score')::numeric,(item->>'plausible')::boolean,
        item->'evidence',item->'contradictions',item->'unknowns',item->'model_assessment',p_rule_version,
        jsonb_build_object('paused',paused_now,'matching_enabled',matching_now,'review_threshold',threshold_now,'candidate_limit',(select number_value from public.itemtrace_settings where key='candidate_limit')));
  end loop;
  select s.candidate_id,s.score into best_id,top_score from public.itemtrace_match_scores s
    where s.report_id=p_report_id and s.review_round=current_round and s.plausible and s.score>=threshold_now
    order by s.score desc,jsonb_array_length(s.evidence) desc,s.candidate_id asc limit 1;
  if best_id is distinct from p_top_candidate_id then raise exception 'Only strongest eligible candidate may enter review'; end if;
  final_status:=case when best_id is null then 'no_match_found' else 'awaiting_review' end;
  if best_id is not null then
    insert into public.itemtrace_review_cases(report_id,review_round,candidate_id) values(p_report_id,current_round,best_id);
  end if;
  update public.itemtrace_reports set status=final_status where id=p_report_id;
  return jsonb_build_object('status',final_status,'candidate_id',best_id,'score',top_score,'threshold',threshold_now,'review_round',current_round);
end; $$;

-- Student-owned correction submission. This records a proposal but never
-- changes the report or starts processing.
create or replace function public.itemtrace_submit_report_correction(p_owner_id uuid,p_report_id uuid,
  p_fields jsonb,p_student_note text default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; review_id uuid; correction_id uuid;
begin
  if p_fields is null or jsonb_typeof(p_fields)<>'object' then raise exception 'Correction fields required'; end if;
  if exists(select 1 from jsonb_object_keys(p_fields) k where k not in ('item_type','description','location','occurred_on','occurred_at')) then
    raise exception 'Only permitted report fields may be corrected';
  end if;
  if p_student_note is not null and length(trim(p_student_note))>500 then raise exception 'Correction note is too long'; end if;
  select * into r from public.itemtrace_reports where id=p_report_id and owner_id=p_owner_id for update;
  if r.id is null then raise exception 'Report not found'; end if;
  if r.status<>'needs_review' then raise exception 'Report is not waiting for clarification'; end if;
  select id into review_id from public.itemtrace_review_cases where report_id=p_report_id and status='needs_clarification'
    order by decided_at desc limit 1;
  if review_id is null then raise exception 'Clarification request not found'; end if;
  if exists(select 1 from public.itemtrace_report_corrections where report_id=p_report_id and status='pending') then
    raise exception 'A correction is already waiting for review';
  end if;
  insert into public.itemtrace_report_corrections(report_id,submitted_by,submitted_role,proposed_fields,student_note)
    values(p_report_id,p_owner_id,'student',p_fields,p_student_note) returning id into correction_id;
  insert into public.itemtrace_report_audit(report_id,correction_id,event_type,actor_id,actor_role,reason,details)
    values(p_report_id,correction_id,'student_correction_submitted',p_owner_id,'student',p_student_note,p_fields);
  return jsonb_build_object('status','needs_review','report_id',p_report_id,'correction_id',correction_id);
end; $$;
revoke all on function public.itemtrace_submit_report_correction(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.itemtrace_submit_report_correction(uuid,uuid,jsonb,text) to service_role;

-- Reviewer correction decision. Resume applies the reviewed fields and returns
-- the report to the normal processing pipeline; request_more keeps it held.
create or replace function public.itemtrace_apply_clarification(p_reviewer uuid,p_report_id uuid,
  p_correction_id uuid,p_decision text,p_fields jsonb,p_validation_status text,p_validation_errors jsonb,p_reason text)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; review_id uuid;
  paused_now boolean; next_status text; existing_pending uuid;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if p_decision not in ('resume','request_more') or length(trim(coalesce(p_reason,'')))=0 then raise exception 'Clarification decision and reason required'; end if;
  if p_fields is null or jsonb_typeof(p_fields)<>'object' then raise exception 'Correction fields required'; end if;
  if exists(select 1 from jsonb_object_keys(p_fields) k where k not in ('item_type','description','location','occurred_on','occurred_at')) then
    raise exception 'Only permitted report fields may be corrected';
  end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.status<>'needs_review' then raise exception 'Report is not waiting for clarification'; end if;
  select id into review_id from public.itemtrace_review_cases where report_id=p_report_id and status='needs_clarification'
    order by decided_at desc limit 1;
  if review_id is null then raise exception 'Clarification request not found'; end if;
  select id into existing_pending from public.itemtrace_report_corrections where report_id=p_report_id and status='pending' for update;
  if p_correction_id is not null and existing_pending is distinct from p_correction_id then raise exception 'Correction is not pending'; end if;
  if p_decision='request_more' then
    if existing_pending is not null then
      update public.itemtrace_report_corrections set status='rejected',reviewer_id=p_reviewer,reviewer_reason=trim(p_reason),reviewed_at=now() where id=existing_pending;
    end if;
    update public.itemtrace_exception_cases set reason=trim(p_reason) where report_id=p_report_id and source_task='T5' and status='pending';
    insert into public.itemtrace_report_audit(report_id,correction_id,event_type,actor_id,actor_role,reason,details)
      values(p_report_id,existing_pending,'clarification_requested',p_reviewer,'reviewer',trim(p_reason),jsonb_build_object('fields',p_fields));
    return jsonb_build_object('status','needs_review','report_id',p_report_id);
  end if;
  if p_validation_status<>'valid' then raise exception 'A resumed report must be valid'; end if;
  select enabled into paused_now from public.itemtrace_settings where key='paused';
  next_status:=case when paused_now then 'waiting_paused' else 'waiting_matching' end;
  if existing_pending is not null then
    update public.itemtrace_report_corrections set status='approved',applied_fields=p_fields,reviewer_id=p_reviewer,reviewer_reason=trim(p_reason),reviewed_at=now() where id=existing_pending;
  else
    insert into public.itemtrace_report_corrections(report_id,submitted_by,submitted_role,status,proposed_fields,applied_fields,reviewer_id,reviewer_reason,reviewed_at)
      values(p_report_id,p_reviewer,'reviewer','approved',p_fields,p_fields,p_reviewer,trim(p_reason),now()) returning id into existing_pending;
  end if;
  update public.itemtrace_reports set item_type=coalesce(p_fields->>'item_type',item_type),description=coalesce(p_fields->>'description',description),
    location=coalesce(p_fields->>'location',location),occurred_on=coalesce(p_fields->>'occurred_on',occurred_on),
    occurred_at=coalesce(p_fields->>'occurred_at',occurred_at),validation_status='valid',validation_errors='{}'::jsonb,
    category=null,standardized=null,retrieval=null,status=next_status where id=p_report_id;
  update public.itemtrace_exception_cases set status='resolved',resolved_by=p_reviewer,resolved_at=now()
    where report_id=p_report_id and source_task='T5' and status='pending';
  insert into public.itemtrace_report_audit(report_id,correction_id,event_type,actor_id,actor_role,from_status,to_status,reason,details)
    values(p_report_id,existing_pending,'reviewer_correction_reviewed',p_reviewer,'reviewer','needs_review',next_status,trim(p_reason),p_fields);
  return jsonb_build_object('status',next_status,'report_id',p_report_id,'correction_id',existing_pending);
end; $$;
revoke all on function public.itemtrace_apply_clarification(uuid,uuid,uuid,text,jsonb,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.itemtrace_apply_clarification(uuid,uuid,uuid,text,jsonb,text,jsonb,text) to service_role;

-- Add a durable audit event to every reviewer match decision.
create or replace function public.itemtrace_record_match_decision(p_reviewer uuid,p_case_id uuid,p_decision text,
  p_reason text,p_recipient_report_id uuid default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; paused_now boolean; next_status text; old_report_status text;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if p_decision not in ('approved','rejected','needs_clarification') or length(trim(coalesce(p_reason,'')))=0 then raise exception 'Decision and reason required'; end if;
  select enabled into paused_now from public.itemtrace_settings where key='paused';
  if paused_now then raise exception 'Agent is paused'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  if c.id is null or c.status<>'pending' then raise exception 'Case is not pending'; end if;
  if c.review_due_at<now() then raise exception 'Review is overdue; route to T5 exception'; end if;
  select status into old_report_status from public.itemtrace_reports where id=c.report_id for update;
  if p_decision='approved' and (p_recipient_report_id is null or p_recipient_report_id not in (c.report_id,c.candidate_id)) then raise exception 'Choose one report as recipient'; end if;
  if p_decision<>'approved' and p_recipient_report_id is not null then raise exception 'Recipient is only for approval'; end if;
  update public.itemtrace_review_cases set status=p_decision,reviewer_id=p_reviewer,decision_reason=trim(p_reason),
    decided_at=now(),recipient_report_id=p_recipient_report_id where id=p_case_id;
  next_status:=case p_decision when 'approved' then 'awaiting_notification' when 'rejected' then 'no_match_found' else 'needs_review' end;
  update public.itemtrace_reports set status=next_status where id=c.report_id;
  if p_decision='needs_clarification' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(c.report_id,'T5','pending',trim(p_reason)) on conflict(report_id) do update set source_task='T5',status='pending',reason=excluded.reason,resolved_by=null,resolved_at=null;
  end if;
  insert into public.itemtrace_report_audit(report_id,event_type,actor_id,actor_role,from_status,to_status,reason,details)
    values(c.report_id,'match_decision',p_reviewer,'reviewer',old_report_status,next_status,trim(p_reason),jsonb_build_object('case_id',p_case_id,'decision',p_decision));
  return jsonb_build_object('status',p_decision,'report_status',next_status,'case_id',p_case_id);
end; $$;

-- Overdue decisions are also human-review audit events.
create or replace function public.itemtrace_mark_overdue_reviews() returns integer
  language plpgsql security definer set search_path=public as $$
declare item record; marked integer:=0;
begin
  if (select enabled from public.itemtrace_settings where key='paused') then return 0; end if;
  for item in select id,report_id from public.itemtrace_review_cases where status='pending' and review_due_at<now() for update skip locked loop
    update public.itemtrace_review_cases set status='review_overdue' where id=item.id;
    update public.itemtrace_reports set status='needs_review' where id=item.report_id;
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(item.report_id,'T5','pending','Reviewer decision overdue after one business day') on conflict(report_id) do update set source_task='T5',status='pending',reason=excluded.reason;
    insert into public.itemtrace_report_audit(report_id,event_type,actor_role,to_status,reason,details)
      values(item.report_id,'review_overdue','agent','needs_review','Reviewer decision overdue after one business day',jsonb_build_object('case_id',item.id));
    marked:=marked+1;
  end loop;
  return marked;
end; $$;
