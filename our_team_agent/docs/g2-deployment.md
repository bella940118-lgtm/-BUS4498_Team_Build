# G2 deployment and review — prepared, not deployed

The Supabase project `vymksytzzgoxonfvvgzj` is shared with Event Radar. G2 changes only `itemtrace_` tables and functions, and the `itemtrace-agent` Edge Function. Do not run the migration against another project. Do not use real student data until the instructor approves it and the live student page has been connected and verified.

## Deploy in order

1. Run the G1 migration `supabase/migrations/20261201000100_itemtrace_g1.sql` in Supabase **SQL Editor** if it has not been applied. Then run `supabase/migrations/20261201000200_itemtrace_g2.sql`. The second migration adds standardization, retrieval and settings history only to ItemTrace tables.
2. Add the ItemTrace reviewers' Supabase Auth user IDs to `itemtrace_reviewers` using the SQL Editor. Do not put a password or secret in Git. The reviewers table starts empty. Create reviewer accounts in **Authentication → Users** and disable open sign-up or enforce membership; the Edge Function checks membership for each settings request.
3. Replace the **`itemtrace-agent`** Edge Function code with the complete `supabase/functions/itemtrace-agent/index.ts` in **Edge Functions → Code → Deploy**. Keep JWT verification off: the function checks the user token itself before saved reports or settings changes. `GET` should return `ready: true` only after both migrations exist. No new provider secret is needed for G2; the function reads Supabase-managed credentials.
4. For the signed-in reviewer page, put the project's public `sb_publishable_...` key in `site/itemtrace-config.mjs`, then serve `site/reviewer-live.html` from the intended website origin. That page uses the plan's pinned Supabase JS version. Its function requests use only the publishable `apikey` header and put the sign-in token in the request body. The Edge Function checks the token and ItemTrace reviewer membership on every call. Do not enter a secret key in this file.
5. Keep `matching_enabled` false until a reviewer deliberately turns it on with a reason. The `paused` switch is available in `reviewer-live.html`. A paused report is saved as `waiting_paused`; no standardization or candidate search runs. Resuming processes up to 20 waiting reports; if more remain, the signed-in reviewer uses **Continue waiting reports** until the count reaches zero. The local `review.html` demonstrates this with a clearly labeled synthetic reviewer mode; it is **not** a live authorization test.

## What the G2 database changes mean

- `itemtrace_reports` still has one row per report. G2 adds the standard category, standardized details, retrieval result, and waiting/no-match states. The original values remain. Students cannot read the private candidate retrieval JSON through the public column grants.
- `itemtrace_settings` keeps `paused`, `matching_enabled`, and `candidate_limit`. The candidate limit starts at 10 and can only be set from 1 to 10. A reason and signed-in ItemTrace reviewer are required for changes.
- `itemtrace_setting_history` keeps one row per settings change: old value, new value, reason, reviewer, and time. Only reviewers can read it.
- `itemtrace_change_setting` verifies reviewer membership and writes the setting plus history atomically.
- `itemtrace_apply_processing` checks the paused setting again before storing T2/T3 results. If paused, it stores only `waiting_paused`.

The function standardizes known category names and colours while preserving original text and marking unknown mappings. Candidate retrieval uses the opposite report type and same standard category, returns no contact information, and reads at most the configured number of reports, oldest first. A verified empty query produces `no_match_found`; a query failure creates a T3 exception instead. A `no_match_found` report remains searchable by a future opposite-type report even though its current workflow run is complete.

## Local acceptance checks

Run `node dev-server.mjs` from `our_team_agent/`, open `http://127.0.0.1:4173/site/`, and use fictional `example.edu` or `example.com` addresses only. Open `review.html`, enter synthetic reviewer mode, pause with a reason, then submit a complete report. It should be saved as `waiting_paused` without standardization or search. Resume with a reason: it should advance to `waiting_matching` while matching is off. Turn on matching with a reason: no candidate gives `No Match Found`; an opposite-type report in the same category gives `Candidates ready for G3`. Run `node --test tests/*.test.mjs` for rule checks.

The live Supabase migration, sign-in, reviewer setting change, Edge Function and Pages site have **not** been executed in this build environment. A synthetically working local preview does not establish live access or RLS behavior. The local preview server is memory-only and its synthetic reviewer mode is not authentication.
