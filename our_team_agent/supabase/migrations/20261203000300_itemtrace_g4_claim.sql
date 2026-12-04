-- G4 step 4: a reviewer records physical pickup after onsite ID inspection.
alter table public.itemtrace_reports drop constraint itemtrace_reports_status_check;
alter table public.itemtrace_reports add constraint itemtrace_reports_status_check
  check(status in ('validated','needs_review','waiting_paused','waiting_matching','no_match_found',
    'awaiting_analysis','awaiting_review','awaiting_notification','claimed'));

create table public.itemtrace_claims (
  case_id uuid primary key references public.itemtrace_review_cases(id) on delete restrict,
  report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  recipient_report_id uuid not null references public.itemtrace_reports(id) on delete restrict,
  claimed_by uuid not null references auth.users(id) on delete restrict,
  identity_checked_in_person boolean not null check(identity_checked_in_person),
  claimed_at timestamptz not null default now()
);
alter table public.itemtrace_claims enable row level security;
revoke all on public.itemtrace_claims from anon,authenticated;
grant select(case_id,report_id,recipient_report_id,claimed_by,identity_checked_in_person,claimed_at)
  on public.itemtrace_claims to authenticated;
create policy itemtrace_reviewer_claim_read on public.itemtrace_claims for select to authenticated
  using(exists(select 1 from public.itemtrace_reviewers r where r.user_id=(select auth.uid())));

create function public.itemtrace_mark_claimed(p_reviewer uuid,p_case_id uuid,p_identity_checked boolean)
  returns jsonb language plpgsql security definer set search_path=public as $$
declare c public.itemtrace_review_cases%rowtype; claimed_time timestamptz;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  if (select enabled from public.itemtrace_settings where key='paused') then raise exception 'Agent is paused'; end if;
  if p_identity_checked is distinct from true then raise exception 'Confirm in-person ID check'; end if;
  select * into c from public.itemtrace_review_cases where id=p_case_id for update;
  if c.id is null or c.status<>'approved' or c.recipient_report_id is null then raise exception 'Approved case required'; end if;
  if not exists(select 1 from public.itemtrace_reports where id=c.report_id and status='awaiting_notification') then raise exception 'Report is not ready to claim'; end if;
  insert into public.itemtrace_claims(case_id,report_id,recipient_report_id,claimed_by,identity_checked_in_person)
    values(c.id,c.report_id,c.recipient_report_id,p_reviewer,true)
    returning claimed_at into claimed_time;
  update public.itemtrace_reports set status='claimed' where id=c.report_id;
  return jsonb_build_object('status','claimed','report_id',c.report_id,'recipient_report_id',c.recipient_report_id,'claimed_at',claimed_time);
end; $$;
revoke all on function public.itemtrace_mark_claimed(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.itemtrace_mark_claimed(uuid,uuid,boolean) to service_role;
