-- Interior details are optional and never part of building-level matching.
alter table public.itemtrace_reports
  add column location_details text not null default ''
  constraint itemtrace_location_details_length check (char_length(location_details) <= 240);

create or replace function public.itemtrace_submit_report(
  p_owner_id uuid,p_client_request_id uuid,p_report jsonb,
  p_validation_status text,p_validation_errors jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; choice text;
begin
  if p_validation_status not in ('valid','needs_review') then raise exception 'Invalid validation status'; end if;
  if jsonb_typeof(coalesce(p_report->'tags','[]'::jsonb))<>'array' then raise exception 'Invalid report tags'; end if;
  choice:=nullif(lower(trim(coalesce(p_report->>'category',''))),'');
  if choice is not null and choice not in ('bags','electronics','keys','cards','wallets','clothing','other') then
    raise exception 'Invalid report category';
  end if;
  insert into public.itemtrace_reports
    (owner_id,client_request_id,report_type,item_type,description,location,location_details,
     occurred_on,occurred_at,contact_method,contact_value,validation_status,
     validation_errors,status,photo_url,tags,category)
  values
    (p_owner_id,p_client_request_id,coalesce(p_report->>'report_type',''),
     coalesce(p_report->>'item_type',''),coalesce(p_report->>'description',''),
     coalesce(p_report->>'location',''),coalesce(p_report->>'location_details',''),
     coalesce(p_report->>'occurred_on',''),coalesce(p_report->>'occurred_at',''),
     coalesce(p_report->>'contact_method',''),coalesce(p_report->>'contact_value',''),
     p_validation_status,p_validation_errors,
     case when p_validation_status='valid' then 'validated' else 'needs_review' end,
     nullif(p_report->>'photo_url',''),coalesce(p_report->'tags','[]'::jsonb),choice)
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
