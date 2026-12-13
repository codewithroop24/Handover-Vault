working prototype demo: 
# Handover Vault

> AI-assisted institutional knowledge transfer for college societies, student clubs, and project teams.
> Built for **AWS CodeQuest, Track 7**.

Outgoing student leaders package documents, vendor and sponsor records, lessons learned, and pending tasks into a **handover**. The handover moves through an auditable lifecycle, **Draft → Sent → Received → Accepted**, and ends locked in the society's permanent vault. Incoming leaders can summarize the package and query past club knowledge with source-cited answers from Amazon Bedrock. Credentials are kept out of the AI pipeline.

## 1. Problem and Solution

| Problem | How Handover Vault addresses it |
|---|---|
| Vendor contacts, budgets, and SOPs live in personal WhatsApp chats and Drives, and leave with graduating seniors. | A society-owned vault holds records that belong to the organization, not to an individual. |
| Incoming leads start from scratch and repeat mistakes. | A structured, role-specific handover package with tasks, lessons, and documents. |
| Transitions are informal and no one is accountable. | A four-state lifecycle with mandatory recipient sign-off and a full audit trail. |
| Credentials are shared in plain text. | A zero-secret policy: a scanner blocks secrets from handover text and from AI indexing. |

---

## 2. Architecture at a Glance

```
                          ┌──────────────────────────────────────────┐
                          │   Browser (HTML5 + CSS3 + vanilla JS)    │
                          │   Hash router · ES modules · no bundler  │
                          └───────────────┬──────────────────────────┘
                                          │ HTTPS
              ┌───────────────────────────┼───────────────────────────┐
              │                           │                           │
   ┌──────────▼──────────┐     ┌──────────▼──────────┐     ┌──────────▼──────────┐
   │   AWS Amplify       │     │   Amazon Cognito    │     │  Amazon S3 (private)│
   │   Static hosting    │     │   User Pool + groups│     │  Presigned PUT/GET  │
   │   Security headers  │     │   JWT (ID token)    │     │  Direct from browser│
   └─────────────────────┘     └──────────┬──────────┘     └──────────▲──────────┘
                                          │ JWT                       │ presigned URL
                               ┌──────────▼──────────┐                │
                               │  Amazon API Gateway │                │
                               │  REST + Cognito     │                │
                               │  authorizer         │                │
                               └──────────┬──────────┘                │
                                          │                           │
        ┌────────────┬────────────┬───────┴──────┬────────────┬───────┴────┐
        │            │            │              │            │            │
   ┌────▼────┐  ┌────▼────┐  ┌────▼────┐   ┌─────▼─────┐ ┌────▼────┐  ┌────▼────┐
   │handovers│  │documents│  │ vendors │   │   tasks   │ │ members │  │   ai    │
   │ Lambda  │  │ Lambda  │  │ Lambda  │   │  Lambda   │ │ Lambda  │  │ Lambda  │
   └────┬────┘  └────┬────┘  └────┬────┘   └─────┬─────┘ └────┬────┘  └────┬────┘
        │            │            │              │            │            │
        └────────────┴────────────┴──────┬───────┴────────────┘            │
                                         │                                 │
                              ┌──────────▼──────────┐            ┌─────────▼─────────┐
                              │  Amazon DynamoDB    │◄───────────┤  Amazon Bedrock   │
                              │  Single table       │ chunks     │  Converse API     │
                              │  + GSI1             │            │  Summaries + Q&A  │
                              └─────────────────────┘            └───────────────────┘
```

The same diagram as Mermaid, for renderers that support it:

```mermaid
flowchart TB
    U[Browser<br/>HTML + CSS + JS] -->|HTTPS| AMP[AWS Amplify<br/>Static hosting]
    U -->|Sign in| COG[Amazon Cognito<br/>User Pool + Groups]
    U -->|REST + JWT| APIGW[API Gateway<br/>Cognito authorizer]
    U -->|Presigned URL| S3[(Amazon S3<br/>Private documents)]
    APIGW --> L1[handovers]
    APIGW --> L2[documents]
    APIGW --> L3[vendors / tasks]
    APIGW --> L4[members]
    APIGW --> L5[ai]
    L1 --> DDB[(DynamoDB<br/>Single table)]
    L2 --> DDB
    L2 --> S3
    L3 --> DDB
    L4 --> COG
    L5 --> DDB
    L5 --> BR[Amazon Bedrock<br/>Converse API]
```

### Design principles

1. **Serverless and on-demand.** Nothing runs when nobody is using the app, which suits campus breaks.
2. **Identity at the edge.** API Gateway validates the Cognito JWT before any Lambda runs.
3. **Defense in depth.** RBAC, the state machine, and the secret scanner run in the UI, in the demo adapter, and in every Lambda.
4. **Swappable backend.** The frontend talks to one `api` interface, so Demo Mode and AWS Mode are interchangeable.
5. **No secrets in AI.** Only scan-passed text is ever chunked, indexed, or sent to Bedrock.

---

## 3. Technology Stack

| Technology | Responsibility |
|---|---|
| HTML5, CSS3, vanilla JavaScript (ES modules) | Frontend |
| Python 3.14 | Backend (Lambda runtime `python3.14`) |
| AWS Amplify | Frontend hosting, security headers, Amplify Auth client |
| Amazon Cognito | User authentication and role groups |
| Amazon API Gateway (REST) | Secure API entry point, Cognito authorizer, throttling |
| AWS Lambda | Application logic |
| Amazon DynamoDB | Society records and search index |
| Amazon S3 | Private document storage |
| Amazon Bedrock | AI summaries and answers |
| AWS SAM | Infrastructure as code |

---

## 4. Component Architecture

### 4.1 Frontend layers

```
┌─────────────────────────────────────────────────────────────┐
│  pages/      login · dashboard · handovers · detail · ...   │  View modules: render(container, params)
├─────────────────────────────────────────────────────────────┤
│  ui/         modal · drawer · tabs · toast · badge · table  │  Reusable components
├─────────────────────────────────────────────────────────────┤
│  lib/        rbac · stateMachine · secretScanner · dom      │  Pure logic, shared rules
├─────────────────────────────────────────────────────────────┤
│  store.js    session · theme · UI state                     │  Minimal observable store
├─────────────────────────────────────────────────────────────┤
│  api/index.js  ──►  demoApi.js   (MODE = "demo")            │  Single interface,
│                └──►  awsApi.js    (MODE = "aws")            │  two implementations
└─────────────────────────────────────────────────────────────┘
```

Pages only import `api` from `js/api/index.js`. Switching `CONFIG.MODE` changes the backend with no page changes.

### 4.2 Backend layers

```
┌──────────────────────────────────────────────────────────┐
│  API Gateway  (Cognito authorizer validates JWT)         │
├──────────────────────────────────────────────────────────┤
│  handlers/   one Lambda module per resource              │  HTTP in, HTTP out
├──────────────────────────────────────────────────────────┤
│  lib/auth        claims → user context                   │
│  lib/rbac        can(user, action, resource)             │
│  lib/state_machine   legal transitions                   │  Business rules
│  lib/secret_scanner  pattern-based secret detection      │
│  lib/chunker     800-char chunks + tokens                │
├──────────────────────────────────────────────────────────┤
│  lib/ddb · lib/s3 · lib/bedrock                          │  AWS integrations
└──────────────────────────────────────────────────────────┘
```

### 4.3 Lambda functions

| Function | Responsibility | Timeout |
|---|---|---|
| `handovers` | CRUD, status transitions, locking | 10 s |
| `documents` | Presigned URLs, upload confirmation, text retrieval, delete | 10 s |
| `vendors` | Vendor and sponsor CRUD, link and unlink to handovers | 10 s |
| `tasks` | Task CRUD and status updates | 10 s |
| `audit` | Filtered audit queries | 10 s |
| `members` | List members, create users, change groups (Cognito admin APIs) | 10 s |
| `ai` | Summarize and ask, calling Bedrock | 30 s |

All functions use `arm64`, 512 MB memory, and initialize boto3 clients outside the handler.

### 4.4 Roles

| Cognito group | Typical user | Capabilities |
|---|---|---|
| `Admin` | Society President | Full access, member management, delete Drafts, assign recipients |
| `OutgoingLead` | Graduating office-bearer | Create and edit own Drafts, upload documents, manage vendors and tasks, send |
| `IncomingLead` | Newly elected lead | View handovers addressed to them once Sent, mark Received, use AI, update tasks, Accept |
| `FacultyAdvisor` | Mentor | Read-only access to handovers, dashboard, and audit log |

---

## 5. Core Flows

### 5.1 Handover lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft: create
    Draft --> Sent: send (author or Admin)
    Sent --> Draft: recall (author, before received)
    Sent --> Received: recipient opens (automatic)
    Received --> Accepted: recipient accepts + confirms checklist
    Accepted --> [*]: locked in vault
```

| Transition | Who | Preconditions |
|---|---|---|
| Draft → Sent | Owning Outgoing Lead or Admin | Title, recipient, at least 1 document or lesson, no secret violations |
| Sent → Draft (Recall) | Author only | Status is still `sent` |
| Sent → Received | Recipient only | Happens automatically on first open |
| Received → Accepted | Recipient only | Required confirmation checkbox. Sets `locked = true` |

An Accepted handover is immutable for every role, including Admin. The backend returns `409 LOCKED` for any write. Each transition is applied with a DynamoDB conditional write (`#status = :expected`), so concurrent requests cannot corrupt state, and each transition writes an audit entry.

### 5.2 Authentication

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Cognito
    participant G as API Gateway
    participant L as Lambda
    B->>C: signIn(email, password) via Amplify Auth
    C-->>B: ID token (JWT with cognito:groups)
    B->>G: REST call + Authorization: Bearer ID token
    G->>C: Validate token (authorizer)
    G->>L: Invoke with verified claims
    L->>L: can(user, action, resource)
    L-->>B: 200 / 403 FORBIDDEN
```

### 5.3 Document upload (S3 presigned URL)

```mermaid
sequenceDiagram
    participant B as Browser
    participant L as documents Lambda
    participant S as S3
    participant D as DynamoDB
    B->>B: Read text files, run secret scan
    B->>L: POST /handovers/{id}/documents (name, type, size, category)
    L->>L: RBAC + locked check + validation
    L->>D: Put DOC record (pending)
    L-->>B: Presigned PUT URL (300 s) + record
    B->>S: PUT file directly
    B->>L: POST .../confirm (extractedText?)
    L->>L: Server-side secret scan
    alt Clean text file
        L->>D: Mark aiIndexed, write CHUNK items
    else Secret found or binary
        L->>D: aiIndexed=false (flaggedSecret=true if secret)
    end
    L-->>B: Final document record
```

Files never pass through Lambda or API Gateway. The browser uploads straight to S3, which avoids payload limits and keeps compute costs low.

### 5.4 AI Q&A

```mermaid
sequenceDiagram
    participant B as Browser
    participant L as ai Lambda
    participant D as DynamoDB
    participant M as Bedrock
    B->>L: POST /ai/ask { question, handoverId? }
    L->>L: Resolve handovers the user may view
    L->>D: Query CHUNK items for those handovers
    L->>L: Score by token overlap, keep top 8
    L->>M: Converse (system prompt + tagged chunks + question)
    M-->>L: JSON { answer, citations }
    L->>L: Validate JSON, drop unknown citation ids, retry once on parse failure
    L-->>B: answer + verified citations
    B->>B: Render citation chips linked to sources
```

---

## 6. Data Architecture

### 6.1 DynamoDB single-table design

Table: `HandoverVault`. On-demand billing, point-in-time recovery on, server-side encryption on.

| Entity | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Handover | `SOC#{societyId}` | `HO#{id}` | `USER#{toUserId}` | `HO#{updatedAt}` |
| Document | `HO#{handoverId}` | `DOC#{id}` | | |
| Task | `HO#{handoverId}` | `TASK#{id}` | `USER#{assigneeId}` | `TASK#{dueDate}` |
| Vendor | `SOC#{societyId}` | `VEN#{id}` | `SOC#{societyId}#VENTYPE#{type}` | `{name}` |
| Audit entry | `SOC#{societyId}` | `AUD#{timestamp}#{id}` | `HO#{handoverId}` | `AUD#{timestamp}` |
| Search chunk | `HO#{handoverId}` | `CHUNK#{sourceId}#{n}` | | |
| User | `SOC#{societyId}` | `USER#{id}` | | |

### 6.2 Access patterns

| Access pattern | Query |
|---|---|
| All handovers in a society | `PK = SOC#{id}`, `SK begins_with HO#` |
| Handovers addressed to a user | GSI1: `GSI1PK = USER#{id}`, `GSI1SK begins_with HO#` |
| Documents of a handover | `PK = HO#{id}`, `SK begins_with DOC#` |
| Tasks of a handover | `PK = HO#{id}`, `SK begins_with TASK#` |
| A user's tasks by due date | GSI1: `GSI1PK = USER#{id}`, `GSI1SK begins_with TASK#` |
| Vendors by type | GSI1: `GSI1PK = SOC#{id}#VENTYPE#{type}` |
| Society audit log in time order | `PK = SOC#{id}`, `SK begins_with AUD#` |
| Audit trail of one handover | GSI1: `GSI1PK = HO#{id}`, `GSI1SK begins_with AUD#` |
| Search chunks for a handover | `PK = HO#{id}`, `SK begins_with CHUNK#` |

### 6.3 Core entities

```
Handover { id, societyId, title, societyRole, fromUserId, toUserId,
           status: draft | sent | received | accepted,
           roleNotes, lessons[], dueDate, createdAt, updatedAt,
           timestamps { draftAt, sentAt, receivedAt, acceptedAt },
           locked, linkedVendorIds[], summary { text, generatedAt } }

DocumentRecord { id, handoverId, name, mimeType, size, category, s3Key,
                 extractedText?, aiIndexed, flaggedSecret, uploadedBy, uploadedAt }

Vendor   { id, societyId, name, type, contactPerson, email, phone, notes, lastEngaged }
Task     { id, handoverId, title, description, assigneeId, dueDate, priority, status }
AuditEntry { id, handoverId?, actorId, action, fromStatus?, toStatus?, timestamp, detail }
```

### 6.4 S3 layout

```
society/{societyId}/role/{roleId}/handover/{handoverId}/{docId}-{sanitizedName}
```

Prefixes isolate data by society and role. Every access goes through a scoped presigned URL that expires in 300 seconds.

---

## 7. Security Architecture

### 7.1 Security layers

```
 Layer 1   Transport        HTTPS/TLS only; HSTS; TLS-only S3 bucket policy
 Layer 2   Identity         Cognito JWT validated at API Gateway
 Layer 3   Authorization    can(user, action, resource) in every Lambda
 Layer 4   Integrity        State machine + DynamoDB conditional writes + lock
 Layer 5   Content          Secret scanner on client and server
 Layer 6   AI isolation     Only scan-passed text is chunked or sent to Bedrock
 Layer 7   Storage          Private S3, SSE, DynamoDB SSE + PITR
 Layer 8   Audit            Every state change recorded with actor and timestamp
```

### 7.2 Zero-Secret Policy

Real passwords, API keys, and banking PINs must never enter handover text or AI-readable files. The scanner runs on the client (instant feedback) and again on the server (authoritative).

| Detected pattern | Example class |
|---|---|
| Value after `password`, `passwd`, `pwd`, `pin`, `secret`, `api key`, `token` with `:` or `=` | Credential assignments |
| `AKIA[0-9A-Z]{16}`, `sk-…`, `AIza…` | Cloud and API keys |
| 16-digit card-like numbers, 4–6 digit PINs near "bank" or "ATM" | Financial data |
| `-----BEGIN … PRIVATE KEY-----` | Private keys |

When a match is found:

- Save and Send are blocked and the API returns `422 SECRET_DETECTED`.
- The warning names the field and the type of match, and never echoes the secret.
- A flagged uploaded file is stored but marked `flaggedSecret: true`, `aiIndexed: false`, and is excluded from search chunks and AI context.

### 7.3 IAM and infrastructure controls

- Least-privilege IAM per function. `bedrock:InvokeModel` is allowed only on the configured model ARN.
- S3 has Block Public Access on, SSE encryption, a TLS-only bucket policy, and CORS limited to the Amplify domain.
- API Gateway throttling: burst 50, rate 25.
- Amplify custom headers: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Strict-Transport-Security`.
- Logs never contain document text or secrets.
- The frontend never uses `innerHTML` with user or model content.

### 7.4 Error contract

All errors use `{ "error": CODE, "message": string }`.

| Status | Code | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Validation failure |
| 401 | `UNAUTHORIZED` | Missing or invalid token |
| 403 | `FORBIDDEN` | RBAC denied |
| 404 | `NOT_FOUND` | Resource missing or not visible |
| 409 | `LOCKED` / `INVALID_TRANSITION` | Handover locked, or illegal state change |
| 422 | `SECRET_DETECTED` | Secret scanner match |
| 500 | `INTERNAL` | Unexpected error |

---

## 8. AI Architecture

Amazon Bedrock is called through the `bedrock-runtime` **Converse** API, with the model set by `BEDROCK_MODEL_ID`.

### 8.1 Executive summary

1. Gather role notes, lessons, task titles, and text from documents that passed the scan.
2. Truncate to 24,000 characters.
3. Call `converse` with `maxTokens: 800` and `temperature: 0.2`.
4. Cache the result on the handover (`summary.text`, `summary.generatedAt`).

System prompt:

> You summarize club handover packages for incoming student leaders. Output: a 3-sentence overview, then "Day-1 priorities" as 5 bullets, then "Risks" as up to 3 bullets. Use only provided content. Never reproduce credentials.

### 8.2 Society Memory (retrieval-grounded Q&A)

```
Indexing   document / lesson / vendor text
              └─► secret scan ─► pass ─► 800-char chunks ─► CHUNK# items (text + tokens)

Querying   question ─► tokenize ─► authorized handovers only ─► score by token overlap
              └─► top 8 chunks, each tagged [doc:name#n] / [lesson:id] / [vendor:id]
              └─► Bedrock: answer only from chunks, return JSON
              └─► validate, drop unknown citations, retry once on parse failure
```

Guardrails:

- **Authorization-aware retrieval.** Chunks come only from handovers the caller may view. Drafts are visible to the author and Admin only, and recipients see a handover only once it is Sent or later.
- **Grounded answers.** If the sources do not contain the answer, the model must respond: *"I couldn't find this in the society's records."*
- **Verified citations.** Any citation id not present in the supplied chunks is discarded.
- **Safe rendering.** Output is rendered with `textContent` through a safe DOM renderer.

### 8.3 Demo Mode AI

Demo Mode uses an offline extractive summarizer (top-ranked sentences by term frequency) and keyword-scored chunk retrieval, so the full flow works with no AWS account. The UI shows a "Demo AI (offline)" indicator.

---

## 9. API Reference

All routes sit behind the Cognito authorizer and send `Authorization: Bearer <ID token>`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/handovers` | List handovers visible to the caller |
| POST | `/handovers` | Create a Draft |
| GET | `/handovers/{id}` | Get one handover |
| PUT | `/handovers/{id}` | Update a Draft |
| DELETE | `/handovers/{id}` | Delete a Draft (Admin, author) |
| POST | `/handovers/{id}/transition` | Body `{ "to": "sent \| received \| accepted \| draft" }` |
| POST | `/handovers/{id}/documents` | Create a document record and presigned PUT URL |
| POST | `/handovers/{id}/documents/{docId}/confirm` | Confirm upload, index text |
| GET | `/handovers/{id}/documents/{docId}/download` | Presigned GET URL |
| GET | `/handovers/{id}/documents/{docId}/text` | Extracted text for preview |
| DELETE | `/handovers/{id}/documents/{docId}` | Delete a document (Draft only) |
| GET / POST | `/vendors` | List or create vendors |
| PUT / DELETE | `/vendors/{id}` | Update or delete a vendor |
| POST / DELETE | `/handovers/{id}/vendors/{vendorId}` | Link or unlink a vendor |
| GET / POST | `/tasks` | List or create tasks |
| PUT | `/tasks/{id}` | Update a task |
| PATCH | `/tasks/{id}/status` | Change task status |
| GET | `/audit?action=&actor=&from=&to=` | Filtered audit log |
| GET / POST | `/members` | List or add members |
| PUT | `/members/{id}/group` | Change a member's group |
| POST | `/ai/summarize` | Body `{ "handoverId" }` |
| POST | `/ai/ask` | Body `{ "question", "handoverId"? }` |

### Frontend `api` method mapping

| `api` method | Route |
|---|---|
| `login`, `logout`, `getSession` | Amplify Auth (Cognito) |
| `listHandovers`, `getHandover` | `GET /handovers`, `GET /handovers/{id}` |
| `createHandover`, `updateHandover`, `deleteHandover` | `POST`, `PUT`, `DELETE /handovers` |
| `transitionHandover` | `POST /handovers/{id}/transition` |
| `uploadDocument` | `POST .../documents` + S3 PUT + `.../confirm` |
| `getDocumentText`, `getDocumentDownloadUrl`, `deleteDocument` | `GET .../text`, `GET .../download`, `DELETE` |
| `listVendors`, `saveVendor`, `deleteVendor` | `/vendors` |
| `linkVendor`, `unlinkVendor` | `/handovers/{id}/vendors/{vendorId}` |
| `listTasks`, `saveTask`, `updateTaskStatus` | `/tasks`, `/tasks/{id}/status` |
| `listAudit` | `GET /audit` |
| `listMembers`, `saveMember` | `/members` |
| `summarizeHandover`, `askMemory` | `/ai/summarize`, `/ai/ask` |
| `resetDemoData` | Demo Mode only |

---

## 10. Frontend Architecture

- **No framework, no bundler.** Native ES modules, `<template>` elements, the `<dialog>` element, and CSS custom properties.
- **Hash router** (`js/router.js`) with an auth guard and an RBAC guard. Each page exports `render(container, params)` and an optional `destroy()`, and is lazy-loaded with dynamic `import()`.
- **Theming.** Colors are CSS variables in `css/tokens.css`. A dark/light toggle sets `data-theme` on `<html>` and persists the choice in `localStorage` (`hv:theme`). An inline script in `<head>` applies it before first paint to prevent a flash.
- **Safe DOM.** An element builder `h(tag, attrs, ...children)` is used everywhere in place of `innerHTML`.
- **Responsive layout.** A 248 px sidebar on desktop, a 72 px icon rail on tablet, and a drawer plus bottom tab bar on mobile (under 640 px).
- **Accessibility.** ARIA tabs with arrow-key navigation, a focus trap in dialogs, a skip link, visible focus rings, `prefers-reduced-motion`, and WCAG AA contrast.

### Brand palette

| Token | Value | Use |
|---|---|---|
| Forest green | `#0F3D2E` | Logo, primary surfaces, sidebar |
| Off-white | `#F4F1EA` | Backgrounds, logo mark |
| Muted green | `#4A6B5D` | Secondary text |

---

## 11. Repository Structure

```
handover-vault/
├── README.md
├── docs/
│   └── data-model.md
├── frontend/
│   ├── index.html                # shell, SVG sprite, theme bootstrap, CSP meta
│   ├── amplify.yml               # Amplify Hosting build spec
│   ├── customHttp.yml            # security headers
│   ├── css/                      # tokens · base · layout · components · pages · print
│   └── js/
│       ├── app.js  router.js  store.js  config.js
│       ├── api/                  # index · demoApi · awsApi
│       ├── lib/                  # rbac · stateMachine · secretScanner · validators · dom · extractive · chunker · idb
│       ├── ui/                   # modal · drawer · tabs · toast · badge · table · confirm · skeleton · barChart
│       ├── pages/                # login · dashboard · handovers · handoverDetail · vendors · tasks · memory · audit · members · settings
│       └── data/seed.js
└── backend/
    ├── template.yaml             # AWS SAM
    ├── requirements.txt
    ├── src/
    │   ├── handlers/             # handovers · documents · vendors · tasks · audit · members · ai
    │   └── lib/                  # auth · rbac · state_machine · secret_scanner · ddb · s3 · bedrock · chunker · responses
    ├── scripts/seed.py
    └── tests/
```

---

## 12. Running Locally (Demo Mode)

Demo Mode needs no AWS account. Data is stored in `localStorage` and IndexedDB, and AI runs offline.

```bash
cd frontend
python -m http.server 8080      # ES modules require HTTP, not file://
# open http://localhost:8080
```

With `CONFIG.MODE = "demo"` (the default), use the **Demo accounts** panel on the login screen:

| Account | Group |
|---|---|
| Aarav Mehta | Admin |
| Riya Sharma | OutgoingLead |
| Kabir Nair | IncomingLead |
| Meera Das | IncomingLead |
| Dr. S. Patnaik | FacultyAdvisor |

Try the full flow: sign in as Riya, create a handover, and send it. Then sign in as Kabir, open it (status becomes Received), and accept it. **Settings → Reset demo data** restores the seed.

---

## 13. Deploying to AWS

### Prerequisites

- AWS account, AWS CLI configured, and AWS SAM CLI installed
- Python 3.14 available for `sam build`
- **Amazon Bedrock model access enabled** in your region for the model you set in `BEDROCK_MODEL_ID`

### Steps

```bash
# 1. Deploy the backend
cd backend
sam build
sam deploy --guided
#    Note the Outputs: ApiUrl, UserPoolId, UserPoolClientId

# 2. (Optional) Seed sample data
python scripts/seed.py --table HandoverVault

# 3. Create the first Admin
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username you@college.edu
aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> \
    --username you@college.edu --group-name Admin

# 4. Point the frontend at AWS (frontend/js/config.js)
#    MODE: "aws"
#    API_BASE_URL: <ApiUrl>
#    COGNITO_USER_POOL_ID: <UserPoolId>
#    COGNITO_CLIENT_ID: <UserPoolClientId>
#    AWS_REGION: <your region>

# 5. Host the frontend
#    Connect the repository to AWS Amplify Hosting (uses frontend/amplify.yml).
#    Then set ALLOWED_ORIGIN on the stack to the Amplify domain and redeploy.
```

### Post-deploy checklist

- [ ] Sign in as the Admin and add members under **Members**
- [ ] Confirm S3 CORS allows only the Amplify domain
- [ ] Confirm Bedrock model access is granted
- [ ] Run an end-to-end handover: create, send, receive, accept
- [ ] Check CloudWatch logs for the absence of document text

---

## 14. Configuration Reference

### Frontend (`frontend/js/config.js`)

| Key | Description |
|---|---|
| `MODE` | `"demo"` or `"aws"` |
| `API_BASE_URL` | API Gateway invoke URL |
| `COGNITO_USER_POOL_ID` | From stack Outputs |
| `COGNITO_CLIENT_ID` | From stack Outputs |
| `AWS_REGION` | Region of the stack (default `ap-south-1`) |

### Backend (Lambda environment)

| Variable | Description |
|---|---|
| `TABLE_NAME` | DynamoDB table (`HandoverVault`) |
| `BUCKET_NAME` | Private document bucket |
| `BEDROCK_MODEL_ID` | Bedrock model that supports the Converse API |
| `USER_POOL_ID` | Cognito User Pool for member administration |
| `ALLOWED_ORIGIN` | Amplify domain used for CORS |

---

## 15. Testing

```bash
cd backend
python -m unittest discover -s tests
```

| Suite | Covers |
|---|---|
| `test_state_machine.py` | Legal and illegal transitions, locked-state rejection |
| `test_secret_scanner.py` | Each pattern class, no false echo of secrets |
| `test_rbac.py` | Permission matrix per group and resource |
| `test_chunker.py` | Chunk size, overlap, tokenization |

Frontend rule modules (`stateMachine.js`, `secretScanner.js`, `rbac.js`) mirror the backend rules and are intended to stay in lockstep with the Python versions.

---

## 16. Cost and Scalability

| Service | Billing model | Behavior at low usage |
|---|---|---|
| Lambda | Per invocation and duration | Near zero between transition weeks |
| API Gateway | Per request | Near zero when idle |
| DynamoDB | On-demand | Pay per read and write only |
| S3 | Per GB stored | Small for documents and spreadsheets |
| Cognito | Per monthly active user | Free tier covers typical clubs |
| Bedrock | Per input and output token | Only charged when AI is used |
| Amplify | Build minutes + hosting | Low for a static site |

The system scales without capacity planning during annual election and transition weeks. Lambda and DynamoDB absorb bursts, and API Gateway throttling protects the backend.

---

## 17. Design Decisions

| Decision | Rationale |
|---|---|
| Single-table DynamoDB | The access patterns are known and key-based, which gives single-digit-millisecond reads at low cost. |
| Presigned S3 uploads | The browser uploads directly, avoiding API Gateway payload limits and Lambda cost. |
| Keyword retrieval in Lambda instead of a vector store | It is simple, cheap, and enough for a society-sized corpus. Semantic search is on the roadmap. |
| Vanilla JS with a swappable `api` layer | There is no build step, the bundle is small, and the same UI runs on a demo adapter or on AWS. |
| Server-side repeat of every client rule | The client is never trusted. RBAC, the state machine, and the scanner all re-run in Lambda. |
| Recipient-only Accept with a lock | It gives real accountability and a permanent, tamper-resistant record. |
| Scanner before indexing | Secrets are excluded before they can reach chunks or the model. |

---

## 18. Roadmap

- **AWS Secrets Manager + KMS:** an encrypted credentials tab for sharing tool and social-media logins safely.
- **Bedrock Knowledge Bases and S3 Vectors:** full semantic retrieval across multi-year PDFs and reports.
- **Auto-generated role checklists** from the previous year's event calendar.
- **Reminders** via Amazon EventBridge and SES when election season nears or a Sent handover stays unaccepted.
- **Multi-club federation dashboard** so student councils and dean offices can track completion across clubs.

---

## License

Choose a license for your repository (for example MIT) and add a `LICENSE` file.
