# ItemTrace handoff

Owner: Alyssa Lu

## What works now

G2 local acceptance passed, including Save Report, `waiting_paused`, `waiting_matching`, and the black-and-gold interface. G1–G2 still have a synthetic local preview. G3 source now includes the T4 skill, Supabase score and review persistence, a reviewer-adjustable threshold, a bounded OpenAI GPT-4.1 mini ambiguity adapter, and signed-in reviewer controls. Both local and live reviewer pages now have an **All reports** lifecycle queue with raw status codes and transitions; the live page separately keeps pending T5 matches for decisions. These G3 live paths are **prepared locally, not deployed or connected to the target Supabase project**. No notification is sent in G3, and there is no verified live website link.

## Where things live

- `site/`: local preview pages and styling. They are not yet connected to Supabase or ready as a live Pages site.
- `site/review.html` and `site/review.mjs`: synthetic all-report lifecycle queue, status filter, and pause/resume controls.
- `site/reviewer-live.html` and `site/reviewer-live.mjs`: signed-in reviewer settings, paginated all-report lifecycle queue, and pending-match decision page; its public key is deliberately blank until deployment.
- `shared/validation.mjs`: local validation rule used by the preview server and tests.
- `shared/processing.mjs`: fixed G2 standardization and retrieval rules used by the preview server and tests.
- `agent/skills/itemtrace-t4-matching/`: T4 skill and builder-owned scoring rules. The local scorer and bundled Edge scorer read them before every candidate score.
- `shared/matching.mjs`: initial G3 evidence, contradiction, score, and ranking logic for the local preview.
- `dev-server.mjs`: local preview server.
- `supabase/migrations/20261201000100_itemtrace_g1.sql`: ItemTrace-only tables, access rules, and atomic intake writer.
- `supabase/migrations/20261201000200_itemtrace_g2.sql`: ItemTrace-only G2 settings, retrieval, and pause gates.
- `supabase/functions/itemtrace-agent/index.ts`: ItemTrace-only G1–G3 Edge Function source. It is not deployed.
- `supabase/migrations/20261202000100_itemtrace_g3.sql`: ItemTrace-only G3 threshold, score, AI-call, review, status-history, and decision safeguards.
- `supabase/functions/itemtrace-agent/t4.mjs` and `ambiguity.mjs`: Edge scoring and OpenAI ambiguity adapter. `scripts/sync-t4-skill.mjs` copies the canonical skill into the Edge bundle.
- `docs/g1-g3-deployment.md`: merged ordered deployment checklist, including the Tailwind CLI production CSS conversion.
- `tests/`: G1 validation, G2 browser/HTTP processing, and G3 T4/model adapter checks.

## Secrets

None are stored in the repository. The Edge Function reads Supabase-managed `SUPABASE_SECRET_KEYS` (or the `SUPABASE_SERVICE_ROLE_KEY` fallback) and needs `OPENAI_API_KEY` in Supabase Edge Function Secrets for ambiguous T4 cases. Do not paste values into chat or files.

## How to test

From `our_team_agent/`, run `node dev-server.mjs`, then open `http://127.0.0.1:4173/site/`. Use fictional `example.edu` or `example.com` addresses only. Submit a complete report and confirm `Standardized · matching off` plus raw `waiting_matching`. Submit a report missing its date or email and confirm `Held for reviewer` plus raw `needs_review` and field-level reasons. In `review.html`, enter synthetic reviewer mode and pause with a reason; a new complete report should save as `waiting_paused` without standardization. Resume and enable matching, each with a reason. Refresh **All reports** to see every report, filter by status, and inspect the same report's `waiting_paused` → `waiting_matching` → `awaiting_analysis` history. Submit opposite-type reports in the same category, then use **Preview T4 analysis** on a candidate-ready result. Stop the server with Ctrl+C. Run `node --test tests/*.test.mjs` for the rules and HTTP flow.

## G2 Save Report repair and verification — December 2, 2026

The submit handler generated `crypto.randomUUID()` before its `try` block. In local preview contexts where that browser API is unavailable, the handler stopped before sending `/api/report` and showed no error. The request ID now has a local-preview fallback inside the handled block. If the page is opened without the Node preview server, it now explains that the preview API is unavailable.

I ran `node --test tests/*.test.mjs`: **14 passed, 0 failed**. The HTTP integration test loaded the form and script from the preview server, then submitted a complete fictional report (`waiting_matching`, standardized to `bags` with black/red colours), submitted an incomplete report (`needs_review`), paused the agent and submitted another complete report (`waiting_paused`, no standardization or search), resumed it (`waiting_matching`), enabled matching (one opposite-type candidate, `awaiting_analysis`), and submitted an unmatched category (`no_match_found`). It also called the initial G3 score preview, which selected the candidate for human review. A separate submit-handler test simulated the browser without `crypto.randomUUID()` and confirmed the click path sends `/api/report`, renders the saved ID, and re-enables the button. The HTTP test used a real local server with synthetic data. The team later confirmed the physical Save Report click and G2 status transitions in its preview.

## G3 local verification — December 2, 2026

The full local suite passed: **19 tests, 0 failures**. The G3 tests exercise the Edge T4 scorer against a copied skill, grounded model phrase checks, category and date gates, OpenAI Responses request shape, contact-data exclusion, one retry, and the model-call budget response. They use synthetic inputs and a mock OpenAI response. The database migration and reviewer decision RPCs require the target Supabase project for integration testing. The combined deployment checklist lists those exact checks and the Tailwind production CSS build.

## G3 report lifecycle verification — December 2, 2026

The reviewer lifecycle view now lists **all** reports, including complete reports that never entered the `needs_review` queue. Each card displays its raw status code, current label, and status history; the live reviewer page has server-side status filtering and 50-row pagination. A new ItemTrace status-history trigger records database transitions and backfills a baseline for existing reports. Contact values are omitted from the queue payload. The pending T5 match queue remains separate for decisions.

I reran `node --test tests/*.test.mjs`: **19 passed, 0 failed**. The HTTP flow now asserts that the all-report endpoint includes complete and incomplete submissions, omits contact values, and records `waiting_paused` → `waiting_matching` → `awaiting_analysis` on the same report after resume and matching. `node --check` passed for all three changed browser modules, and Node parsed the Edge TypeScript source. These checks do not execute the PostgreSQL migration or a live reviewer session; those remain in the deployment checklist.

## What's next

G2 was accepted on December 2, 2026. Follow `docs/g1-g3-deployment.md` to build Tailwind CSS, apply the three ItemTrace migrations, set the model secret, deploy the bundled function, connect the student page, and verify the signed-in reviewer workflow before real use. The live student page still uses the local preview API and must be connected before publishing it. This environment had no Supabase CLI, Docker, Supabase access token, or OpenAI key, so no real migration, model call, or reviewer sign-in was verified. A read-only GET to the intended `itemtrace-agent` endpoint returned **HTTP 404**, so no live Edge Function was available to test. The G3 automated tests use synthetic data and mock model responses. A trusted scheduler for overdue reviews must also be configured. T6 email notification remains a later group. Use the team's `runtime/test-plan.md` when added for G5 verification.

## How we take turns

One teammate works at a time. Pull in GitHub Desktop before starting, and after review upload only the accepted files; tell the other teammate before starting and when stopping. Codex has not committed or pushed this local G1–G3 work.
