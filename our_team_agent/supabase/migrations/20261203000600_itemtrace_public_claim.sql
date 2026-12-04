-- Public claim requests are separate from reviewer-approved, in-person G4 claims.
alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check
  check(status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found',
    'awaiting_analysis','awaiting_review','awaiting_notification','claimed','claim_pending_pickup'));

create table public.itemtrace_public_claim_requests (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null unique references public.itemtrace_reports(id) on delete restrict,
  item_type text not null,
  claimant_email text not null check(length(claimant_email) between 3 and 254),
  requested_at timestamptz not null default now(),
  email_status text not null default 'pending' check(email_status in ('pending','sent','failed')),
  email_sent_at timestamptz,
  email_message_id text,
  check((email_status='sent' and email_sent_at is not null and email_message_id is not null)
    or (email_status<>'sent' and email_sent_at is null and email_message_id is null))
);
create index itemtrace_public_claim_email_queue on public.itemtrace_public_claim_requests(email_status,requested_at);
alter table public.itemtrace_public_claim_requests enable row level security;
revoke all on public.itemtrace_public_claim_requests from anon,authenticated;

create function public.itemtrace_request_public_claim(p_report_id uuid,p_email text)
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
  if r.status='claim_pending_pickup' then
    select * into existing from public.itemtrace_public_claim_requests where report_id=r.id;
    if existing.id is not null and existing.claimant_email=clean_email then
      return jsonb_build_object('claim_id',existing.id,'report_id',r.id,'status',r.status,
        'email_status',existing.email_status,'requested_at',existing.requested_at);
    end if;
    raise exception 'This item already has a claim request';
  end if;
  if r.status not in ('no_match_found','waiting_matching') then
    raise exception 'This item is not available for public claim';
  end if;
  insert into public.itemtrace_public_claim_requests(report_id,item_type,claimant_email)
    values(r.id,r.item_type,clean_email) returning * into new_claim;
  update public.itemtrace_reports set status='claim_pending_pickup' where id=r.id;
  return jsonb_build_object('claim_id',new_claim.id,'report_id',r.id,'status','claim_pending_pickup',
    'email_status',new_claim.email_status,'requested_at',new_claim.requested_at);
end; $$;
revoke all on function public.itemtrace_request_public_claim(uuid,text) from public,anon,authenticated;
grant execute on function public.itemtrace_request_public_claim(uuid,text) to service_role;
