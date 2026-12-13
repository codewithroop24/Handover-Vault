# Data model — Handover Vault

All records belong to a `societyId`; they are not owned solely by an outgoing student's personal account.

## Handover
`handoverId`, `societyId`, `role`, `fromUserId`, `toUserId`, `title`, `eventYear`, `summary`, `status` (DRAFT/SENT/RECEIVED/ACCEPTED), `createdAt`, `updatedAt`, `acceptedAt`.

## Memory source / excerpt
`sourceId`, `societyId`, `title`, `eventName`, `eventYear`, `section`, `excerptText`, `s3ObjectKey` (optional), `uploadedBy`, `createdAt`, `tags`. `excerptText` must contain no passwords or tokens.

## Role checklist
Template: `templateId`, `societyId`, `role`, `eventType`, `eventYear`, `items[]`.
Instance: `checklistId`, `handoverId`, `role`, `items[]` with `task`, `priority`, `status`, `assignedTo`, optional `dueDate`.

## Vendor / sponsor
`vendorId`, `societyId`, `organisationName`, `category`, `officialContactName`, `officialEmail`, `officialPhone`, `serviceProvided`, `lastEngagement`, `agreementNotes`, `nextFollowUp`, `ownerRole`, `createdBy`, `updatedAt`.
Use business contact data only; avoid unnecessary personal data. The society is the owner.

## Secret reference (optional; never a secret value)
`systemName`, `ownerRole`, `secretReference`, `rotationDue`, `handoverStatus`. The referenced secret remains in an approved password manager or AWS Secrets Manager. Do not read it into the application memory search or Bedrock prompt.

## Role groups
- `SocietyAdmin`: manage society-wide sources, role templates and vendor/sponsor records.
- `OutgoingLead`: create handover, upload approved materials, prepare tasks and send handover.
- `IncomingLead`: view assigned handover, acknowledge receipt, accept and track tasks.
- `Member`: read permitted society knowledge; cannot edit restricted records.
