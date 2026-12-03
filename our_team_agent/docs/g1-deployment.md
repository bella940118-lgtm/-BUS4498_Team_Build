# G1 deployment steps — prepared, not deployed

The Supabase project is shared with Event Radar. Every object below starts with `itemtrace_`, except the platform-required Supabase function folder name `itemtrace-agent`. The migration does not alter Event Radar objects. Do not use real student data until the instructor approves it and the live website has sign-in and access checks.

1. In the existing Supabase project `vymksytzzgoxonfvvgzj`, open **SQL Editor**. Review and run `supabase/migrations/20261201000100_itemtrace_g1.sql` once. It creates only `itemtrace_reviewers`, `itemtrace_settings`, `itemtrace_reports`, `itemtrace_exception_cases`, their ItemTrace policies, and `itemtrace_submit_report`.
2. In **Authentication → Users**, add reviewer accounts using Supabase's supported invitation or account flow. Add their user UUIDs to `itemtrace_reviewers` through SQL Editor. Do not add test or real contact details to the public repository. The table starts empty, so nobody gets reviewer access by default.
3. In **Edge Functions → Deploy a new function → Via Editor**, name the function **`itemtrace-agent`** and paste the whole `supabase/functions/itemtrace-agent/index.ts`. Turn **JWT verification off** as required by `hosting-rules.md`; the function itself checks the signed-in student's token for real saves. `GET` is a health check and `dry_run: true` writes nothing. Check that `GET` reports `ready: true` after deployment. Do not add any secret values to the website.
4. Keep `itemtrace_settings.matching_enabled` at `false`. No matching or notification function exists in G1. The G1 website remains a local synthetic preview; do not publish it as a live student intake page yet. Later, when sign-in is connected, the website will call this function with the publishable key on the `apikey` header and the signed-in token in the request body, never an `Authorization` header to the function.

## What the tables mean

- `itemtrace_reports`: one submitted report and its G1 validation result per row. A student can read only their own row; signed-in reviewers can read reports. Only the Edge Function's restricted writer inserts. The `owner_id` and `client_request_id` pair prevents duplicate submissions.
- `itemtrace_exception_cases`: one pending T1 follow-up per invalid report. Only signed-in reviewers can read these rows. There is no delete permission.
- `itemtrace_settings`: ItemTrace's switches. Matching starts off. A later group will add the reviewer controls and reasons for changes.
- `itemtrace_reviewers`: approved reviewer user IDs. Only the project owner should add the initial reviewers.

The `itemtrace_submit_report` database function inserts a report and its exception case in one transaction. It is callable only by the Edge Function's privileged database role. These sources have not been tested against the live Supabase project; the local preview and rule tests are separate evidence.
