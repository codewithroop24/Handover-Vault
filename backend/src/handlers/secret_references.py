from __future__ import annotations

import logging
import re
from typing import Any

from src.lib.auth import UnauthorizedError, get_http_method, get_user_from_event
from src.lib.ddb import get_table, new_id, now_iso, query_all, write_audit
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body
from src.lib.secret_scanner import scan_fields

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

ARN_RE = re.compile(
    r"^arn:aws:secretsmanager:[a-z0-9-]+:\d{12}:secret:[A-Za-z0-9/_+=.@!-]+$"
)


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    if not can(user, "secretRef:view"):
        return error_response(403, "FORBIDDEN", "Not allowed to view secret references.")

    method = get_http_method(event)
    params = event.get("pathParameters") or {}
    ref_id = params.get("id")
    soc_id = user.society_id

    try:
        if method == "GET":
            items = query_all(f"SOC#{soc_id}", "SECREF#")
            return json_response(200, {"items": items})

        if method in ("POST", "PUT"):
            if not can(user, "secretRef:manage"):
                return error_response(403, "FORBIDDEN", "Not allowed to manage secret references.")
            body = parse_body(event)
            violations = scan_fields(
                {
                    "Name": body.get("name"),
                    "ARN": body.get("secretArn"),
                    "Purpose": body.get("purpose"),
                }
            )
            if violations:
                return error_response(
                    422,
                    "SECRET_DETECTED",
                    "Never submit raw credentials. Provide only the AWS Secrets Manager ARN.",
                    {"fields": violations},
                )
            arn = str(body.get("secretArn") or "").strip()
            if not ARN_RE.match(arn):
                return error_response(400, "BAD_REQUEST", "Invalid AWS Secrets Manager ARN.")

            rid = ref_id or new_id("sec")
            now = now_iso()[:10]
            item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"SECREF#{rid}",
                "id": rid,
                "societyId": soc_id,
                "name": str(body.get("name") or "").strip(),
                "secretArn": arn,
                "purpose": str(body.get("purpose") or "").strip(),
                "responsibleRole": str(body.get("responsibleRole") or "Treasurer").strip(),
                "rotationDays": int(body.get("rotationDays") or 90),
                "lastReviewedAt": str(body.get("lastReviewedAt") or now),
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "SECRET_REF_SAVED", f"Registered secret reference {item['name']}")
            return json_response(200 if ref_id else 201, item)

        return error_response(400, "BAD_REQUEST", "Unsupported secret reference route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in secret_references handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
