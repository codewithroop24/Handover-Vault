# Member 2 — Frontend / CSS (copy and send)

You own the visual design of Handover Vault.

## Setup from zero
1. Install VS Code: https://code.visualstudio.com/
2. Install Git: https://git-scm.com/downloads/win
3. Install Python 3: https://www.python.org/downloads/
4. Create your own GitHub account and accept the repository invitation.
5. In CMD, run `git clone --branch frontend-ui YOUR_REPOSITORY_URL`, then `cd handover-vault`.
6. Run `python -m http.server 5500 --directory frontend` and open `http://localhost:5500`.

## Your responsibility
Own `frontend/styles.css`. You may suggest changes to `frontend/index.html` after coordinating with Adarsh. Do not edit `frontend/app.js`, backend or AWS infrastructure.

## Required screens
- Society dashboard with recent handovers and pending tasks.
- Searchable society memory results with visible source chips/citations.
- Role checklist view (President, Treasurer, Event Lead, Sponsorship Lead).
- Vendor/sponsor register with follow-up date and owner role.
- Handover create/detail/status views.
- Responsive mobile layout, loading/empty/error states and accessible form controls.

## Visual direction
Clean trustworthy society-management product; accessible contrast; clear hierarchy; restrained palette; responsive layout; consistent spacing; visible role/status labels. Avoid flashy effects that reduce readability.

## Deliverables
Final CSS, any agreed HTML changes, desktop/mobile screenshots, list of changed selectors/components, and a note confirming existing JS interactions still work.

## Submit
`git add frontend/styles.css` -> commit -> `git push`; open Pull Request to `main`. Do not force-push or edit other owners' files.
