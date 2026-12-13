# Handover Vault — Codex project instructions

## Track 7 source of truth
Read `TRACK-7-BRIEF.md` first. Core problem: when seniors graduate, contacts, vendor details, passwords and lessons leave with them. The track affects incoming and outgoing society leads. Idea sparks: (1) searchable society memory that answers questions and shows its sources, (2) role-specific handover checklists built from last year's events, and (3) a society-owned vendor/sponsor record. Access must follow role. Never put real passwords in documents that AI reads.

## Product principles
- Society, not a graduating individual, owns records.
- Search answers must be grounded in retrieved source excerpts and show source title + section/record. When evidence is missing, say that no source was found; do not invent.
- Keep checklist templates reusable by role and event.
- Vendor/sponsor contacts are institutionally owned; store only appropriate business contact details and follow-up notes.
- Never store real passwords, AWS keys, API tokens, OTPs or secret values in documents, prompts, source files, browser code or test fixtures. Store only a secret reference/rotation reminder. Any actual secret belongs in an approved secret manager and is never sent to Bedrock.

## Team boundaries
- Adarsh: `backend/`, `frontend/app.js`, AWS integration, API contract and final integration.
- Member 2: `frontend/styles.css`; coordinate changes to `frontend/index.html`; do not edit backend or app.js.
- Member 3: `prompts/`, `docs/qa-test-cases.md`, demo script, AI disclosure and source demo fixtures; coordinate README edits.

## Suggested AWS architecture
Cognito (identity/groups) -> API Gateway HTTP API (JWT authorizer) -> Lambda Python -> DynamoDB (society-scoped records) and S3 (private source files). Lambda retrieves relevant source excerpts, invokes Amazon Bedrock Converse (Nova Lite if available/approved), then returns an answer plus deterministic source citations. Amplify Hosting can publish the frontend from GitHub. Verify availability, account entitlements and pricing before using any service.

## Scope and safety
- Build and test locally before provisioning resources.
- Do not deploy, create, modify or delete AWS resources unless Adarsh explicitly approves the exact action and cost.
- The existing AWS CLI `codequest` profile was observed as the root user. NEVER use it for automation or deployment. Use a least-privilege identity and Lambda execution roles.
- No AWS credentials in browser JavaScript, GitHub, README, screenshots or videos.
- Use synthetic demo records only.
- No Knowledge Bases, S3 Vectors, KMS/Secrets Manager implementation unless the basic MVP passes and the team explicitly approves the added scope. Never store passwords in AI-readable content.
- Keep API validation, role checks, error handling and unit tests. Explain every change.
- Preserve IDs/classes and contracts used by the frontend. Coordinate cross-owner edits.
