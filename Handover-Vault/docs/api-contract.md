# API contract (proposed)

All endpoints are behind API Gateway. Authenticated requests carry a Cognito JWT. Lambda verifies the caller's society and role for each operation.

- `GET /health` — health check.
- `GET /handovers` — list only handovers visible to caller; support `status` filter.
- `POST /handovers` — outgoing lead/admin creates a handover.
- `GET /handovers/{handoverId}` — retrieve authorised handover.
- `PATCH /handovers/{handoverId}/status` — controlled transitions DRAFT -> SENT -> RECEIVED -> ACCEPTED; record who/when.
- `GET /memory/search?q=...` — retrieve matching source excerpts and metadata.
- `POST /memory/ask` — retrieve excerpts, send only those to Bedrock, return `{answer, sources:[{sourceId,title,eventYear,section}]}`. If no evidence, do not invoke model or return unsupported claims.
- `POST /memory/sources` — create source metadata / presigned S3 upload request; reject secret-like content where detectable and require human confirmation.
- `GET /checklists?role=...&eventType=...` — get role template.
- `POST /checklists` — admin/outgoing lead creates checklist from previous event template.
- `PATCH /checklists/{id}/items/{itemId}` — authorised task status update.
- `GET /vendors?q=...` — list/search society-owned vendor/sponsor records.
- `POST /vendors` — admin/authorised lead creates vendor/sponsor record.
- `PATCH /vendors/{vendorId}` — authorised update.

Do not expose AWS keys, secret values or S3 bucket credentials to the browser. Use presigned S3 URLs with short expiry for files.
