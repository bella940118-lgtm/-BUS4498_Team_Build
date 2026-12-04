-- Delivery receipts are private to the service role. Never expose addresses in public queues.
create table public.itemtrace_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  kind text not null check(kind in ('match_approved','claim_confirmation','found_candidate','thank_you','test')),
  report_id uuid references public.itemtrace_reports(id) on delete restrict,
  recipient_email text not null,
  subject text not null,
  body_text text not null,
  delivery_status text not null default 'pending' check(delivery_status in ('pending','sent')),
  last_attempt_status text check(last_attempt_status in ('failed','accepted')),
  attempt_count integer not null default 0,
  last_error text,
  attempted_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  created_at timestamptz not null default now(),
  check((delivery_status='sent' and sent_at is not null and provider_message_id is not null)
    or (delivery_status='pending' and sent_at is null and provider_message_id is null))
);
create index itemtrace_email_deliveries_pending on public.itemtrace_email_deliveries(delivery_status,created_at);
alter table public.itemtrace_email_deliveries enable row level security;
revoke all on public.itemtrace_email_deliveries from anon,authenticated;

alter table public.itemtrace_claims add column thank_you_message text
  check(thank_you_message is null or length(thank_you_message) between 1 and 500);

alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check
  check(status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found',
    'awaiting_analysis','awaiting_review','awaiting_notification','notified','claimed','claim_pending_pickup'));

-- Pickup remains available only after the approved notice was accepted by Resend.
create or replace function public.itemtrace_mark_claimed(p_reviewer uuid,p_case_id uuid,p_identity_checked boolean)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; claimed_time timestamptz;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if (select enabled from public.itemtrace_settings where key='paused') then raise exception 'Agent is paused'; end if;
  if p_identity_checked is distinct from true then raise exception 'Confirm in-person ID check'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  if c.id is null or c.status<>'approved' or c.recipient_report_id is null then raise exception 'Approved case required'; end if;
  if not exists(select 1 from public.itemtrace_reports where id=c.report_id and status='notified') then raise exception 'Approved notice must be sent before pickup'; end if;
  insert into public.itemtrace_claims(case_id,report_id,recipient_report_id,claimed_by,identity_checked_in_person)
    values(c.id,c.report_id,c.recipient_report_id,p_reviewer,true)
    returning claimed_at into claimed_time;
  update public.itemtrace_reports set status='claimed' where id=c.report_id;
  return jsonb_build_object('status','claimed','report_id',c.report_id,'recipient_report_id',c.recipient_report_id,'claimed_at',claimed_time);
end; $$;
