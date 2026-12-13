"""Handover Vault starter Lambda API.

Routes (API Gateway HTTP API payload v2):
  GET    /health
  GET    /handovers
  POST   /handovers
  GET    /handovers/{id}
  PATCH  /handovers/{id}/status

Set HANDOVERS_TABLE to a DynamoDB table with PK and SK. For list queries,
create GSI1 with partition key GSI1PK and sort key GSI1SK.
This starter intentionally does not implement public uploads or auth yet.
Add a Cognito JWT authorizer to API Gateway before storing real/private data.
"""
import json
import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

TABLE_NAME = os.environ.get("HANDOVERS_TABLE", "HandoverVault")
_dynamodb = boto3.resource("dynamodb")
_table = _dynamodb.Table(TABLE_NAME)
ALLOWED_STATUSES = {"DRAFT", "SENT", "RECEIVED", "ACCEPTED"}


def _response(status, body):
    return {
        "statusCode": status,
        "headers": {
            "content-type": "application/json",
            "access-control-allow-origin": os.environ.get("CORS_ORIGIN", "*"),
            "access-control-allow-headers": "content-type,authorization",
            "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
        },
        "body": json.dumps(body, default=_json_default),
    }


def _json_default(value):
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    raise TypeError(f"Cannot encode {type(value).__name__}")


def _body(event):
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        import base64
        raw = base64.b64decode(raw).decode("utf-8")
    return json.loads(raw)


def handler(event, context):
    http = event.get("requestContext", {}).get("http", {})
    method = (http.get("method") or event.get("httpMethod") or "GET").upper()
    path = event.get("rawPath") or event.get("path") or "/"
    if method == "OPTIONS":
        return _response(204, {})
    if method == "GET" and path == "/health":
        return _response(200, {"ok": True, "service": "handover-vault-api"})
    try:
        if method == "GET" and path == "/handovers":
            result = _table.query(
                IndexName="GSI1",
                KeyConditionExpression=Key("GSI1PK").eq("HANDOVERS"),
                ScanIndexForward=False,
                Limit=100,
            )
            return _response(200, {"items": result.get("Items", [])})

        if method == "POST" and path == "/handovers":
            data = _body(event)
            required = ["title", "teamName", "fromName", "toName", "summary"]
            missing = [field for field in required if not str(data.get(field, "")).strip()]
            if missing:
                return _response(400, {"error": "Missing required fields", "fields": missing})
            now = datetime.now(timezone.utc).isoformat()
            handover_id = str(uuid.uuid4())
            item = {
                "PK": f"HANDOVER#{handover_id}", "SK": "METADATA",
                "GSI1PK": "HANDOVERS", "GSI1SK": f"{now}#{handover_id}",
                "handoverId": handover_id,
                "title": str(data["title"]).strip()[:120],
                "teamName": str(data["teamName"]).strip()[:100],
                "fromName": str(data["fromName"]).strip()[:100],
                "toName": str(data["toName"]).strip()[:100],
                "summary": str(data["summary"]).strip()[:4000],
                "dueDate": str(data.get("dueDate", ""))[:10],
                "tasks": data.get("tasks", [])[:50] if isinstance(data.get("tasks", []), list) else [],
                "status": "DRAFT", "createdAt": now,
            }
            _table.put_item(Item=item, ConditionExpression="attribute_not_exists(PK)")
            return _response(201, item)

        parts = [p for p in path.strip("/").split("/") if p]
        if len(parts) == 2 and parts[0] == "handovers" and method == "GET":
            result = _table.get_item(Key={"PK": f"HANDOVER#{parts[1]}", "SK": "METADATA"})
            item = result.get("Item")
            return _response(200, item) if item else _response(404, {"error": "Handover not found"})

        if len(parts) == 3 and parts[0] == "handovers" and parts[2] == "status" and method == "PATCH":
            data = _body(event)
            status = str(data.get("status", "")).upper()
            if status not in ALLOWED_STATUSES:
                return _response(400, {"error": "Status must be DRAFT, SENT, RECEIVED or ACCEPTED"})
            result = _table.update_item(
                Key={"PK": f"HANDOVER#{parts[1]}", "SK": "METADATA"},
                UpdateExpression="SET #status = :status, updatedAt = :updated",
                ExpressionAttributeNames={"#status": "status"},
                ExpressionAttributeValues={":status": status, ":updated": datetime.now(timezone.utc).isoformat()},
                ConditionExpression="attribute_exists(PK)",
                ReturnValues="ALL_NEW",
            )
            return _response(200, result["Attributes"])

        return _response(404, {"error": "Route not found", "method": method, "path": path})
    except json.JSONDecodeError:
        return _response(400, {"error": "Request body must be valid JSON"})
    except _table.meta.client.exceptions.ConditionalCheckFailedException:
        return _response(404, {"error": "Handover not found"})
    except Exception as exc:  # logged by Lambda; avoid returning internals to client
        print(f"Unhandled API error: {type(exc).__name__}: {exc}")
        return _response(500, {"error": "Internal server error"})
