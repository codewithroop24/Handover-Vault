from __future__ import annotations

import logging
from typing import Any

from src.lib.auth import UnauthorizedError, get_user_from_event
from src.lib.ddb import query_all
from src.lib.rbac import can
from src.lib.responses import error_response, json_response

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    if not can(user, "audit:view"):
        return error_response(403, "FORBIDDEN", "Only Admin and FacultyAdvisor can view audit logs.")

    params = event.get("pathParameters") or {}
    aud_id = params.get("id")
    qs = event.get("queryStringParameters") or {}
    action = str(qs.get("action") or "").strip()
    actor = str(qs.get("actor") or "").strip()
    from_date = str(qs.get("from") or "").strip()
    to_date = str(qs.get("to") or "").strip()
    soc_id = user.society_id

    try:
        rows = query_all(f"SOC#{soc_id}", "AUD#")
        if aud_id:
            match = next((r for r in rows if r.get("id") == aud_id), None)
            if not match:
                return error_response(404, "NOT_FOUND", "Audit entry not found.")
            return json_response(200, match)

        rows.sort(key=lambda r: str(r.get("timestamp", "")), reverse=True)
        if action:
            rows = [r for r in rows if r.get("action") == action]
        if actor:
            rows = [r for r in rows if r.get("actorId") == actor]
        if from_date:
            rows = [r for r in rows if str(r.get("timestamp", ""))[:10] >= from_date]
        if to_date:
            rows = [r for r in rows if str(r.get("timestamp", ""))[:10] <= to_date]
        users = query_all(f"SOC#{soc_id}", "USER#")
        return json_response(200, {"items": rows, "users": users})
    except Exception:
        logger.exception("Unhandled error in audit handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
