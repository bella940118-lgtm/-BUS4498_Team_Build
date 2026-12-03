-- ItemTrace G1 only. No Event Radar tables, functions, or records are changed.
create table if not exists public.itemtrace_reviewers (
  user_id uuid primary key references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.itemtrace_settings (
  key text primary key,
  enabled boolean not null,
  reason text not null,
  changed_by uuid references auth.users(id) on delete restrict,
  changed_at timestamptz not null default now()
);
insert into public.itemtrace_settings (key, enabled, reason)
values ('matching_enabled', false, 'G1 starts with autonomous matching off'),
       ('paused', false, 'Intake may validate; matching remains off')
on conflict (key) do nothing;

create table if not exists public.itemtrace_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  client_request_id uuid not null,
  report_type text not null default '',
  item_type text not null default '',
  description text not null default '',
  location text not null default '',
  occurred_on text not null default '',
  occurred_at text not null default '',
  contact_method text not null default '',
  contact_value text not null default '',
  validation_status text not null check (validation_status in ('valid', 'needs_review')),
  validation_errors jsonb not null default '{}'::jsonb,
  status text not null check (status in ('validated', 'needs_review')),
  created_at timestamptz not null default now(),
  unique (owner_id, client_request_id)
);

create table if not exists public.itemtrace_exception_cases (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null unique references public.itemtrace_reports(id) on delete restrict,
  source_task text not null check (source_task = 'T1'),
  status text not null check (status = 'pending'),
  reason text not null,
  created_at timestamptz not null default now()
);

alter table public.itemtrace_reviewers enable row level security;
alter table public.itemtrace_settings enable row level security;
alter table public.itemtrace_reports enable row level security;
alter table public.itemtrace_exception_cases enable row level security;
revoke all on public.itemtrace_reviewers, public.itemtrace_settings, public.itemtrace_reports, public.itemtrace_exception_cases from anon, authenticated;

grant select (id, report_type, item_type, description, location, occurred_on, occurred_at, validation_status, validation_errors, status, created_at)
  on public.itemtrace_reports to authenticated;
grant select (user_id) on public.itemtrace_reviewers to authenticated;
grant select (id, report_id, source_task, status, reason, created_at) on public.itemtrace_exception_cases to authenticated;
grant select (key, enabled, reason, changed_at) on public.itemtrace_settings to authenticated;

create policy itemtrace_own_report_read on public.itemtrace_reports for select to authenticated
  using (owner_id = (select auth.uid()) or exists
    (select 1 from public.itemtrace_reviewers r where r.user_id = (select auth.uid())));
create policy itemtrace_reviewer_self_read on public.itemtrace_reviewers for select to authenticated
  using (user_id = (select auth.uid()));
create policy itemtrace_reviewer_exception_read on public.itemtrace_exception_cases for select to authenticated
  using (exists (select 1 from public.itemtrace_reviewers r where r.user_id = (select auth.uid())));
create policy itemtrace_reviewer_settings_read on public.itemtrace_settings for select to authenticated
  using (exists (select 1 from public.itemtrace_reviewers r where r.user_id = (select auth.uid())));

-- The Edge Function verifies the signed-in user before calling this atomic writer.
create or replace function public.itemtrace_submit_report(
  p_owner_id uuid, p_client_request_id uuid, p_report jsonb,
  p_validation_status text, p_validation_errors jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.itemtrace_reports%rowtype;
begin
  if p_validation_status not in ('valid', 'needs_review') then
    raise exception 'Invalid validation status';
  end if;
  insert into public.itemtrace_reports
    (owner_id, client_request_id, report_type, item_type, description, location,
     occurred_on, occurred_at, contact_method, contact_value, validation_status,
     validation_errors, status)
  values
    (p_owner_id, p_client_request_id, coalesce(p_report->>'report_type',''),
     coalesce(p_report->>'item_type',''), coalesce(p_report->>'description',''),
     coalesce(p_report->>'location',''), coalesce(p_report->>'occurred_on',''),
     coalesce(p_report->>'occurred_at',''), coalesce(p_report->>'contact_method',''),
     coalesce(p_report->>'contact_value',''), p_validation_status,
     p_validation_errors, case when p_validation_status = 'valid' then 'validated' else 'needs_review' end)
  on conflict (owner_id, client_request_id) do nothing
  returning * into r;
  if r.id is null then
    select * into r from public.itemtrace_reports
      where owner_id = p_owner_id and client_request_id = p_client_request_id;
  elsif r.status = 'needs_review' then
    insert into public.itemtrace_exception_cases (report_id, source_task, status, reason)
      values (r.id, 'T1', 'pending', 'Report has missing or invalid fields')
      on conflict (report_id) do nothing;
  end if;
  return jsonb_build_object('report_id', r.id, 'status', r.status,
    'validation_errors', r.validation_errors);
end; $$;
revoke all on function public.itemtrace_submit_report(uuid, uuid, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.itemtrace_submit_report(uuid, uuid, jsonb, text, jsonb) to service_role;
