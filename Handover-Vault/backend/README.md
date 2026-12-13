# Backend

Python AWS Lambda handler starter: `lambda_function.py`.

Expected DynamoDB table:
- Table name configured by `HANDOVERS_TABLE` (default `HandoverVault`)
- Partition key: `PK` (String)
- Sort key: `SK` (String)
- GSI1: partition key `GSI1PK` (String), sort key `GSI1SK` (String)

Routes: `GET /health`, `GET /handovers`, `POST /handovers`, `GET /handovers/{id}`, `PATCH /handovers/{id}/status`.

Before deployment: configure API Gateway HTTP API, Lambda execution role with least-privilege DynamoDB permissions, GSI1, CORS for the actual Amplify URL, and a Cognito JWT authorizer. Do not expose private handover records through an unauthenticated API.
