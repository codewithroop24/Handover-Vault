from __future__ import annotations

import logging
from typing import Any

from src.lib.auth import UnauthorizedError, get_http_method, get_user_from_event
from src.lib.ddb import (
    find_handover_by_id,
    get_table,
    new_id,
    query_all,
    write_audit,
)
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body
from src.lib.secret_scanner import SECRET_WARNING_MESSAGE, scan_fields

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def _find_task(task_id: str, society_id: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    for ho in query_all(f"SOC#{society_id}", "HO#"):
        item = get_table().get_item(Key={"PK": f"HO#{ho['id']}", "SK": f"TASK#{task_id}"}).get("Item")
        if item:
            return item, ho
    standalone = get_table().get_item(Key={"PK": "HO#standalone", "SK": f"TASK#{task_id}"}).get("Item")
    if standalone and standalone.get("societyId") == society_id:
        return standalone, None
    return None, None


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    method = get_http_method(event)
    params = event.get("pathParameters") or {}
    task_id = params.get("id")
    soc_id = user.society_id

    try:
        if method == "GET":
            all_ho = query_all(f"SOC#{soc_id}", "HO#")
            visible_ho = [h for h in all_ho if can(user, "handover:view", h)]
            tasks: list[dict[str, Any]] = []
            for h in visible_ho:
                tasks.extend(query_all(f"HO#{h['id']}", "TASK#"))
            standalone = [
                t for t in query_all("HO#standalone", "TASK#") if t.get("societyId") == soc_id
            ]
            tasks.extend(standalone)
            users = query_all(f"SOC#{soc_id}", "USER#")
            return json_response(200, {"items": tasks, "handovers": visible_ho, "users": users})

        if method == "POST":
            body = parse_body(event)
            ho_id = str(body.get("handoverId") or "")
            checklist_id = body.get("checklistId")
            ho = find_handover_by_id(ho_id, society_id=soc_id) if ho_id else None
            if ho_id and not ho:
                return error_response(404, "NOT_FOUND", "Handover not found.")
            if ho and ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if ho and not can(user, "task:create", ho):
                return error_response(403, "FORBIDDEN", "Not allowed to create tasks.")
            if not ho and not can(user, "checklist:create"):
                return error_response(403, "FORBIDDEN", "Not allowed to create standalone checklist tasks.")

            violations = scan_fields(
                {"Task Title": body.get("title"), "Task Description": body.get("description")}
            )
            if violations:
                return error_response(
                    422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations}
                )

            tid = new_id("tsk")
            pk_ho = ho_id or "standalone"
            due = str(body.get("dueDate") or (ho["dueDate"] if ho else ""))
            assignee = str(body.get("assigneeId") or (ho.get("toUserId") if ho else user.id))
            item = {
                "PK": f"HO#{pk_ho}",
                "SK": f"TASK#{tid}",
                "GSI1PK": f"USER#{assignee}",
                "GSI1SK": f"TASK#{due}",
                "id": tid,
                "societyId": soc_id,
                "handoverId": ho_id,
                "checklistId": checklist_id,
                "title": str(body.get("title") or "").strip(),
                "description": str(body.get("description") or "").strip(),
                "assigneeId": assignee,
                "dueDate": due,
                "priority": str(body.get("priority") or "medium"),
                "status": str(body.get("status") or "todo"),
                "evidenceRef": body.get("evidenceRef"),
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "TASK_CREATED", f"Added task: {item['title']}", ho_id or None)
            return json_response(201, item)

        if method == "PATCH" and task_id:
            task, ho = _find_task(task_id, soc_id)
            if not task:
                return error_response(404, "NOT_FOUND", "Task not found.")
            if ho and ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "task:status", {"task": task, "handover": ho}):
                return error_response(403, "FORBIDDEN", "Cannot update task status.")

            body = parse_body(event)
            next_status = str(body.get("status") or "")
            if next_status not in ("todo", "in_progress", "done"):
                return error_response(400, "BAD_REQUEST", "Invalid task status.")

            updated = get_table().update_item(
                Key={"PK": task["PK"], "SK": task["SK"]},
                UpdateExpression="SET #st = :st",
                ExpressionAttributeNames={"#st": "status"},
                ExpressionAttributeValues={":st": next_status},
                ReturnValues="ALL_NEW",
            )["Attributes"]
            write_audit(
                soc_id,
                user.id,
                "TASK_STATUS_UPDATED",
                f"Marked '{task['title']}' as {next_status}",
                ho["id"] if ho else None,
                task["status"],
                next_status,
            )
            return json_response(200, updated)

        if method == "PUT" and task_id:
            task, ho = _find_task(task_id, soc_id)
            if not task:
                return error_response(404, "NOT_FOUND", "Task not found.")
            if ho and ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "task:edit", ho):
                return error_response(403, "FORBIDDEN", "Cannot edit task.")

            body = parse_body(event)
            violations = scan_fields(
                {"Task Title": body.get("title"), "Task Description": body.get("description")}
            )
            if violations:
                return error_response(
                    422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations}
                )
            updated = get_table().update_item(
                Key={"PK": task["PK"], "SK": task["SK"]},
                UpdateExpression="SET title = :t, description = :d, dueDate = :due, priority = :p",
                ExpressionAttributeValues={
                    ":t": str(body.get("title") or task["title"]).strip(),
                    ":d": str(body.get("description") or task.get("description", "")),
                    ":due": str(body.get("dueDate") or task["dueDate"]),
                    ":p": str(body.get("priority") or task["priority"]),
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]
            return json_response(200, updated)

        return error_response(400, "BAD_REQUEST", "Unsupported tasks route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in tasks handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
