-- G4 step 1: private, owner-scoped report photos. Existing reports remain unchanged.
alter table public.itemtrace_reports add column photo_url text;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('itemtrace-photos','itemtrace-photos',false,5242880,array['image/jpeg','image/png'])
on conflict (id) do nothing;

create policy itemtrace_photo_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id='itemtrace-photos' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy itemtrace_photo_owner_reviewer_read on storage.objects for select to authenticated
  using (bucket_id='itemtrace-photos' and (
    (storage.foldername(name))[1]=(select auth.uid())::text
    or exists (select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid()))));

create or replace function public.itemtrace_submit_report(
  p_owner_id uuid, p_client_request_id uuid, p_report jsonb,
  p_validation_status text, p_validation_errors jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if p_validation_status not in ('valid','needs_review') then raise exception 'Invalid validation status'; end if;
  insert into public.itemtrace_reports
    (owner_id,client_request_id,report_type,item_type,description,location,
     occurred_on,occurred_at,contact_method,contact_value,validation_status,
     validation_errors,status,photo_url)
  values
    (p_owner_id,p_client_request_id,coalesce(p_report->>'report_type',''),
     coalesce(p_report->>'item_type',''),coalesce(p_report->>'description',''),
     coalesce(p_report->>'location',''),coalesce(p_report->>'occurred_on',''),
     coalesce(p_report->>'occurred_at',''),coalesce(p_report->>'contact_method',''),
     coalesce(p_report->>'contact_value',''),p_validation_status,p_validation_errors,
     case when p_validation_status='valid' then 'validated' else 'needs_review' end,
     nullif(p_report->>'photo_url',''))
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
