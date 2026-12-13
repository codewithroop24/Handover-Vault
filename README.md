working prototype: https://kvault-delta.vercel.app
# Handover Vault V2 — AWS-only deployment

Institutional knowledge-transfer platform for college societies, student clubs, and project teams. The deployed application uses AWS-managed infrastructure only. It does not call any external cloud, AI, hosting, database, identity, or CDN provider.

## AWS service architecture

| AWS service | Responsibility |
|---|---|
| AWS Amplify Hosting | Static frontend hosting and deployment |
| Amazon Cognito | User authentication and role groups |
| Amazon API Gateway HTTP API | Authenticated API entry point |
| AWS Lambda (Python 3.14) | Application logic |
| Amazon DynamoDB | Society, handover, task, vendor, memory, and audit records |
| Amazon S3 | Private document storage |
| AWS KMS | Customer-managed key for private S3 documents and DynamoDB encryption |
| Amazon Bedrock with Amazon Nova 2 Lite | AI answers, summaries, plans, and recommendations |
| AWS IAM | Least-privilege permissions |
| Amazon CloudWatch and AWS X-Ray | Logs, metrics, tracing, and diagnostics |
| AWS CloudFormation / AWS SAM | Repeatable infrastructure deployment |

HTML, CSS, JavaScript, and Python are application code. The AWS Amplify JavaScript SDK is bundled into the frontend at build time; the browser does not load it from an external CDN. Vite is only build-time tooling, not a hosted runtime service.

## Prerequisites

- An AWS account with billing alerts and MFA configured.
- AWS CLI v2 and AWS SAM CLI.
- Python 3.14 and Node.js compatible with the installed Vite version.

## 1. Install frontend build packages

```powershell
npm install
```

## 2. Validate and build the backend

```powershell
cd backend
sam validate --region ap-south-1
sam build --region ap-south-1
```

## 3. Deploy AWS backend resources

```powershell
sam deploy --guided --region ap-south-1
```

Keep the stack name as `handover-vault`. For the first deployment, accept the default `AllowedOrigin` (`http://127.0.0.1:5173`) for local testing. After Amplify Hosting creates your site, update the stack with that exact HTTPS domain.

The default AI model is Amazon Nova 2 Lite through the Amazon Bedrock global inference profile `global.amazon.nova-2-lite-v1:0`. Global inference can route outside India to supported AWS commercial Regions. Do not use it for India-only data-residency requirements without selecting and verifying a suitable regional/geographic profile.

## 4. Configure the frontend

Copy the backend stack outputs into `frontend/js/config.js`:

- `ApiUrl` → `API_BASE_URL`
- `UserPoolId` → `COGNITO_USER_POOL_ID`
- `UserPoolClientId` → `COGNITO_CLIENT_ID`
- Set `AWS_REGION` to `ap-south-1`.

Do not put AWS access keys, secret keys, or Bedrock credentials in frontend code. Browser authentication uses Amazon Cognito; AWS permissions stay on Lambda execution roles.

## 5. Create the first administrator

In the Amazon Cognito console, open the `HandoverVaultUsers` user pool created by SAM. Create your first user with your own email and name, then add that user to the `Admin` group. Complete the temporary-password flow at the login screen. The app intentionally does not create sample users with fake IDs; every member record is tied to a real Cognito `sub`.

## 6. Test locally

From the project root, start the frontend and sign in with the initial Cognito administrator:

```powershell
npm run dev
```

Open `http://127.0.0.1:5173`. The API and S3 CORS origins are initially configured for this local address.

## 7. Build and deploy with AWS Amplify Hosting (no Git provider)

From the project root, build the static site and create the manual-deployment ZIP:

```powershell
npm run build
Compress-Archive -Path .\dist\* -DestinationPath .\handover-vault-site.zip -Force
```

The ZIP contains the built site and `customHttp.yml` at its root. In the AWS Amplify console, choose **Create new app → Deploy without Git → Drag and drop**, select `handover-vault-site.zip`, and deploy. This is an AWS Amplify Hosting manual deployment; no GitHub, GitLab, Bitbucket, or external hosting platform is used. AWS documents manual deployments without a Git repository.

After Amplify provides the site URL, update the backend SAM stack parameter `AllowedOrigin` with that exact HTTPS origin and redeploy. This updates API Gateway and S3 CORS rules. Rebuild the frontend, create a new ZIP, and upload it as the next Amplify manual deployment.

## Tests

```powershell
npm test
npm run test:backend
```

See [architecture](docs/architecture.md), [API contract](docs/api-contract.md), [data model](docs/data-model.md), [demo mode guide](docs/demo-mode.md), and [backend guide](backend/README.md).


## Workspace modes

The login screen provides two deliberately separate modes:

- **AWS Production** is the default. It routes authentication through Amazon Cognito and application requests through the configured Amazon API Gateway endpoint. Set the deployment outputs in `frontend/js/config.js` before using this mode.
- **Explore Demo** is an optional local simulator for product tours, testing, and presentations. It contains two sample societies and six sample users covering Admin, OutgoingLead, IncomingLead, Member, and FacultyAdvisor permissions. It persists edits in a dedicated `hv:demo:v2:db` browser-storage namespace and stores demo file blobs in a dedicated `handover_vault_demo_blobs` IndexedDB database. Demo uploads are capped at 5 MB; TXT, MD, CSV, and JSON can be searched by the local Assistant, while PDF, DOCX, and XLSX are stored for download only.

Demo Mode does not make network calls to an AI vendor or cloud backend. Its assistant uses the project's deterministic, evidence-based extractive utilities and returns a `demoMode: true` marker. Demo changes are local to the browser. The **Settings → Reset demo data** action restores the seeded data and clears only demo uploads; it never calls or deletes AWS resources.

To explore the demo, run the frontend locally and choose **Explore Demo** on the login screen. Select any role card for one-click sign-in. Choose **AWS Production** to return to the Cognito login flow. The selected mode is stored locally in `hv:runtime-mode`; AWS remains the default when no mode has been selected.


## Guided AWS deployment scripts

See [AWS deployment runbook](docs/aws-deployment-runbook.md). The project includes `scripts/Test-AwsPrerequisites.ps1`, `scripts/Deploy-Backend.ps1`, `scripts/Configure-AwsFrontend.ps1`, `scripts/Bootstrap-Admin.ps1`, `scripts/Test-AwsResources.ps1`, and `scripts/Package-Amplify.ps1` to perform the deployment in repeatable, inspectable steps.
