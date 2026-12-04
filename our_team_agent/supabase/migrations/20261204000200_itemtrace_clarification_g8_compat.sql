-- ItemTrace compatibility only: preserve Bella's auto-approval contract while
-- clarification reprocessing introduces multiple review rounds.
-- Prepare locally; do not apply this migration during code review.

create or replace function public.itemtrace_record_auto_review_reasons(
  p_report_id uuid,
  p_reasons jsonb
) returns void
  language plpgsql security definer set search_path=public as $$
declare current_case uuid;
begin
  if jsonb_typeof(p_reasons)<>'array' then
    raise exception 'Review reasons must be an array';
  end if;
  select id into current_case
    from public.itemtrace_review_cases
    where report_id=p_report_id and status='pending'
    order by review_round desc,created_at desc
    limit 1
    for update;
  if current_case is null then
    raise exception 'Pending review case not found';
  end if;
  perform set_config('itemtrace.setting_reasons','on',true);
  update public.itemtrace_review_cases
    set auto_review_reasons=p_reasons
    where id=current_case;
end; $$;

create or replace function public.itemtrace_auto_approve(
  p_report_id uuid,
  p_candidate_id uuid,
  p_conditions jsonb
) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare
  c public.itemtrace_review_cases%rowtype;
  r public.itemtrace_reports%rowtype;
  other public.itemtrace_reports%rowtype;
  s public.itemtrace_match_scores%rowtype;
  cutoff numeric;
  lost_id uuid;
  history_id bigint;
begin
  if (select enabled from public.itemtrace_settings where key='paused')
    or not (select enabled from public.itemtrace_settings where key='matching_enabled')
  then
    raise exception 'Agent cannot approve while paused or matching is off';
  end if;

  select decimal_value into cutoff
    from public.itemtrace_settings
    where key='auto_approve_threshold';

  select * into c
    from public.itemtrace_review_cases
    where report_id=p_report_id
      and candidate_id=p_candidate_id
      and status='pending'
    order by review_round desc,created_at desc
    limit 1
    for update;

  select * into r from public.itemtrace_reports
    where id=p_report_id for update;
  select * into other from public.itemtrace_reports
    where id=p_candidate_id;
  select * into s
    from public.itemtrace_match_scores
    where report_id=p_report_id
      and review_round=c.review_round
      and candidate_id=p_candidate_id;

  if c.id is null
    or c.status<>'pending'
    or c.candidate_id<>p_candidate_id
    or r.status<>'awaiting_review'
    or s.id is null
    or not s.plausible
    or s.score<cutoff
    or (s.model_assessment is not null and s.model_assessment<>'null'::jsonb)
  then
    raise exception 'Auto-approval prerequisites failed';
  end if;

  if r.report_type=other.report_type
    or r.category is distinct from other.category
    or lower(regexp_replace(trim(r.location),'\s+',' ','g'))
      <> lower(regexp_replace(trim(other.location),'\s+',' ','g'))
    or r.occurred_on !~ '^\d{4}-\d{2}-\d{2}$'
    or other.occurred_on !~ '^\d{4}-\d{2}-\d{2}$'
    or abs(r.occurred_on::date-other.occurred_on::date)>7
    or (case when r.report_type='found' then r.occurred_on::date else other.occurred_on::date end)
       < (case when r.report_type='lost' then r.occurred_on::date else other.occurred_on::date end)
  then
    raise exception 'Category, location, or date gate failed';
  end if;

  if p_conditions->>'same_category'<>'true'
    or p_conditions->>'same_location'<>'true'
    or p_conditions->>'dates_within_7_days'<>'true'
    or p_conditions->>'no_ai_ambiguity'<>'true'
    or jsonb_array_length(coalesce(p_conditions->'matching_color','[]'::jsonb))=0
    or jsonb_array_length(coalesce(p_conditions->'matching_item_keywords','[]'::jsonb))=0
    or jsonb_array_length(coalesce(p_conditions->'shared_description_keywords','[]'::jsonb))<2
    or p_conditions->>'exact_labels'<>'true'
  then
    raise exception 'Description evidence is not strong enough';
  end if;

  lost_id:=case when r.report_type='lost' then r.id else other.id end;
  update public.itemtrace_review_cases
    set status='approved',
      approval_source='agent',
      approval_round=approval_round+1,
      auto_score=s.score,
      auto_conditions=p_conditions,
      auto_approved_at=now(),
      decision_reason='Agent auto-approval: strict gates passed',
      decided_at=now(),
      recipient_report_id=lost_id
    where id=c.id;

  update public.itemtrace_reports
    set status='awaiting_notification'
    where id=r.id;

  select max(id) into history_id
    from public.itemtrace_report_status_history
    where report_id=r.id;
  update public.itemtrace_report_status_history
    set actor_type='agent',
      details=jsonb_build_object(
        'case_id',c.id,
        'score',s.score,
        'conditions',p_conditions,
        'decision','auto_approved'
      )
    where id=history_id;

  return jsonb_build_object(
    'case_id',c.id,
    'status','approved',
    'report_status','awaiting_notification',
    'score',s.score,
    'review_round',c.review_round
  );
end; $$;

create or replace function public.itemtrace_record_match_decision(
  p_reviewer uuid,
  p_case_id uuid,
  p_decision text,
  p_reason text,
  p_recipient_report_id uuid default null
) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare
  c public.itemtrace_review_cases%rowtype;
  paused_now boolean;
  next_status text;
  old_report_status text;
  history_id bigint;
begin
  if not exists(
    select 1 from public.itemtrace_reviewers where user_id=p_reviewer
  ) then
    raise exception 'Reviewer access required';
  end if;
  if p_decision not in ('approved','rejected','needs_clarification')
    or length(trim(coalesce(p_reason,'')))=0
  then
    raise exception 'Decision and reason required';
  end if;
  select enabled into paused_now
    from public.itemtrace_settings where key='paused';
  if paused_now then
    raise exception 'Agent is paused';
  end if;
  select * into c from public.itemtrace_review_cases
    where id=p_case_id for update;
  if c.id is null or c.status<>'pending' then
    raise exception 'Case is not pending';
  end if;
  if c.review_due_at<now() then
    raise exception 'Review is overdue; route to exception';
  end if;
  select status into old_report_status
    from public.itemtrace_reports
    where id=c.report_id for update;
  if p_decision='approved'
    and (p_recipient_report_id is null
      or p_recipient_report_id not in (c.report_id,c.candidate_id))
  then
    raise exception 'Choose one report as recipient';
  end if;
  if p_decision<>'approved' and p_recipient_report_id is not null then
    raise exception 'Recipient is only for approval';
  end if;

  update public.itemtrace_review_cases
    set status=p_decision,
      reviewer_id=p_reviewer,
      approval_source='reviewer',
      approval_round=approval_round+case when p_decision='approved' then 1 else 0 end,
      decision_reason=trim(p_reason),
      decided_at=now(),
      recipient_report_id=p_recipient_report_id
    where id=p_case_id;

  next_status:=case p_decision
    when 'approved' then 'awaiting_notification'
    when 'rejected' then 'no_match_found'
    else 'needs_review'
  end;
  update public.itemtrace_reports
    set status=next_status
    where id=c.report_id;

  select max(id) into history_id
    from public.itemtrace_report_status_history
    where report_id=c.report_id;
  update public.itemtrace_report_status_history
    set actor_type='reviewer',
      actor_id=p_reviewer,
      details=jsonb_build_object(
        'case_id',c.id,
        'decision',p_decision,
        'reason',trim(p_reason)
      )
    where id=history_id;

  if p_decision='needs_clarification' then
    insert into public.itemtrace_exception_cases(
      report_id,source_task,status,reason
    )
    values(c.report_id,'T5','pending',trim(p_reason))
    on conflict(report_id) do update set
      source_task='T5',
      status='pending',
      reason=excluded.reason,
      resolved_by=null,
      resolved_at=null;
  end if;

  insert into public.itemtrace_report_audit(
    report_id,event_type,actor_id,actor_role,from_status,to_status,reason,details
  )
  values(
    c.report_id,'match_decision',p_reviewer,'reviewer',
    old_report_status,next_status,trim(p_reason),
    jsonb_build_object('case_id',p_case_id,'decision',p_decision)
  );

  return jsonb_build_object(
    'status',p_decision,
    'report_status',next_status,
    'case_id',p_case_id,
    'review_round',c.review_round
  );
end; $$;

create or replace function public.itemtrace_mark_overdue_reviews()
returns integer
  language plpgsql security definer set search_path=public as $$
declare
  item record;
  marked integer:=0;
  history_id bigint;
begin
  if (select enabled from public.itemtrace_settings where key='paused') then
    return 0;
  end if;
  for item in
    select id,report_id
    from public.itemtrace_review_cases
    where status='pending' and review_due_at<now()
    for update skip locked
  loop
    update public.itemtrace_review_cases
      set status='review_overdue'
      where id=item.id;
    update public.itemtrace_reports
      set status='needs_review'
      where id=item.report_id;
    select max(id) into history_id
      from public.itemtrace_report_status_history
      where report_id=item.report_id;
    update public.itemtrace_report_status_history
      set actor_type='agent',
        details=jsonb_build_object(
          'case_id',item.id,
          'decision','review_overdue'
        )
      where id=history_id;
    insert into public.itemtrace_exception_cases(
      report_id,source_task,status,reason
    )
    values(
      item.report_id,'T5','pending',
      'Reviewer decision overdue after one business day'
    )
    on conflict(report_id) do update set
      source_task='T5',
      status='pending',
      reason=excluded.reason;
    insert into public.itemtrace_report_audit(
      report_id,event_type,actor_role,to_status,reason,details
    )
    values(
      item.report_id,'review_overdue','agent','needs_review',
      'Reviewer decision overdue after one business day',
      jsonb_build_object('case_id',item.id)
    );
    marked:=marked+1;
  end loop;
  return marked;
end; $$;
