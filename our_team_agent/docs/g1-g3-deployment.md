# ItemTrace G1–G3 combined deployment checklist

Prepared for the team's GitHub Pages repository and Supabase project `vymksytzzgoxonfvvgzj`. **Source is prepared locally; the migration, Edge Function, model connection, and live signed-in pages have not been deployed or verified.** Keep Event Radar objects untouched. Use fictional reports for the first checks. G3 ends at a recorded human decision; T6 email delivery is a later group.

## 1. Confirm the target and access

- [ ] The team confirms the target is `https://vymksytzzgoxonfvvgzj.supabase.co` and the intended GitHub Pages repository. Pull the latest teammate changes before applying this bundle.
- [ ] A Supabase Owner or Administrator is available to set the `OPENAI_API_KEY` Edge Function secret. The value is entered in Supabase Secrets, never in Git, the website, a chat, or this checklist. The selected ambiguity model is `gpt-4.1-mini`.
- [ ] Create reviewer accounts in Supabase Authentication and add only their user UUIDs to `public.itemtrace_reviewers`. Disable open sign-up or keep access restricted through the reviewers table.

## 2. Apply ItemTrace database changes in order

- [ ] In the target project's SQL Editor, apply `supabase/migrations/20261201000100_itemtrace_g1.sql`, then `20261201000200_itemtrace_g2.sql`, then `20261202000100_itemtrace_g3.sql`. Apply only migrations not already recorded as applied. The G3 migration changes ItemTrace settings, score, review, and AI call tables; it does not touch Event Radar.
- [ ] Confirm `itemtrace_settings` has `paused=false`, `matching_enabled=false`, `candidate_limit=10`, and `review_threshold=0.300`. Confirm RLS is enabled on every new table, including `itemtrace_report_status_history`, and only service-role RPC execution is granted for writes. Existing reports should have one baseline history entry.
- [ ] Confirm a signed-in reviewer can change the threshold from 0.30 to 1.00 only with a reason, and an unauthenticated user cannot read the review cases or score details.

## 3. Deploy the Edge Function with its T4 skill

- [ ] From `our_team_agent/`, run `node scripts/sync-t4-skill.mjs`. Keep the copied `supabase/functions/itemtrace-agent/t4-skill/` files byte-for-byte equal to `agent/skills/itemtrace-t4-matching/`.
- [ ] Use a recent Supabase CLI with Docker bundling. `supabase/config.toml` lists the T4 skill and scoring rules as static files, which the function reads before every candidate score. Do not paste only `index.ts` into the Dashboard editor: that omits the bundled skill files.
- [ ] Set `OPENAI_API_KEY` in the target project's Edge Function Secrets. Then deploy the existing function name `itemtrace-agent` with JWT gateway verification off, as required by the hosting plan; the function checks the signed-in session token in its request body. Example: `supabase functions deploy itemtrace-agent --project-ref vymksytzzgoxonfvvgzj --no-verify-jwt`.
- [ ] Call `GET https://vymksytzzgoxonfvvgzj.supabase.co/functions/v1/itemtrace-agent`. Expect `ok:true`, `ready:true`, `model_ready:true`, and G3 statuses. If `ready:false`, stop before publishing the live pages.

## 4. Replace Tailwind Play CDN with built CSS

- [ ] From `our_team_agent/`, install matching Tailwind v4 build packages with `npm install --save-dev tailwindcss@4 @tailwindcss/cli@4`, and commit the resulting `package.json` and lockfile with the reviewed site files.
- [ ] Build the production stylesheet from the prepared `site/tailwind-input.css`: `npx @tailwindcss/cli -i ./site/tailwind-input.css -o ./site/tailwind-built.css --minify`. Tailwind scans the `site/` files for the classes used by the three pages.
- [ ] In `site/index.html`, `site/review.html`, and `site/reviewer-live.html`, remove the `@tailwindcss/browser@4` Play CDN script. Add `<link rel="stylesheet" href="tailwind-built.css">` **before** the existing `style.css` link. Publish the generated `site/tailwind-built.css` with those pages. Repeat the build whenever classes change.
- [ ] Check that the published pages contain no Play CDN script, the built stylesheet returns 200, and desktop and phone layouts retain the black and gold header, Lost/Found cards, form errors, badges, all-report lifecycle queue, reviewer decision queue, and pause control. Tailwind's official Play CDN is for development previews; the CLI outputs static CSS for deployment.

## 5. Connect and verify the pages

- [ ] Put only the Supabase project URL and its `sb_publishable_...` key in `site/itemtrace-config.mjs`. Never put `OPENAI_API_KEY` or a secret/service-role key in a web file.
- [ ] Connect the student-facing submission page to Supabase sign-in and the `itemtrace-agent` endpoint before publishing it as live intake. The current `site/index.html` + `app.mjs` still use the local `/api/report` preview server; publishing them unchanged to GitHub Pages would make Save report fail. Keep the preview labelled synthetic until this connection is implemented and verified.
- [ ] Verify a fictional signed-in student can submit once, retry without a duplicate, and see only their own report and status. Check missing fields, pause (`waiting_paused`), resume (`waiting_matching`), standardized data, candidate search, and no-candidate completion.
- [ ] In the local preview, open `site/review.html` and confirm **All reports** shows complete and incomplete submissions together, each with its raw status code. Filter by status; pause and resume with reasons, then refresh to see `waiting_paused` → `waiting_matching` → `awaiting_analysis` in the same report's history. The student result also displays the raw code beside its plain-language label.
- [ ] In `site/reviewer-live.html`, sign in as a registered reviewer and confirm **All reports** is reviewer-only, paginated, filters every G1–G3 status, and shows database-recorded transitions. Check that contact values are absent from this queue. The separate **Potential match queue** contains pending T5 decisions only.
- [ ] Verify a fictional opposite-type pair produces stored score rows with evidence, contradictions, unknowns, rule version, and checked settings. A single strongest candidate at or above the current threshold appears in the signed-in reviewer queue. A category-only pair or impossible date must not enter review.
- [ ] Verify the ambiguity model is called only for unclear descriptions, receives no contact fields, respects the 20-call daily cap, and a failed call creates a T4 exception rather than guessing. Confirm the stored model evidence quotes phrases present in both reports.
- [ ] Verify reviewer sign-in, queue evidence, reason-required threshold change, and Approve / Reject / Request more information decisions. After each decision, confirm the same report's new raw status and transition appear in **All reports**. Approval records the chosen recipient report ID and stops at `awaiting_notification`; it does **not** send email in G3. Reject closes the run as `no_match_found`; clarification goes to T7. A second decision must be refused. Confirm pause blocks model calls and decisions.
- [ ] Configure a scheduled invocation of `itemtrace_mark_overdue_reviews()` at least every 15 minutes if the project permits `pg_cron`; otherwise arrange an equivalent trusted scheduled job. Confirm an overdue pending case is routed to a T5 exception after one business day. The queue read also reconciles overdue cases, but a schedule is needed when no reviewer opens the page.

## 6. Final review and publication

- [ ] Run `node --test tests/*.test.mjs` locally, then repeat the browser and Supabase checks above against the intended project. Record actual IDs and outcomes without copying private report data into Git.
- [ ] Review the exact GitHub file list, especially the built CSS, migration, function bundle, T4 skill, and pages. The team uploads through GitHub Desktop after accepting the diff; do not push an unverified live intake page.

References: [Tailwind CLI](https://tailwindcss.com/docs/installation/tailwind-cli), [Tailwind Play CDN](https://tailwindcss.com/docs/installation/play-cdn), [Supabase Edge secrets](https://supabase.com/docs/guides/functions/secrets), [Supabase static files](https://supabase.com/changelog/32815-add-static-files-to-edge-functions), [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).
