# Handover Vault — three-person delivery plan

## Product promise
A society-owned memory and handover system: outgoing leads preserve institutional knowledge, incoming leads find evidence-backed answers, receive role-specific checklists, and maintain vendor/sponsor relationships under the society rather than an individual.

## Member 1 — Adarsh: technical lead / backend / AWS integration (55%)
Own:
- `backend/` (Python Lambda API, data model, validation, retrieval, authorisation checks)
- `frontend/app.js` and integration contracts
- API Gateway, Lambda, DynamoDB, S3, Bedrock integration, Cognito/API authoriser configuration and deployment coordination
- GitHub repository owner, branch protection/reviews, release and end-to-end demo
- Explain architecture and all AI-generated code

Do not use root credentials for automation. Use a dedicated least-privilege deploy identity. Never put secrets in browser code or repository.

## Member 2 — Frontend designer (25%)
Own:
- `frontend/styles.css`
- Visual system: typography, colour, layout, responsive behaviour, accessibility, empty/loading/error states
- Coordinate limited `frontend/index.html` changes with Adarsh; do not change IDs/data attributes used by `app.js` without agreement
- Run local UI checks and provide desktop/mobile screenshots

Do not edit backend, AWS infrastructure, `frontend/app.js`, or shared data contracts without coordination.

## Member 3 — prompt / QA / documentation lead (20%)
Own:
- `prompts/`
- `docs/qa-test-cases.md`, `docs/demo-script.md`, `docs/ai-disclosure.md`, source-demo dataset and evidence log
- Test source citations, checklist generation, role boundaries, vendor/sponsor ownership and workflow state transitions
- Maintain documentation and bug reports; coordinate README edits with Adarsh

Do not change backend, CSS or JavaScript without agreement. Never place real passwords, API keys, tokens or personal secrets in prompts or test data.

## Product scope — must match Track 7
1. **Society memory:** searchable records and event notes. A question-answer view must show the source title and specific record/section used. If no source supports an answer, say so.
2. **Role handover checklist:** reusable checklist templates for roles (e.g. President, Treasurer, Event Lead, Sponsorship Lead) populated from last year's events; incoming/outgoing leads can mark tasks and acceptance.
3. **Society-owned vendor/sponsor register:** vendor/sponsor name, organisation, official contact, service, last engagement, agreement notes, next follow-up and owner role. The society is the owner; avoid tying records only to an individual's account.
4. **Role-based access:** outgoing lead, incoming lead, member and society admin. Users only see or edit what their role allows.
5. **Credential safety:** NEVER store actual passwords, API keys, OTPs or tokens in files, knowledge documents or Bedrock prompts. For a system credential, store only a non-secret reference/rotation task; any real secret must remain in an approved password manager or Secrets Manager with tightly controlled IAM permissions and must never be sent to AI.

## Architecture recommendation
- Amazon Cognito: sign-in and role/group identity.
- Amazon API Gateway HTTP API: authenticated application API.
- AWS Lambda (Python): business logic, source retrieval, role checks and Bedrock calls.
- Amazon DynamoDB: society-scoped handovers, checklist templates/items, vendor/sponsor records and source metadata/index.
- Amazon S3: uploaded source documents and attachments; private bucket, short-lived presigned URLs only.
- Amazon Bedrock (Amazon Nova Lite where available/approved): answer questions or draft summaries from retrieved source excerpts; Lambda returns citations from its own retrieval results.
- AWS Amplify Hosting: frontend deployment from GitHub (if available in the account); otherwise choose an approved static hosting approach.

Use the simplest viable retrieval for the MVP: store curated source text/sections and metadata, retrieve matching excerpts in Lambda, then pass ONLY those excerpts to Bedrock. Return source IDs/titles/sections separately so citations are deterministic. Do not start with Bedrock Knowledge Bases or S3 Vectors; treat those as stretch goals after the basic cited flow works.

## Milestones
A. Local demo first: create a handover, browse/search source records, create/check role checklist, view vendor register.
B. Backend: API contract + DynamoDB persistence + unit tests.
C. Role security: Cognito groups and API Gateway authorisation before real/private data.
D. S3 document storage and Bedrock cited Q&A after core CRUD works.
E. Deploy, test on phone/mobile data, record demo and AWS architecture walkthrough.

## Shared Git rules
- `main`: Adarsh owns integration/release.
- `frontend-ui`: Member 2 owns CSS and agreed UI-only changes.
- `prompts-qa-docs`: Member 3 owns prompt, QA and documentation files.
- Each person clones the same GitHub repository to their own computer. Never share one working folder over chat or overwrite each other's files.
- Push small commits; use Pull Requests; Adarsh reviews/merges.

## AI disclosure
Record only tools actually used (e.g. ChatGPT, OpenAI Codex, AWS Agent Toolkit) and what they helped with. The handbook permits AI tools but all members must be able to explain the submitted code.
