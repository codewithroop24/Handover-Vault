# Proposed architecture — Handover Vault

```text
Browser (role-based UI)
        |
        v
AWS Amplify Hosting (frontend deployment)
        |
        v
Amazon Cognito sign-in / groups
        |
        v
API Gateway HTTP API (JWT authorizer)
        |
        v
AWS Lambda — Python
   |          |             |
   v          v             v
DynamoDB    Private S3    Amazon Bedrock Converse
records     source files  (grounded answer/summarisation)
   \          |             /
    \         v            /
     ---- source retrieval + cited answer ----
```

## Data responsibilities
- DynamoDB: society-scoped handovers, tasks, role checklist templates/items, vendor/sponsor records, source metadata and text excerpts, audit/acknowledgement events.
- S3: private copies of uploaded event reports, approved notes and attachments. Never upload password dumps, API keys or secrets.
- Bedrock: processes only retrieved, approved source excerpts; it does not get direct access to all S3 objects. Lambda attaches source IDs/titles/sections to the response so the UI can cite evidence deterministically.
- Cognito: sign-in and role groups (SocietyAdmin, OutgoingLead, IncomingLead, Member). Lambda checks society ownership and role permissions; UI hiding alone is not security.

## MVP retrieval approach
Use simple metadata/keyword retrieval in Lambda over a small curated society memory dataset. Return top matching excerpts, then call Bedrock Converse with a strict instruction to answer only from those excerpts. If no excerpt supports the answer, return “No evidence found in the society records.” Show citations with record title, event/year and section. This avoids depending on Knowledge Bases/S3 Vectors during the short build window.

## Suggested DynamoDB single-table keys
- `PK = SOCIETY#<societyId>`
- `SK = HANDOVER#<handoverId>`
- `SK = TASK#<handoverId>#<taskId>`
- `SK = MEMORY#<sourceId>#<sectionId>`
- `SK = CHECKLIST#<role>#<templateId>`
- `SK = VENDOR#<vendorId>`
- `SK = AUDIT#<timestamp>#<eventId>`

Add GSIs only for actual access patterns (e.g. list handovers by status or find vendors by name). Do not use a table scan as a production search design; a small demo can use a bounded curated index while the team documents its scale limitation.

## Security boundaries
- Cognito groups and server-side Lambda checks enforce role access.
- Incoming leads can view assigned incoming handovers; outgoing leads can prepare/send their own; society admins manage shared records; ordinary members get read-only access where appropriate.
- Vendor/sponsor records are keyed to society, not an individual's personal account.
- Store no real passwords in memory documents or Bedrock prompts. Store only a `secretReference`/rotation task if an approved Secrets Manager record exists. The actual value is never retrieved for AI.
- Use Lambda execution roles, private S3 bucket, least privilege, and short-lived presigned uploads/downloads.

## Service selection
Core Track 7 starters: S3, Lambda, Bedrock, DynamoDB, Cognito. API Gateway is listed under “Go further” and is the clean way to expose the Lambda API. Amplify Hosting is a practical frontend deployment choice. Each service must do real work and be shown working in the AWS demo.
