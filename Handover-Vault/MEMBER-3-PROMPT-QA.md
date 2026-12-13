# Member 3 — Prompt engineering, QA and documentation (copy and send)

You own prompt quality, synthetic test data, QA and demo documentation for Handover Vault.

## Setup from zero
1. Install VS Code: https://code.visualstudio.com/
2. Install Git: https://git-scm.com/downloads/win
3. Install Python 3: https://www.python.org/downloads/
4. Create your own GitHub account and accept the repository invitation.
5. In CMD, run `git clone --branch prompts-qa-docs YOUR_REPOSITORY_URL`, then `cd handover-vault`.
6. Run `python -m http.server 5500 --directory frontend` and open `http://localhost:5500` for testing.

## Own these files
- `prompts/`
- `docs/qa-test-cases.md`
- `docs/demo-script.md`
- `docs/ai-disclosure.md`
- Synthetic source fixtures under `docs/` (coordinate names with Adarsh)

## Prompt deliverables
1. Society memory Q&A prompt: answer only from supplied snippets; cite source ID/title/section; state no evidence where needed.
2. Role checklist prompt: produce tasks from previous event notes; never invent owner/due date.
3. Vendor/sponsor extraction prompt: capture organisation/business contacts, services, last engagement and follow-up; no passwords or tokens.

## QA scenarios
- Handover draft -> sent -> received -> accepted.
- Role-specific checklist generated from last year's event; complete items and reload.
- Search society memory and see exact sources cited.
- Ask unsupported question and check the app admits no evidence.
- Vendor/sponsor record remains society-owned when outgoing lead changes.
- Test role permissions (admin/outgoing/incoming/member).
- Test missing fields, invalid transitions, duplicates, mobile display and API errors.

## Deliverables
Three prompt templates, synthetic fixture dataset, QA report with actual pass/fail results, bug list, 4–5 minute demo script and AI disclosure. Never claim a test passed without running it.

## Submit
Commit and push your `prompts/` and `docs/` work on `prompts-qa-docs`; open a Pull Request to `main`. Coordinate README changes with Adarsh.
