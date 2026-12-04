-- Keep the public request atomic while allowing every valid, unclaimed Found report.
create or replace function public.itemtrace_request_public_claim(p_report_id uuid,p_email text)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype; existing public.itemtrace_public_claim_requests%rowtype;
  clean_email text; new_claim public.itemtrace_public_claim_requests%rowtype;
begin
  clean_email:=lower(trim(coalesce(p_email,'')));
  if length(clean_email)>254 or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.report_type<>'found' or r.validation_status<>'valid' then
    raise exception 'Found item unavailable for claim';
  end if;
  if r.status='claimed' then raise exception 'This item has already been collected'; end if;
  select * into existing from public.itemtrace_public_claim_requests where report_id=r.id;
  if existing.id is not null then
    if existing.claimant_email=clean_email then
      return jsonb_build_object('claim_id',existing.id,'report_id',r.id,'status',r.status,
        'email_status',existing.email_status,'requested_at',existing.requested_at);
    end if;
    raise exception 'This item already has a claim request';
  end if;
  if r.status='claim_pending_pickup' then raise exception 'This item already has a claim request'; end if;
  insert into public.itemtrace_public_claim_requests(report_id,item_type,claimant_email)
    values(r.id,r.item_type,clean_email) returning * into new_claim;
  update public.itemtrace_reports set status='claim_pending_pickup' where id=r.id;
  return jsonb_build_object('claim_id',new_claim.id,'report_id',r.id,'status','claim_pending_pickup',
    'email_status',new_claim.email_status,'requested_at',new_claim.requested_at);
end; $$;
revoke all on function public.itemtrace_request_public_claim(uuid,text) from public,anon,authenticated;
grant execute on function public.itemtrace_request_public_claim(uuid,text) to service_role;
