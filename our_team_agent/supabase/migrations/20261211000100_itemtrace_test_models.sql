create or replace function public.itemtrace_reserve_ai_call(p_report_id uuid,p_model text,p_task text)
  returns boolean language plpgsql security definer set search_path=public as $$
declare used_today integer;
begin
  if p_model not in ('gpt-4.1-mini','gpt-6-sol') or p_task not in ('ambiguity','photo_tags') then raise exception 'Model or task not allowed'; end if;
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
