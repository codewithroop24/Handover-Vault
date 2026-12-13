from __future__ import annotations

import logging
from typing import Any

from src.lib.auth import UnauthorizedError, get_http_method, get_http_path, get_user_from_event
from src.lib.ddb import get_table, new_id, now_iso, query_all, write_audit
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body
from src.lib.secret_scanner import SECRET_WARNING_MESSAGE, scan_fields

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    method = get_http_method(event)
    path = get_http_path(event)
    params = event.get("pathParameters") or {}
    mem_id = params.get("id")
    soc_id = user.society_id
    qs = event.get("queryStringParameters") or {}

    try:
        if method == "GET" and mem_id:
            item = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"MEM#{mem_id}"}).get("Item")
            if not item:
                return error_response(404, "NOT_FOUND", "Memory source not found.")
            return json_response(200, item)

        if method == "GET":
            items = query_all(f"SOC#{soc_id}", "MEM#")
            include_archived = str(qs.get("includeArchived") or "").lower() == "true"
            if not include_archived:
                items = [m for m in items if not m.get("archived")]
            q = str(qs.get("q") or "").strip().lower()
            category = str(qs.get("category") or "").strip()
            year = str(qs.get("academicYear") or "").strip()
            event_filter = str(qs.get("event") or "").strip()
            role = str(qs.get("role") or "").strip()
            if category and category != "all":
                items = [m for m in items if m.get("category") == category]
            if year and year != "all":
                items = [m for m in items if m.get("academicYear") == year]
            if event_filter and event_filter != "all":
                items = [m for m in items if m.get("event") == event_filter]
            if role and role != "all":
                items = [m for m in items if m.get("role") == role]
            if q:
                items = [
                    m
                    for m in items
                    if q
                    in f"{m.get('title', '')} {m.get('content', '')} {' '.join(m.get('tags') or [])}".lower()
                ]
            items.sort(key=lambda m: str(m.get("updatedAt", "")), reverse=True)
            users = query_all(f"SOC#{soc_id}", "USER#")
            return json_response(200, {"items": items, "users": users})

        if method == "POST":
            if not can(user, "memory:create"):
                return error_response(403, "FORBIDDEN", "Not allowed to create memory records.")
            body = parse_body(event)
            violations = scan_fields({"Title": body.get("title"), "Content": body.get("content")})
            if violations:
                return error_response(422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations})
            title = str(body.get("title") or "").strip()
            content = str(body.get("content") or "").strip()
            if not title or not content:
                return error_response(400, "BAD_REQUEST", "Title and content are required.")

            mid = new_id("mem")
            now = now_iso()
            item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"MEM#{mid}",
                "id": mid,
                "societyId": soc_id,
                "title": title,
                "category": str(body.get("category") or "Event Playbook"),
                "academicYear": str(body.get("academicYear") or "2025-26"),
                "event": str(body.get("event") or "General Operations"),
                "role": str(body.get("role") or "General"),
                "tags": body.get("tags") or [],
                "content": content[:8000],
                "archived": False,
                "createdBy": user.id,
                "updatedAt": now,
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "MEMORY_CREATED", f"Added memory record: {title}")
            return json_response(201, item)

        if method == "PUT" and mem_id:
            existing = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"MEM#{mem_id}"}).get("Item")
            if not existing:
                return error_response(404, "NOT_FOUND", "Memory record not found.")
            if not can(user, "memory:edit", existing):
                return error_response(403, "FORBIDDEN", "Not allowed to edit this memory record.")
            body = parse_body(event)
            violations = scan_fields({"Title": body.get("title"), "Content": body.get("content")})
            if violations:
                return error_response(422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations})

            updated = get_table().update_item(
                Key={"PK": existing["PK"], "SK": existing["SK"]},
                UpdateExpression=(
                    "SET title = :t, category = :c, academicYear = :ay, #ev = :ev, "
                    "#rl = :rl, tags = :tags, content = :cnt, updatedAt = :now"
                ),
                ExpressionAttributeNames={"#ev": "event", "#rl": "role"},
                ExpressionAttributeValues={
                    ":t": str(body.get("title") or existing["title"]).strip(),
                    ":c": str(body.get("category") or existing["category"]),
                    ":ay": str(body.get("academicYear") or existing["academicYear"]),
                    ":ev": str(body.get("event") or existing["event"]),
                    ":rl": str(body.get("role") or existing["role"]),
                    ":tags": body.get("tags") if body.get("tags") is not None else existing.get("tags", []),
                    ":cnt": str(body.get("content") or existing["content"])[:8000],
                    ":now": now_iso(),
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]
            return json_response(200, updated)

        if method == "DELETE" and mem_id:
            existing = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"MEM#{mem_id}"}).get("Item")
            if not existing:
                return error_response(404, "NOT_FOUND", "Memory record not found.")
            if not can(user, "memory:archive", existing):
                return error_response(403, "FORBIDDEN", "Not allowed to archive this memory record.")
            updated = get_table().update_item(
                Key={"PK": existing["PK"], "SK": existing["SK"]},
                UpdateExpression="SET archived = :true, updatedAt = :now",
                ExpressionAttributeValues={":true": True, ":now": now_iso()},
                ReturnValues="ALL_NEW",
            )["Attributes"]
            write_audit(soc_id, user.id, "MEMORY_ARCHIVED", f"Archived memory record: {existing['title']}")
            return json_response(200, updated)

        return error_response(400, "BAD_REQUEST", f"Unsupported memory route: {path}")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in memory handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
