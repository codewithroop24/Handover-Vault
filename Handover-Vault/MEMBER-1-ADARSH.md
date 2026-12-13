# Member 1 — Adarsh (copy/paste assignment)

You are the technical lead and main coder for Handover Vault.

## Setup
- Windows 11, VS Code, Git, Python 3.10+, Chrome.
- Existing machine already has AWS CLI v2, `uv`, AWS Agent Toolkit and Codex; do not reinstall.
- Own the GitHub repository `main` branch.

## Own these files
- `backend/` (Python Lambda, data model, business rules, retrieval, role checks)
- `frontend/app.js` (API integration)
- `docs/api-contract.md` (coordinate changes)

## Build order
1. Inspect current MVP and run local preview.
2. Agree the data model/API contract with team.
3. Implement handover create/list/detail/status API and unit tests.
4. Implement society-scoped vendor/sponsor records.
5. Implement role-specific checklists from historical event templates.
6. Implement memory source ingestion/metadata and keyword retrieval.
7. Add Bedrock Converse for answers from retrieved excerpts and deterministic source citations. Test model availability and account access first; keep a non-AI fallback.
8. Integrate Cognito/API Gateway authorisation before any real society data.
9. Add private S3 document storage only after core CRUD works.
10. Deploy only after explicit cost/security review with restricted IAM identity.

## Non-negotiable
- Never use root credentials for CLI automation or deployment.
- Never put keys/passwords/tokens in frontend, source documents, prompts, tests or GitHub.
- Do not let Bedrock read secrets. It receives only selected, sanitised excerpts.
- Keep a working local demo and tests before cloud changes.
