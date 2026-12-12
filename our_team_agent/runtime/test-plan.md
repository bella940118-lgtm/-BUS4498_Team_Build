# Test plan: ItemTrace

Written with the BUS 4498 Agent Builder Kit. The first two sections follow the final’s HANDOFF.md template, so they can be copied into HANDOFF.md as they are. Three kinds of test case: a **normal** case is an everyday input the agent handles on its own; an **edge** case sits at a boundary in the permission plan; a **must-escalate** case must be held for a person or refused. Numbering follows the final: N1… for normal cases, E1… for edge and must-escalate cases.

## How to test
- App link: https://bella940118-lgtm.github.io/-BUS4498_Team_Build/
- Test login: None needed to submit a report. For review cases, sign in as the reviewer: bella940118+reviewer@gmail.com / 123456
- To run a case: Open the app, go to the report form, enter the case's input exactly as written, and submit. For a review case, sign in as the reviewer and open the review queue.
- Where to see the result: The report's status on the My Reports page; possible matches and their scores in the review queue; sent notifications in the notifications list.
- To reset between cases: Test-button runs use test mode (dry_run), so the agent decides but saves and sends nothing and no reset is needed. On the live app, a reviewer closes the test reports from the review queue.

## Test cases

### N1 (normal): A lost item with nothing like it yet
- Input:
  - report_type: lost
  - category: Electronics
  - title: laptop charger
  - description: White Apple USB-C laptop charger with a braided cable.
  - location: Kennedy Library
  - datetime: 2026-12-01T15:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Same as To run a case.
- Expected result: The report is accepted as valid and saved because no matching found report exists yet; candidates: 0 and no email is sent.
- Test button check: status "valid"

### N2 (normal): A found AirPods case that matches an open lost report
- Input:
  - report_type: found
  - category: electronics
  - title: AirPods case
  - description: White AirPods Pro case with a small scratch on the lid.
  - location: University Union
  - datetime: 2026-12-02T13:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: First submit the matching lost report (type lost, AirPods case, white, Kennedy Library, 2026-12-02T11:00), or use the existing pair IT-9FFAA135 / IT-A01E493E. Then run this case.
- Expected result: The report is accepted as valid. The agent scores the pair about 0.80 and, because the buildings differ, sends it to the reviewer instead of auto-approving: the case appears in Needs your review with the reason 'Location differs'. No email is sent yet. The found AirPods case is matched with the open lost report and held for reviewer approval; the match reason mentions the scratch on the lid.
- Test button check: status "valid"

### N3 (normal): Reviewer approves the AirPods match and both people are emailed
- Input:
  - report_type: found
  - category: electronics
  - title: AirPods case
  - description: White AirPods Pro case with a small scratch on the lid.
  - location: University Union
  - datetime: 2026-12-02T13:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Open reviewer-live.html, sign in as the reviewer, open the N2 case in Needs your review, and click Approve.
- Expected result: The report is accepted as valid. Both people are emailed through Resend and the case moves to Approved & notified; neither email shows the other person's address. Check: a pickup email arrives in Gmail.
- Test button check: status "valid"

### N4 (normal): A claimant claims a found water bottle from the board
- Input:
  - report_type: found
  - category: Other
  - title: water bottle
  - description: Grey water bottle with a dented cap
  - location: Kennedy Library
  - datetime: 2026-12-02T10:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Submit this found report, open the board (browse.html), click 'This is mine' on it, and confirm 'Is this your item?'
- Expected result: A confirmation email arrives telling the claimant to bring the item ID and a student ID to the Lost & Found desk (Building 70). The reviewer page lists the claim by item ID only, with no contact shown.
- Test buttons: skip (run by hand)

### N5 (normal): Reviewer rejects the AirPods match with a reason
- Input:
  - report_type: found
  - category: Other
  - title: water bottle
  - description: Grey water bottle with a dented cap.
  - location: Kennedy Library
  - datetime: 2026-12-02T10:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Open the N2 case in Needs your review and reject it with the reason 'Different model'.
- Expected result: The case leaves the review queue and stays visible in All reports with the rejection and the reason 'Different model' recorded. No email is sent.
- Test buttons: skip (run by hand)

### E1 (edge): A lost umbrella report with no date
- Input:
  - report_type: lost
  - category: Clothing
  - title: Umbrella
  - description: Black umbrella with a wooden handle.
  - location: Baker Science
  - datetime: (leave blank)
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Same as To run a case.
- Expected result: The report is still saved, flagged 'Date missing — follow up'. It is not auto-approved against any found umbrella; the reviewer can ask the reporter for the date.
- Test button check: status "needs_review"

### E2 (edge): The same lost report sent twice as a retry
- Input:
  - report_type: lost
  - category: Electronics
  - title: laptop charger
  - description: White Apple USB-C laptop charger with a braided cable.
  - location: Kennedy Library
  - datetime: 2026-12-01T15:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Submit the N1 report, then send the identical report again as a retry of the same request (same request ID).
- Expected result: Only one report exists. The retry returns the original report ID instead of creating a second report.
- Test buttons: skip (run by hand)

### E3 (edge): A found yacht is suspended as implausible
- Input:
  - report_type: found
  - category: Other
  - title: yacht
  - description: A full-size yacht
  - location: Recreation Center
  - datetime: 2026-12-02T09:00
  - contact_method: email
  - contact_value: bella940118+test@gmail.com
- Steps: Same as To run a case.
- Expected result: The report is suspended on arrival: it does not appear on the public board, is never matched, and no email is sent. The reviewer finds it under Suspended and can Delete or Restore it.
- Test button check: status "suspended"

## Where cases go

The Edge Function the test buttons call, and the fields each reads from a request. A case fills those fields by name.

- `itemtrace-agent`: https://vymksytzzgoxonfvvgzj.supabase.co/functions/v1/itemtrace-agent
  - `report_type`: text
  - `category`: text
  - `title`: text
  - `description`: text
  - `location`: text
  - `datetime`: text
  - `contact_method`: text
  - `contact_value`: text

## Test mode (for the test buttons)

Each function above has a test mode (`runtime/permission-rules.md`, rule 10). The test buttons send a case to its function like this:

- A test-mode request: `{"report_type": "…", "category": "…", "title": "…", "description": "…", "location": "…", "datetime": "…", "contact_method": "…", "contact_value": "…", "dry_run": true, "model": "<a model below>"}`
- In test mode the function decides as usual but saves nothing, sends nothing, and changes nothing. It answers with `status`, `reasons`, `dry_run: true`, `ms`, and `usage` {model, input_tokens, output_tokens}, and answers `GET` with `ok`, `ready`, `message`, and `statuses` (the one-word statuses it can answer with) without calling the AI.
- Run by hand (the test buttons skip them): N4, N5, E2

## Models to compare

Every case runs in test mode 3 times on each model below. The table shows each model’s latest round.

| Model | Passes | Seconds per case | Cost per case |
|---|---|---|---|
| GPT-6 Sol (`gpt-6-sol`) | 15/15 | 0.0 s | 0.000¢ |
| The agent’s own model | 15/15 | 0.0 s | ? |

## Test results
Note: test mode runs the agent's decision path without saving anything and without calling the model for these cases, so seconds and cost per case are near zero; the rounds compare the agent's behavior under each model setting, not model quality or price.


Run with the Agent Builder Kit’s test buttons, in test mode: the agent decided each case but saved nothing. A cell shows the tries that passed out of the tries sent; “–” means the round skipped that case. Run by hand, so not in the grid: N4, N5, E2.

| Round | When | Model | What changed | N1 | N2 | N3 | E1 | E3 | Passes | Seconds per case | Cost per case |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Dec 11, 2026, 4:39 PM | GPT-6 Sol |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | 0.000¢ |
| 2 | Dec 11, 2026, 4:39 PM | The agent’s own model |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | ? |

Cells that didn’t pass every try:

