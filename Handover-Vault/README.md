# Handover Vault

**Keep what seniors learned, so incoming society leads don't start from zero.**

Track 7 problem: when seniors graduate, contacts, vendor details, passwords and lessons leave with them. Handover Vault preserves society-owned knowledge, role-specific handover checklists and vendor/sponsor relationships.

## MVP demo path
1. Sign in with a role (Society Admin, Outgoing Lead, Incoming Lead, Member).
2. Create an outgoing-to-incoming handover for a society role.
3. Add event notes/source records and pending tasks.
4. Search society memory; ask a question and see the source records/sections supporting the answer.
5. Open a role-specific checklist built from last year's event template and mark tasks complete.
6. Find a vendor/sponsor record owned by the society and see next follow-up.
7. Send, receive and accept the handover with an acknowledgement trail.

## Current project status
The included frontend is an early local prototype. It uses browser localStorage/sample data and does NOT yet implement all Track 7 requirements or connect to AWS. The Python Lambda file is an initial backend scaffold, not a deployed API. Treat the Track 7 features above as the development target, not as completed functionality.

## Run local frontend
Requirements: Windows 11, Python 3.10+ (or a compatible installed Python), modern browser.

From this folder:

```cmd
python -m http.server 5500 --directory frontend
```

Open `http://localhost:5500`.

## Team ownership
- Adarsh: Python backend, data model, API, source retrieval, role checks, Bedrock integration and deployment.
- Member 2: `frontend/styles.css`, responsive UI and visual quality.
- Member 3: `prompts/`, QA, demo dataset, test report, architecture/demo documentation and AI disclosure.

See `TEAM_PLAN.md` and `SETUP-FOR-ALL-MEMBERS.md`.

## Recommended AWS architecture
Cognito -> API Gateway HTTP API -> Lambda (Python) -> DynamoDB and private S3; Lambda invokes Bedrock Converse for source-grounded answers. Amplify Hosting can deploy the frontend from GitHub. Keep actual credentials out of documents and AI prompts. Bedrock Knowledge Bases and S3 Vectors are stretch goals, not MVP dependencies.

## Security and cost
- Use synthetic data in the demo.
- Never store real passwords, OTPs, API keys or access tokens in the vault or AI-readable documents.
- Never put AWS credentials in frontend code or GitHub.
- Do not use the `codequest` root profile for deployment. Use a least-privilege deployment identity and Lambda execution role.
- Keep S3 private and use short-lived presigned URLs when needed.
- Check region availability, credit eligibility and estimated cost before deploying. Create a budget alert.
- Do not deploy/delete resources without explicit human approval.

## AI tools disclosure
Record tools actually used during development (for example ChatGPT, OpenAI Codex, AWS Agent Toolkit) and how they were used. Every member must understand their contribution and the end-to-end flow.
