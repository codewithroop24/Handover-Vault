from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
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
    cl_id = params.get("id")
    soc_id = user.society_id

    try:
        if "/templates/" in path and method == "PATCH" and cl_id:
            if not can(user, "checklist:edit"):
                return error_response(403, "FORBIDDEN", "Not allowed to edit checklist templates.")
            key = {"PK": f"SOC#{soc_id}", "SK": f"CLTPL#{cl_id}"}
            existing = get_table().get_item(Key=key).get("Item")
            if not existing:
                return error_response(404, "NOT_FOUND", "Checklist template not found.")
            body = parse_body(event)
            title = str(body.get("title") or existing.get("title") or "").strip()
            if not title:
                return error_response(400, "BAD_REQUEST", "Template title is required.")
            violations = scan_fields({"Title": title})
            if violations:
                return error_response(422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE)
            updated = get_table().update_item(
                Key=key,
                UpdateExpression="SET title = :t, #rl = :r, #ev = :e, items = :i",
                ExpressionAttributeNames={"#rl": "role", "#ev": "event"},
                ExpressionAttributeValues={
                    ":t": title,
                    ":r": str(body.get("role") or existing.get("role") or "General"),
                    ":e": str(body.get("event") or existing.get("event") or "General"),
                    ":i": body.get("items") if isinstance(body.get("items"), list) else existing.get("items", []),
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]
            write_audit(soc_id, user.id, "CHECKLIST_TEMPLATE_UPDATED", f"Updated checklist template {title}")
            return json_response(200, updated)

        if path.endswith("/templates"):
            if method == "GET":
                return json_response(200, {"items": query_all(f"SOC#{soc_id}", "CLTPL#")})
            if method == "POST":
                if not can(user, "checklist:create"):
                    return error_response(403, "FORBIDDEN", "Not allowed to create checklist templates.")
                body = parse_body(event)
                violations = scan_fields({"Title": body.get("title")})
                if violations:
                    return error_response(422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE)
                tid = new_id("tpl")
                item = {
                    "PK": f"SOC#{soc_id}",
                    "SK": f"CLTPL#{tid}",
                    "id": tid,
                    "societyId": soc_id,
                    "title": str(body.get("title") or "").strip(),
                    "role": str(body.get("role") or "General"),
                    "event": str(body.get("event") or "General"),
                    "items": body.get("items") or [],
                }
                get_table().put_item(Item=item)
                return json_response(201, item)

        if path.endswith("/from-template") and method == "POST":
            if not can(user, "checklist:create"):
                return error_response(403, "FORBIDDEN", "Not allowed to instantiate checklists.")
            body = parse_body(event)
            tpl_id = str(body.get("templateId") or "")
            tpl = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CLTPL#{tpl_id}"}).get("Item")
            if not tpl:
                return error_response(404, "NOT_FOUND", "Checklist template not found.")

            cid = new_id("cl")
            now = now_iso()
            cl_item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"CL#{cid}",
                "id": cid,
                "societyId": soc_id,
                "title": str(body.get("title") or tpl["title"]).strip(),
                "role": str(body.get("role") or tpl.get("role", "General")),
                "event": str(body.get("event") or tpl.get("event", "General")),
                "academicYear": str(body.get("academicYear") or "2026-27"),
                "handoverId": body.get("handoverId") or None,
                "templateId": tpl_id,
                "source": "template",
                "createdBy": user.id,
                "createdAt": now,
            }
            get_table().put_item(Item=cl_item)

            created_tasks = []
            ho_id = cl_item["handoverId"] or "standalone"
            for tpl_row in tpl.get("items") or []:
                tsk_id = new_id("tsk")
                due = (
                    datetime.now(timezone.utc)
                    + timedelta(days=int(tpl_row.get("dueOffsetDays") or 7))
                ).isoformat()[:10]
                t_item = {
                    "PK": f"HO#{ho_id}",
                    "SK": f"TASK#{tsk_id}",
                    "id": tsk_id,
                    "societyId": soc_id,
                    "checklistId": cid,
                    "handoverId": cl_item["handoverId"] or "",
                    "title": str(tpl_row.get("title") or "Checklist item"),
                    "description": str(tpl_row.get("description") or ""),
                    "assigneeId": str(body.get("assigneeId") or user.id),
                    "dueDate": due,
                    "priority": str(tpl_row.get("priority") or "medium"),
                    "status": "todo",
                }
                get_table().put_item(Item=t_item)
                created_tasks.append(t_item)

            write_audit(soc_id, user.id, "CHECKLIST_CREATED", f"Created checklist {cl_item['title']}")
            return json_response(201, {"checklist": cl_item, "tasks": created_tasks})

        if method == "GET" and cl_id:
            item = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CL#{cl_id}"}).get("Item")
            if not item:
                return error_response(404, "NOT_FOUND", "Checklist not found.")
            return json_response(200, item)

        if method == "GET":
            items = query_all(f"SOC#{soc_id}", "CL#")
            return json_response(200, {"items": items})

        if method == "POST":
            if not can(user, "checklist:create"):
                return error_response(403, "FORBIDDEN", "Not allowed to create checklists.")
            body = parse_body(event)
            cid = new_id("cl")
            item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"CL#{cid}",
                "id": cid,
                "societyId": soc_id,
                "title": str(body.get("title") or "").strip(),
                "role": str(body.get("role") or "General"),
                "event": str(body.get("event") or "General"),
                "academicYear": str(body.get("academicYear") or "2026-27"),
                "handoverId": body.get("handoverId") or None,
                "source": str(body.get("source") or "custom"),
                "createdBy": user.id,
                "createdAt": now_iso(),
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "CHECKLIST_CREATED", f"Created checklist {item['title']}")
            return json_response(201, item)

        if method == "PUT" and cl_id:
            if not can(user, "checklist:edit"):
                return error_response(403, "FORBIDDEN", "Not allowed to edit checklists.")
            existing = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CL#{cl_id}"}).get("Item")
            if not existing:
                return error_response(404, "NOT_FOUND", "Checklist not found.")
            body = parse_body(event)
            updated = get_table().update_item(
                Key={"PK": existing["PK"], "SK": existing["SK"]},
                UpdateExpression="SET title = :t, #rl = :r, #ev = :e, academicYear = :ay",
                ExpressionAttributeNames={"#rl": "role", "#ev": "event"},
                ExpressionAttributeValues={
                    ":t": str(body.get("title") or existing["title"]).strip(),
                    ":r": str(body.get("role") or existing["role"]),
                    ":e": str(body.get("event") or existing["event"]),
                    ":ay": str(body.get("academicYear") or existing["academicYear"]),
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]
            return json_response(200, updated)

        return error_response(400, "BAD_REQUEST", "Unsupported checklist route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in checklists handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
