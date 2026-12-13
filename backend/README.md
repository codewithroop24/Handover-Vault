# Handover Vault V2 Backend

Serverless Python 3.14 backend built with AWS SAM (`template.yaml`), Amazon API Gateway HTTP API, Cognito JWT Authorizer, DynamoDB, KMS-encrypted S3, and Amazon Bedrock Converse with the first-party Amazon Nova 2 Lite model.

## Structure

- `src/lib/` — Auth claim extraction (`auth.py`), society-scoped RBAC (`rbac.py`), clarification-aware lifecycle state machine (`state_machine.py`), DynamoDB single-table helpers (`ddb.py`), KMS S3 presigner (`s3.py`), secret scanner (`secret_scanner.py`), chunker (`chunker.py`), and prompt-injection-hardened Bedrock client (`bedrock.py`).
- `src/services/assistant_service.py` — Grounded AI workflows (Ask, Summarise, Handover Review, Checklist Generator, Event Plan, Vendor Insights, Message Draft, Feedback, Conversation storage) with a deterministic in-Lambda fallback when Bedrock is unavailable.
- `src/handlers/` — Lambda handlers (`handovers.py`, `documents.py`, `memory.py`, `checklists.py`, `vendors.py`, `tasks.py`, `secret_references.py`, `assistant.py`, `audit.py`, `members.py`).
- Initial members are created through Amazon Cognito; member records are keyed by Cognito `sub`. Do not pre-seed placeholder user IDs.

## Run Unit Tests

```bash
python3 -m unittest discover -s backend/tests -v
```

## Deploy with AWS SAM

```bash
cd backend
sam build
sam deploy --guided
```
