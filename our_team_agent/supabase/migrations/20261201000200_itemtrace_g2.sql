-- ItemTrace G2 only. No Event Radar object is changed.
alter table public.itemtrace_reports add column category text;
alter table public.itemtrace_reports add column standardized jsonb;
alter table public.itemtrace_reports add column retrieval jsonb;
alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check
  check (status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found','awaiting_analysis'));
alter table public.itemtrace_exception_cases drop constraint itemtrace_exception_cases_source_task_check;
alter table public.itemtrace_exception_cases add constraint itemtrace_exception_cases_source_task_check
  check (source_task in ('T1','T2','T3'));
alter table public.itemtrace_settings alter column enabled drop not null;
alter table public.itemtrace_settings add column number_value integer;
alter table public.itemtrace_settings add constraint itemtrace_setting_shape_check
  check ((key in ('paused','matching_enabled') and enabled is not null and number_value is null)
      or (key = 'candidate_limit' and enabled is null and number_value between 1 and 10));
insert into public.itemtrace_settings (key, enabled, number_value, reason)
values ('candidate_limit', null, 10, 'G2 starts at the plan limit of ten')
on conflict (key) do nothing;

create table public.itemtrace_setting_history (
  id uuid primary key default gen_random_uuid(),
  key text not null references public.itemtrace_settings(key) on delete restrict,
  old_value text not null,
  new_value text not null,
  reason text not null check (length(trim(reason)) > 0),
  changed_by uuid not null references auth.users(id) on delete restrict,
  changed_at timestamptz not null default now()
);
alter table public.itemtrace_setting_history enable row level security;
revoke all on public.itemtrace_setting_history from anon, authenticated;
grant select (id,key,old_value,new_value,reason,changed_by,changed_at) on public.itemtrace_setting_history to authenticated;
create policy itemtrace_reviewer_setting_history_read on public.itemtrace_setting_history for select to authenticated
  using (exists (select 1 from public.itemtrace_reviewers r where r.user_id = (select auth.uid())));

-- A real reviewer is checked in the Edge Function and again here. The client
-- cannot call this RPC directly; only the privileged Edge Function can.
create function public.itemtrace_change_setting(p_reviewer uuid, p_key text, p_enabled boolean,
  p_number_value integer, p_reason text) returns jsonb language plpgsql security definer
  set search_path = public as $$
declare old_row public.itemtrace_settings%rowtype; new_value text;
begin
  if not exists (select 1 from public.itemtrace_reviewers where user_id = p_reviewer) then
    raise exception 'Reviewer access required';
  end if;
  if length(trim(coalesce(p_reason,''))) = 0 then raise exception 'Reason required'; end if;
  select * into old_row from public.itemtrace_settings where key = p_key for update;
  if old_row.key is null then raise exception 'Unknown setting'; end if;
  if p_key in ('paused','matching_enabled') then
    if p_enabled is null or p_number_value is not null then raise exception 'Boolean value required'; end if;
    new_value := p_enabled::text;
    update public.itemtrace_settings set enabled=p_enabled, reason=p_reason, changed_by=p_reviewer, changed_at=now()
      where key=p_key;
  elsif p_key = 'candidate_limit' then
    if p_enabled is not null or p_number_value not between 1 and 10 then raise exception 'Candidate limit must be 1 to 10'; end if;
    new_value := p_number_value::text;
    update public.itemtrace_settings set number_value=p_number_value, reason=p_reason, changed_by=p_reviewer, changed_at=now()
      where key=p_key;
  else raise exception 'Unknown setting'; end if;
  insert into public.itemtrace_setting_history(key,old_value,new_value,reason,changed_by)
    values(p_key,case when p_key='candidate_limit' then old_row.number_value::text else old_row.enabled::text end,
      new_value,p_reason,p_reviewer);
  return jsonb_build_object('key',p_key,'value',new_value);
end; $$;
revoke all on function public.itemtrace_change_setting(uuid,text,boolean,integer,text) from public,anon,authenticated;
grant execute on function public.itemtrace_change_setting(uuid,text,boolean,integer,text) to service_role;

-- Final database gate: a pause observed after T2/T3 calculations still blocks
-- their results from being saved. Intake remains untouched.
create function public.itemtrace_apply_processing(p_report_id uuid, p_standardized jsonb,
  p_retrieval jsonb, p_status text, p_error text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.itemtrace_reports%rowtype; paused_now boolean;
begin
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null then raise exception 'Report missing'; end if;
  if r.validation_status <> 'valid' then raise exception 'Only valid reports can advance'; end if;
  select enabled into paused_now from public.itemtrace_settings where key='paused';
  if paused_now then
    update public.itemtrace_reports set status='waiting_paused' where id=p_report_id;
    return jsonb_build_object('status','waiting_paused');
  end if;
  if p_status not in ('waiting_matching','no_match_found','awaiting_analysis','needs_review') then
    raise exception 'Invalid processing status';
  end if;
  if p_status='needs_review' and length(trim(coalesce(p_error,'')))=0 then raise exception 'Exception reason required'; end if;
  update public.itemtrace_reports set category=p_standardized->>'category', standardized=p_standardized,
    retrieval=p_retrieval, status=p_status where id=p_report_id;
  if p_status='needs_review' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(p_report_id,'T3','pending',p_error) on conflict(report_id) do nothing;
  end if;
  return jsonb_build_object('status',p_status,'candidate_count',coalesce((p_retrieval->>'result_count')::integer,0));
end; $$;
revoke all on function public.itemtrace_apply_processing(uuid,jsonb,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.itemtrace_apply_processing(uuid,jsonb,jsonb,text,text) to service_role;

-- Candidate evidence stays behind the privileged function; students can read
-- only their own report and status through the existing column grant.
grant select (category) on public.itemtrace_reports to authenticated;
grant select (number_value, changed_by) on public.itemtrace_settings to authenticated;
