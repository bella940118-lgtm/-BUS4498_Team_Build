# ItemTrace G1–G3 combined deployment checklist

Prepared for the team's GitHub Pages repository and Supabase project `vymksytzzgoxonfvvgzj`. **December 3 progress:** the ItemTrace tables and G3 RPCs exist, the T4 bundle and Edge Function are deployed, the public key and `OPENAI_API_KEY` secret are configured, one reviewer is registered, and production Tailwind CSS is built locally. The function's GET check returns HTTP 200 with `ready:true` and `model_ready:true`. Authenticated synthetic intake and score persistence were verified; browser reviewer sign-in and decisions remain pending. Keep Event Radar objects untouched. G3 ends at a recorded human decision; T6 email delivery is a later group.

## 1. Confirm the target and access

- [ ] The team confirms the target is `https://vymksytzzgoxonfvvgzj.supabase.co` and the intended GitHub Pages repository. Pull the latest teammate changes before applying this bundle.
- [x] `OPENAI_API_KEY` now appears in project `vymksytzzgoxonfvvgzj` Edge Function Secrets; the readiness check confirms the model is configured. Its value is never stored in Git, the website, a chat, or this checklist. The selected ambiguity model is `gpt-4.1-mini`; a real model call is still unverified.
- [x] Verified the replacement account's email and confirmed Auth email verification. Resolved its UUID from `auth.users`, added it to `public.itemtrace_reviewers`, removed the earlier reviewer row in the same transaction, and confirmed the table contains only the replacement account. Reviewer sign-in and decision behavior remain to be tested. Keep access restricted through the reviewers table.

## 2. Apply ItemTrace database changes in order

- [x] The team reports applying `supabase/migrations/20261201000100_itemtrace_g1.sql`, then `20261201000200_itemtrace_g2.sql`, then `20261202000100_itemtrace_g3.sql`. Read-only remote queries confirm ItemTrace report, settings, score, review, and status-history tables plus the G3 analysis and reviewer-decision RPCs. The CLI migration history does **not** record these three local migration versions, consistent with SQL Editor application; do not push or reapply them without a schema comparison. The G3 migration does not touch Event Radar.
- [ ] Confirm `itemtrace_settings` has `paused=false`, `matching_enabled=true`, `candidate_limit=10`, and `review_threshold=0.300` for the active demo. Matching was enabled with a recorded reviewer UUID and reason before seeding on December 3. Confirm RLS is enabled on every new table, including `itemtrace_report_status_history`, and only service-role RPC execution is granted for writes.
- [ ] Confirm a signed-in reviewer can change the threshold from 0.30 to 1.00 only with a reason, and an unauthenticated user cannot read the review cases or score details.

## 3. Deploy the Edge Function with its T4 skill

- [x] Ran `node scripts/sync-t4-skill.mjs`. SHA-256 hashes match between the canonical T4 skill and its Edge bundle copy for `SKILL.md` and `scoring-rules.json`.
- [x] Installed local Supabase CLI 3.5.0. The production API bundle did not expose `static_files` to `Deno.readTextFile`: the first live candidate cases became T4 exceptions. `scripts/sync-t4-skill.mjs` now also generates an imported `t4-skill/bundled.mjs` from the canonical skill and rules; the scorer reads that text and parses the rules before every score. Re-run sync before deployment. Do not paste only `index.ts` into the Dashboard editor.
- [x] Deployed `itemtrace-agent` to production project `vymksytzzgoxonfvvgzj` with `npx supabase functions deploy itemtrace-agent --project-ref vymksytzzgoxonfvvgzj --no-verify-jwt --yes`. CLI confirmed five assets uploaded, including both T4 skill files. `--project-ref` is deprecated in CLI 3.5.0; use `--remote=vymksytzzgoxonfvvgzj` in a future redeploy. The function checks the signed-in session token in its request body. No secret value belongs in Git or the browser.
- [x] `GET https://vymksytzzgoxonfvvgzj.supabase.co/functions/v1/itemtrace-agent` returns HTTP 200 with G3 statuses, `ready:true`, and `model_ready:true`.
- [x] Redeployed with `npx supabase functions deploy itemtrace-agent --remote=vymksytzzgoxonfvvgzj --no-verify-jwt --use-api --yes` after the bundle fix. Formal intake then persisted five scores and five review cases without T4 file errors.

## 4. Replace Tailwind Play CDN with built CSS

- [x] Installed Tailwind v4 build packages with `npm install --save-dev tailwindcss@4 @tailwindcss/cli@4`. Commit `package.json` and `package-lock.json` with the reviewed site files.
- [x] Built `site/tailwind-built.css` from `site/tailwind-input.css` using `npx @tailwindcss/cli -i ./site/tailwind-input.css -o ./site/tailwind-built.css --minify`. Rebuild whenever classes change.
- [x] In `site/index.html`, `site/review.html`, and `site/reviewer-live.html`, replaced the Play CDN script with `<link rel="stylesheet" href="tailwind-built.css">` before `style.css`. Publish the generated stylesheet with the pages.
- [ ] Check that the published pages contain no Play CDN script, the built stylesheet returns 200, and desktop and phone layouts retain the black and gold header, Lost/Found cards, form errors, badges, all-report lifecycle queue, reviewer decision queue, and pause control. Tailwind's official Play CDN is for development previews; the CLI outputs static CSS for deployment.

## 5. Connect and verify the pages

- [x] Put only the Supabase project URL and its `sb_publishable_...` key in `site/itemtrace-config.mjs`. A read-only `GET /auth/v1/settings` with this key returned HTTP 200. Never put `OPENAI_API_KEY` or a secret/service-role key in a web file.
- [x] The student-facing `site/index.html` + `app.mjs` use Supabase email/password sign-in, account creation, authenticated `submit_report`, and owner-scoped reads. The deployed Edge endpoint answered two non-writing `dry_run` calls. A script then authenticated ten synthetic `example.edu` accounts and sent 13 reports through the same `submit_report` action; browser click and owner-scoped UI reads still need verification.
- [x] `demo-seed-data.md` submitted in order through formal intake with `paused=false`, `matching_enabled=true`. Four expected pair reports reached `awaiting_review`; #12 also reached review unexpectedly at 0.800. The #7/#8 wording needed no model call because the reports share `gray hoodie`. E2 idempotent replay returned the original #1 ID; E1 missing date created a `needs_review` T1 exception. See `demo-seed-results.json` and `HANDOFF.md` for per-row results.
- [ ] Verify a fictional signed-in student can submit once, retry without a duplicate, and see only their own report and status. Check missing fields, pause (`waiting_paused`), resume (`waiting_matching`), standardized data, candidate search, and no-candidate completion.
- [ ] In the local preview, open `site/review.html` and confirm **All reports** shows complete and incomplete submissions together, each with its raw status code. Filter by status; pause and resume with reasons, then refresh to see `waiting_paused` → `waiting_matching` → `awaiting_analysis` in the same report's history. The student result also displays the raw code beside its plain-language label.
- [ ] In `site/reviewer-live.html`, sign in as a registered reviewer and confirm **All reports** is reviewer-only, paginated, filters every G1–G3 status, and shows database-recorded transitions. Check that contact values are absent from this queue. The separate **Potential match queue** contains pending T5 decisions only.
- [ ] Verify a fictional opposite-type pair produces stored score rows with evidence, contradictions, unknowns, rule version, and checked settings. A single strongest candidate at or above the current threshold appears in the signed-in reviewer queue. A category-only pair or impossible date must not enter review.
- [ ] Verify the ambiguity model is called only for unclear descriptions, receives no contact fields, respects the 20-call daily cap, and a failed call creates a T4 exception rather than guessing. Confirm the stored model evidence quotes phrases present in both reports.
- [ ] Verify reviewer sign-in, queue evidence, reason-required threshold change, and Approve / Reject / Request more information decisions. After each decision, confirm the same report's new raw status and transition appear in **All reports**. Approval records the chosen recipient report ID and stops at `awaiting_notification`; it does **not** send email in G3. Reject closes the run as `no_match_found`; clarification goes to T7. A second decision must be refused. Confirm pause blocks model calls and decisions.
- [x] Configured active `pg_cron` job `itemtrace-overdue-reviews` (job ID 2) on `*/15 * * * *` to invoke `public.itemtrace_mark_overdue_reviews()`. Read-only query confirmed the job is active. An overdue pending case still needs an end-to-end T5 exception check after one business day; the queue read also reconciles overdue cases.

## 6. Final review and publication

- [x] Ran `node --test tests/*.test.mjs` locally on December 3: 19 passed, 0 failed. The signed-in form test uses a mocked Supabase session and Edge response; it is not a live credential test.
- [ ] Repeat the browser and Supabase checks above against the intended project after Edge deployment and key configuration. Record actual IDs and outcomes without copying private report data into Git.
- [ ] Review the exact GitHub file list, especially the built CSS, migration, function bundle, T4 skill, and pages. The team uploads through GitHub Desktop after accepting the diff; do not push an unverified live intake page.

References: [Tailwind CLI](https://tailwindcss.com/docs/installation/tailwind-cli), [Tailwind Play CDN](https://tailwindcss.com/docs/installation/play-cdn), [Supabase Edge secrets](https://supabase.com/docs/guides/functions/secrets), [Supabase static files](https://supabase.com/changelog/32815-add-static-files-to-edge-functions), [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).
