# Setup from zero — all three members

## Shared project rule
Use ONE GitHub repository. Each member works on their own computer and clone. Do not send edited ZIPs back and forth or edit one shared folder simultaneously.

## Everyone installs
1. VS Code: https://code.visualstudio.com/
2. Git for Windows: https://git-scm.com/downloads/win
3. Google Chrome or another modern browser.
4. A GitHub account: https://github.com/ (each member creates their own account).
5. Python 3.10+ for running the local static preview (Adarsh also uses Python for backend/tests).

Verify in CMD:
```cmd
git --version
python --version
```

## Adarsh (repository owner / technical lead)
1. Download/extract the project ZIP.
2. Open CMD and enter the extracted `Handover-Vault` folder.
3. Verify tools: `git --version`, `python --version`, `codex --version`, `aws --version`.
4. Create a public GitHub repo named `handover-vault` (do not initialise another README).
5. In the project folder run:
```cmd
git init
git add .
git commit -m "Initial Handover Vault MVP"
git branch -M main
git remote add origin YOUR_REPOSITORY_URL
git push -u origin main
```
6. Create and publish team branches:
```cmd
git switch -c frontend-ui
git push -u origin frontend-ui
git switch main
git switch -c prompts-qa-docs
git push -u origin prompts-qa-docs
git switch main
```
7. Invite Person 2 and Person 3 in GitHub repository Settings -> Collaborators.
8. Run local preview:
```cmd
python -m http.server 5500 --directory frontend
```
Open http://localhost:5500.
9. Use Codex only from the project folder. Read `AGENTS.md` before asking it to edit. Keep AWS deployment approval human-controlled.

## Person 2 (frontend/CSS owner)
1. Install VS Code, Git and Python; create own GitHub account.
2. Accept Adarsh's GitHub invitation.
3. Clone directly onto the assigned branch:
```cmd
git clone --branch frontend-ui YOUR_REPOSITORY_URL
cd handover-vault
```
4. Work primarily in `frontend/styles.css`. Ask Adarsh before changing `index.html` IDs/classes or JavaScript hooks.
5. Run preview:
```cmd
python -m http.server 5500 --directory frontend
```
6. Commit and push:
```cmd
git add frontend/styles.css
git commit -m "Improve responsive Handover Vault UI"
git push
```
7. Open a Pull Request from `frontend-ui` into `main`; do not merge directly unless Adarsh asks.

## Person 3 (prompts/QA/docs owner)
1. Install VS Code, Git and Python; create own GitHub account.
2. Accept Adarsh's GitHub invitation.
3. Clone the documentation branch:
```cmd
git clone --branch prompts-qa-docs YOUR_REPOSITORY_URL
cd handover-vault
```
4. Own `prompts/`, `docs/qa-test-cases.md`, `docs/demo-script.md`, `docs/ai-disclosure.md` and synthetic source fixtures. Coordinate README and architecture changes with Adarsh.
5. Run local preview and test with fake society records.
6. Commit and push:
```cmd
git add prompts docs README.md
git commit -m "Add prompt pack and QA documentation"
git push
```
7. Open a Pull Request from `prompts-qa-docs` into `main`.

## Git collaboration
- `main` is the integration branch. Adarsh reviews/merges Pull Requests.
- Person 2 never edits backend or `frontend/app.js` without agreement.
- Person 3 never edits backend or CSS without agreement.
- Pull before starting work: `git pull`.
- If a conflict occurs, stop and ask Adarsh; do not force-push.

## AWS access
Only the AWS account owner needs to create the account. Teammates must never share the root password. Person 2 and Person 3 do not need AWS CLI for their assigned work. Adarsh should use a least-privilege deployment identity, not the existing root-based `codequest` profile. Use synthetic demo records until Cognito role access and server-side checks are working.
