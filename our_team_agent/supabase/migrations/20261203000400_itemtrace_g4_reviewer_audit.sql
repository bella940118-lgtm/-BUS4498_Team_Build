-- Keep reviewer identity in historical decisions after access is later revoked.
alter table public.itemtrace_review_cases
  drop constraint itemtrace_review_cases_reviewer_id_fkey;
alter table public.itemtrace_review_cases
  add constraint itemtrace_review_cases_reviewer_id_fkey
  foreign key(reviewer_id) references auth.users(id) on delete restrict;
