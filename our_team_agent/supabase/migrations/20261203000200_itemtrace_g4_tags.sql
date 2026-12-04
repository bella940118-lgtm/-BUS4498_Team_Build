-- G4 step 2: sourced tags and a shared, task-labelled AI call budget.
alter table public.itemtrace_reports add column tags jsonb not null default '[]'::jsonb
  check (jsonb_typeof(tags)='array');
alter table public.itemtrace_reports add column photo_tagged_at timestamptz;
alter table public.itemtrace_ai_calls add column task text not null default 'ambiguity'
  check (task in ('ambiguity','photo_tags'));

create or replace function public.itemtrace_submit_report(
  p_owner_id uuid,p_client_request_id uuid,p_report jsonb,
  p_validation_status text,p_validation_errors jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if p_validation_status not in ('valid','needs_review') then raise exception 'Invalid validation status'; end if;
  if jsonb_typeof(coalesce(p_report->'tags','[]'::jsonb))<>'array' then raise exception 'Invalid report tags'; end if;
  insert into public.itemtrace_reports
    (owner_id,client_request_id,report_type,item_type,description,location,
     occurred_on,occurred_at,contact_method,contact_value,validation_status,
     validation_errors,status,photo_url,tags)
  values
    (p_owner_id,p_client_request_id,coalesce(p_report->>'report_type',''),
     coalesce(p_report->>'item_type',''),coalesce(p_report->>'description',''),
     coalesce(p_report->>'location',''),coalesce(p_report->>'occurred_on',''),
     coalesce(p_report->>'occurred_at',''),coalesce(p_report->>'contact_method',''),
     coalesce(p_report->>'contact_value',''),p_validation_status,p_validation_errors,
     case when p_validation_status='valid' then 'validated' else 'needs_review' end,
     nullif(p_report->>'photo_url',''),coalesce(p_report->'tags','[]'::jsonb))
  on conflict (owner_id,client_request_id) do nothing returning * into r;
  if r.id is null then
    select * into r from public.itemtrace_reports
      where owner_id=p_owner_id and client_request_id=p_client_request_id;
  elsif r.status='needs_review' then
    insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
      values(r.id,'T1','pending','Report has missing or invalid fields')
      on conflict(report_id) do nothing;
  end if;
  return jsonb_build_object('report_id',r.id,'status',r.status,
    'validation_errors',r.validation_errors);
end; $$;
revoke all on function public.itemtrace_submit_report(uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.itemtrace_submit_report(uuid,uuid,jsonb,text,jsonb) to service_role;

create function public.itemtrace_reserve_ai_call(p_report_id uuid,p_model text,p_task text)
  returns boolean language plpgsql security definer set search_path=public as $$
declare used_today integer;
begin
  if p_model<>'gpt-4.1-mini' or p_task not in ('ambiguity','photo_tags') then raise exception 'Model or task not allowed'; end if;
  if (select enabled from public.itemtrace_settings where key='paused') then return false; end if;
  if p_task='ambiguity' and (
      not (select enabled from public.itemtrace_settings where key='matching_enabled')
      or not exists(select 1 from public.itemtrace_reports where id=p_report_id and status='awaiting_analysis')) then return false; end if;
  if p_task='photo_tags' and not exists(select 1 from public.itemtrace_reports
      where id=p_report_id and validation_status='valid' and photo_url is not null
        and photo_tagged_at is null and status in ('validated','waiting_paused','waiting_matching')) then return false; end if;
  perform pg_advisory_xact_lock(4918,20261202);
  select count(*) into used_today from public.itemtrace_ai_calls where called_at>=date_trunc('day',now());
  if used_today>=20 then return false; end if;
  insert into public.itemtrace_ai_calls(report_id,model,task) values(p_report_id,p_model,p_task);
  return true;
end; $$;
revoke all on function public.itemtrace_reserve_ai_call(uuid,text,text) from public,anon,authenticated;
grant execute on function public.itemtrace_reserve_ai_call(uuid,text,text) to service_role;

create function public.itemtrace_hold_t2(p_report_id uuid,p_reason text)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if length(trim(coalesce(p_reason,'')))=0 then raise exception 'T2 reason required'; end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.validation_status<>'valid' or r.status not in ('validated','waiting_paused','waiting_matching') then raise exception 'T2 report unavailable'; end if;
  update public.itemtrace_reports set status='needs_review' where id=p_report_id;
  insert into public.itemtrace_exception_cases(report_id,source_task,status,reason)
    values(p_report_id,'T2','pending',trim(p_reason)) on conflict(report_id) do nothing;
  return jsonb_build_object('status','needs_review');
end; $$;
revoke all on function public.itemtrace_hold_t2(uuid,text) from public,anon,authenticated;
grant execute on function public.itemtrace_hold_t2(uuid,text) to service_role;
