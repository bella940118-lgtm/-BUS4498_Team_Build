-- The report status trigger creates an ordinary audit row at intake.
-- Deletion removes that row but continues to reject real review decisions.
create or replace function public.itemtrace_delete_suspended(p_reviewer uuid,p_report_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if not exists(select 1 from public.itemtrace_reviewers where user_id=p_reviewer) then raise exception 'Reviewer access required'; end if;
  select * into r from public.itemtrace_reports where id=p_report_id for update;
  if r.id is null or r.status<>'suspended' then raise exception 'Suspended report unavailable'; end if;
  if exists(select 1 from public.itemtrace_review_cases where report_id=r.id or candidate_id=r.id or recipient_report_id=r.id)
    or exists(select 1 from public.itemtrace_match_scores where report_id=r.id or candidate_id=r.id)
    or exists(select 1 from public.itemtrace_claims where report_id=r.id or recipient_report_id=r.id)
    or exists(select 1 from public.itemtrace_public_claim_requests where report_id=r.id)
    or exists(select 1 from public.itemtrace_email_deliveries where report_id=r.id)
    or exists(select 1 from public.itemtrace_ai_calls where report_id=r.id)
    or exists(select 1 from public.itemtrace_report_corrections where report_id=r.id)
    or exists(select 1 from public.itemtrace_report_audit where report_id=r.id and event_type<>'status_transition')
    then raise exception 'Suspended report has dependent decisions and cannot be deleted'; end if;
  delete from public.itemtrace_exception_cases where report_id=r.id;
  delete from public.itemtrace_report_audit where report_id=r.id;
  delete from public.itemtrace_report_status_history where report_id=r.id;
  delete from public.itemtrace_reports where id=r.id;
  return jsonb_build_object('report_id',r.id,'deleted',true,'photo_url',r.photo_url);
end; $$;
revoke all on function public.itemtrace_delete_suspended(uuid,uuid) from public,anon,authenticated;
grant execute on function public.itemtrace_delete_suspended(uuid,uuid) to service_role;
