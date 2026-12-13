# QA acceptance tests

## Handover lifecycle
- Create valid handover -> DRAFT.
- Missing required title/role/successor -> validation error.
- DRAFT -> SENT -> RECEIVED -> ACCEPTED succeeds for permitted roles.
- Invalid transition and unauthorised role are rejected.
- Acknowledgement records actor and timestamp.

## Society memory and citations
- Search by event name, vendor name and keyword returns relevant source records.
- Ask a question with evidence -> answer plus source title, event year and section.
- Ask a question absent from records -> explicit “No evidence found”; no invented answer.
- Answer text never includes source secret values; fixtures contain no real credentials.
- A source citation opens the correct record/section.

## Role checklist
- Role selection returns the correct previous-event template.
- Completed items persist after reload.
- Incoming lead cannot edit admin-only template.
- Missing due dates are not invented.

## Vendor/sponsor register
- Vendor record remains linked to society after outgoing member changes.
- Search by organisation/category works.
- Unauthorised member cannot change restricted records.
- No password/token field is accepted or displayed.

## UI and resilience
- Test desktop and mobile widths.
- Empty/loading/error states are understandable.
- Network/API failure does not silently lose data.
- Keyboard focus and form labels work.

For each test record: ID, steps, expected, actual, pass/fail, screenshot/evidence, tester and date. Never mark a test passed without running it.
