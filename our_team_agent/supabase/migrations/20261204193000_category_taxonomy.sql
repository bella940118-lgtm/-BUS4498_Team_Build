-- Keep T2 categories within the seven choices offered by the report form.
create or replace function public.itemtrace_apply_processing(p_report_id uuid, p_standardized jsonb,
  p_retrieval jsonb, p_status text, p_error text default null) returns jsonb
  language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; paused_now boolean;
begin
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null then raise exception 'Report missing'; end if;
  if r.status='suspended' then raise exception 'Suspended reports cannot be processed'; end if;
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
  if p_standardized->>'category' not in ('bags','electronics','keys','cards','wallets','clothing','other')
    or p_standardized->>'category' is null then raise exception 'Invalid standardized category'; end if;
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

-- Audit only undecided reports that already reached T2. Decided cases retain
-- their stored category; public browsing projects them into this taxonomy.
with corrections(id,old_category,new_category) as (values
  ('eb598bc1-8e2d-42db-b505-e69c30ed985a'::uuid,'cable','electronics'),
  ('019a0ea3-a353-40eb-aa63-8cd091fca1ab'::uuid,'cable','electronics'),
  ('22812626-2648-4d2c-8797-ac22c3850bf2'::uuid,'glasses','other')
)
update public.itemtrace_reports r set category=c.new_category,
  standardized=case when jsonb_typeof(r.standardized)='object'
    then jsonb_set(r.standardized,'{category}',to_jsonb(c.new_category)) else r.standardized end
from corrections c
where r.id=c.id and r.category=c.old_category
  and not exists (select 1 from public.itemtrace_review_cases d
    where (d.report_id=r.id or d.candidate_id=r.id) and d.status not in ('pending','review_overdue'))
returning r.id,c.old_category,r.category as new_category;
