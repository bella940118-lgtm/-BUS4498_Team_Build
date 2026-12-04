-- One-time production scan: move open, decision-free implausible reports to
-- reviewer cleanup. The status trigger records the transition.
update public.itemtrace_reports r
set status='suspended',
  suspension_reason=public.itemtrace_implausible_reason(r.item_type,s.text_value)
from public.itemtrace_settings s
where s.key='implausible_items'
  and r.status in ('validated','needs_review','waiting_paused','waiting_matching',
    'no_match_found','awaiting_analysis','awaiting_review')
  and public.itemtrace_implausible_reason(r.item_type,s.text_value) is not null
  and not exists(select 1 from public.itemtrace_review_cases c
    where c.report_id=r.id or c.candidate_id=r.id)
  and not exists(select 1 from public.itemtrace_match_scores m
    where m.report_id=r.id or m.candidate_id=r.id)
  and not exists(select 1 from public.itemtrace_email_deliveries e where e.report_id=r.id)
returning r.id,r.status,r.suspension_reason;
