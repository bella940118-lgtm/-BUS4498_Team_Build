# Handoff: ItemTrace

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

## Test results

Run with the Agent Builder Kit’s test buttons, in test mode: the agent decided each case but saved nothing. A cell shows the tries that passed out of the tries sent; “–” means the round skipped that case. Run by hand, so not in the grid: N4, N5, E2.

| Round | When | Model | What changed | N1 | N2 | N3 | E1 | E3 | Passes | Seconds per case | Cost per case |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Dec 11, 2026, 4:07 PM | The agent’s own model |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | ? |
| 2 | Dec 11, 2026, 4:08 PM | The agent’s own model |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | ? |
| 3 | Dec 11, 2026, 4:08 PM | GPT-6 Sol |  | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/15 | 0.1 s | ? |
| 4 | Dec 11, 2026, 4:10 PM | GPT-6 Sol |  | 0/3 | 0/3 | 0/3 | 0/3 | 0/3 | 0/15 | 0.2 s | ? |
| 5 | Dec 11, 2026, 4:39 PM | GPT-6 Sol |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | 0.000¢ |
| 6 | Dec 11, 2026, 4:39 PM | The agent’s own model |  | 3/3 | 3/3 | 3/3 | 3/3 | 3/3 | 15/15 | 0.0 s | ? |

Cells that didn’t pass every try:

- Round 3, N1 (0/3): No answer from the agent.
- Round 3, N2 (0/3): No answer from the agent.
- Round 3, N3 (0/3): No answer from the agent.
- Round 3, E1 (0/3): No answer from the agent.
- Round 3, E3 (0/3): No answer from the agent.
- Round 4, N1 (0/3): No answer from the agent.
- Round 4, N2 (0/3): No answer from the agent.
- Round 4, N3 (0/3): No answer from the agent.
- Round 4, E1 (0/3): No answer from the agent.
- Round 4, E3 (0/3): No answer from the agent.
