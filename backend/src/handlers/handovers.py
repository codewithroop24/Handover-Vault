from __future__ import annotations

import json
import logging
from typing import Any

from botocore.exceptions import ClientError

from src.lib.auth import UnauthorizedError, get_http_method, get_http_path, get_user_from_event
from src.lib.ddb import (
    find_handover_by_id,
    get_table,
    new_id,
    now_iso,
    query_all,
    write_audit,
)
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body
from src.lib.secret_scanner import SECRET_WARNING_MESSAGE, scan_handover_payload
from src.lib.state_machine import can_transition, validate_send_requirements

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def _log_event(action: str, user_id: str, handover_id: str | None = None) -> None:
    logger.info(
        json.dumps({"action": action, "userId": user_id, "handoverId": handover_id})
    )


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    method = get_http_method(event)
    path = get_http_path(event)
    params = event.get("pathParameters") or {}
    ho_id = params.get("id")
    soc_id = user.society_id

    try:
        if method == "GET" and not ho_id:
            all_ho = query_all(f"SOC#{soc_id}", "HO#")
            visible = [h for h in all_ho if can(user, "handover:view", h)]
            users = query_all(f"SOC#{soc_id}", "USER#")
            for h in visible:
                docs = query_all(f"HO#{h['id']}", "DOC#")
                tasks = query_all(f"HO#{h['id']}", "TASK#")
                h["documentCount"] = len(docs)
                h["taskCount"] = len(tasks)
            return json_response(200, {"items": visible, "users": users})

        if ho_id and path.endswith("/history") and method == "GET":
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho or not can(user, "handover:view", ho):
                return error_response(404, "NOT_FOUND", "Handover not found.")
            return json_response(200, {"items": ho.get("history") or []})

        if ho_id and path.endswith("/summary") and method == "GET":
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho or not can(user, "handover:view", ho):
                return error_response(404, "NOT_FOUND", "Handover not found.")
            return json_response(200, {"handover": ho, "summary": ho.get("summary")})

        if (method in ("POST", "PATCH")) and (path.endswith("/transition") or path.endswith("/status")) and ho_id:
            return _transition(user, ho_id, parse_body(event))

        if method == "GET" and ho_id:
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho:
                return error_response(404, "NOT_FOUND", "Handover not found.")
            if not can(user, "handover:view", ho):
                return error_response(403, "FORBIDDEN", "Access denied.")
            docs = query_all(f"HO#{ho_id}", "DOC#")
            tasks = query_all(f"HO#{ho_id}", "TASK#")
            all_vendors = query_all(f"SOC#{soc_id}", "VEN#")
            linked_ids = set(ho.get("linkedVendorIds") or [])
            linked_vendors = [v for v in all_vendors if v.get("id") in linked_ids]
            all_memories = query_all(f"SOC#{soc_id}", "MEM#")
            mem_ids = set(ho.get("linkedMemoryIds") or [])
            linked_memories = [m for m in all_memories if m.get("id") in mem_ids]
            audit_rows = [
                a
                for a in query_all(f"SOC#{ho['societyId']}", "AUD#")
                if a.get("handoverId") == ho_id
            ]
            users = query_all(f"SOC#{soc_id}", "USER#")
            return json_response(
                200,
                {
                    "handover": ho,
                    "documents": docs,
                    "tasks": tasks,
                    "vendors": linked_vendors,
                    "allVendors": all_vendors,
                    "linkedMemories": linked_memories,
                    "audit": audit_rows,
                    "users": users,
                },
            )

        if method == "POST" and not ho_id:
            if not can(user, "handover:create"):
                return error_response(403, "FORBIDDEN", "Not allowed to create handovers.")
            body = parse_body(event)
            violations = scan_handover_payload(body)
            if violations:
                return error_response(
                    422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations}
                )
            title = str(body.get("title") or "").strip()
            if not title:
                return error_response(400, "BAD_REQUEST", "Title is required.")

            hid = new_id("ho")
            now = now_iso()
            item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"HO#{hid}",
                "GSI1PK": f"USER#{body.get('toUserId', '')}",
                "GSI1SK": f"HO#{now}",
                "id": hid,
                "societyId": soc_id,
                "title": title,
                "societyRole": str(body.get("societyRole") or "Officer").strip(),
                "academicYear": str(body.get("academicYear") or "2026-27").strip(),
                "eventCategory": str(body.get("eventCategory") or "General Operations").strip(),
                "description": str(body.get("description") or "").strip()[:1500],
                "fromUserId": user.id,
                "toUserId": str(body.get("toUserId") or ""),
                "status": "draft",
                "roleNotes": str(body.get("roleNotes") or "")[:4000],
                "lessons": body.get("lessons") or [],
                "linkedMemoryIds": body.get("linkedMemoryIds") or [],
                "dueDate": str(body.get("dueDate") or now[:10]),
                "createdAt": now,
                "updatedAt": now,
                "timestamps": {
                    "draftAt": now,
                    "sentAt": None,
                    "receivedAt": None,
                    "acceptedAt": None,
                },
                "history": [
                    {
                        "fromStatus": None,
                        "toStatus": "draft",
                        "actorId": user.id,
                        "timestamp": now,
                        "note": "Draft created",
                    }
                ],
                "clarificationMessage": None,
                "locked": False,
                "linkedVendorIds": body.get("linkedVendorIds") or [],
                "summary": None,
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "HANDOVER_CREATED", f"Created {title}", hid, None, "draft")
            _log_event("HANDOVER_CREATED", user.id, hid)
            return json_response(201, item)

        if method == "PUT" and ho_id:
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho:
                return error_response(404, "NOT_FOUND", "Handover not found.")
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Accepted handovers are locked in vault.")
            if not can(user, "handover:edit", ho):
                return error_response(403, "FORBIDDEN", "Cannot edit this handover.")

            body = parse_body(event)
            merged = {**ho, **body}
            violations = scan_handover_payload(merged)
            if violations:
                return error_response(
                    422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations}
                )

            now = now_iso()
            try:
                resp = get_table().update_item(
                    Key={"PK": ho["PK"], "SK": ho["SK"]},
                    UpdateExpression=(
                        "SET title = :title, societyRole = :role, academicYear = :ay, "
                        "eventCategory = :ev, description = :desc, toUserId = :to, "
                        "dueDate = :due, roleNotes = :notes, lessons = :lessons, "
                        "linkedMemoryIds = :mems, updatedAt = :now, GSI1PK = :gpk, GSI1SK = :gsk"
                    ),
                    ConditionExpression="attribute_exists(PK) AND locked = :false",
                    ExpressionAttributeValues={
                        ":title": str(merged.get("title") or "").strip(),
                        ":role": str(merged.get("societyRole") or "Officer").strip(),
                        ":ay": str(merged.get("academicYear") or ho.get("academicYear", "2026-27")).strip(),
                        ":ev": str(merged.get("eventCategory") or ho.get("eventCategory", "General Operations")).strip(),
                        ":desc": str(merged.get("description") or "")[:1500],
                        ":to": str(merged.get("toUserId") or ""),
                        ":due": str(merged.get("dueDate") or ho["dueDate"]),
                        ":notes": str(merged.get("roleNotes") or "")[:4000],
                        ":lessons": merged.get("lessons") or [],
                        ":mems": merged.get("linkedMemoryIds") or [],
                        ":now": now,
                        ":gpk": f"USER#{merged.get('toUserId') or ''}",
                        ":gsk": f"HO#{now}",
                        ":false": False,
                    },
                    ReturnValues="ALL_NEW",
                )
            except ClientError as exc:
                if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                    return error_response(409, "LOCKED", "Handover is locked.")
                raise
            return json_response(200, resp["Attributes"])

        if method == "DELETE" and ho_id:
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho:
                return error_response(404, "NOT_FOUND", "Handover not found.")
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Locked handovers cannot be deleted.")
            if not can(user, "handover:delete", ho):
                return error_response(403, "FORBIDDEN", "Only draft authors or Admin can delete drafts.")
            get_table().delete_item(
                Key={"PK": ho["PK"], "SK": ho["SK"]},
                ConditionExpression="#st = :draft AND locked = :false",
                ExpressionAttributeNames={"#st": "status"},
                ExpressionAttributeValues={":draft": "draft", ":false": False},
            )
            write_audit(ho["societyId"], user.id, "HANDOVER_DELETED", f"Deleted {ho['title']}", ho_id, "draft", None)
            _log_event("HANDOVER_DELETED", user.id, ho_id)
            return json_response(200, {"ok": True})

        return error_response(400, "BAD_REQUEST", "Unsupported route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in handovers handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")


def _transition(user: Any, ho_id: str, body: dict[str, Any]) -> dict[str, Any]:
    ho = find_handover_by_id(ho_id, society_id=user.society_id)
    if not ho:
        return error_response(404, "NOT_FOUND", "Handover not found.")
    if ho.get("locked"):
        return error_response(409, "LOCKED", "Accepted handovers are locked in vault.")

    to_status = str(body.get("to") or body.get("status") or "")
    message = str(body.get("message") or "").strip()
    allowed, reason = can_transition(user, ho, to_status)
    if not allowed:
        return error_response(403, "FORBIDDEN", reason or "Transition not allowed.")

    is_clarification = ho["status"] == "received" and to_status == "draft"
    if is_clarification and not message:
        return error_response(400, "BAD_REQUEST", "Clarification message is required.")

    if ho["status"] == "draft" and to_status == "sent":
        docs = query_all(f"HO#{ho_id}", "DOC#")
        ok, items = validate_send_requirements(ho, docs)
        if not ok:
            return error_response(
                422, "VALIDATION_FAILED", "Send requirements not met.", {"items": items}
            )

    now = now_iso()
    timestamps = dict(ho.get("timestamps") or {})
    clarification_msg = ho.get("clarificationMessage")
    if to_status == "sent":
        timestamps["sentAt"] = now
        clarification_msg = None
    elif to_status == "received":
        timestamps["receivedAt"] = now
    elif to_status == "accepted":
        timestamps["acceptedAt"] = now
        clarification_msg = None
    elif to_status == "draft":
        timestamps["sentAt"] = None
        if is_clarification:
            clarification_msg = message

    history = list(ho.get("history") or [])
    history.append(
        {
            "fromStatus": ho["status"],
            "toStatus": to_status,
            "actorId": user.id,
            "timestamp": now,
            "note": message or f"Transitioned to {to_status}",
        }
    )
    locked = to_status == "accepted"

    try:
        resp = get_table().update_item(
            Key={"PK": ho["PK"], "SK": ho["SK"]},
            UpdateExpression=(
                "SET #st = :to, updatedAt = :now, timestamps = :ts, locked = :locked, "
                "history = :hist, clarificationMessage = :cmsg"
            ),
            ConditionExpression="#st = :expected AND locked = :false",
            ExpressionAttributeNames={"#st": "status"},
            ExpressionAttributeValues={
                ":to": to_status,
                ":expected": ho["status"],
                ":now": now,
                ":ts": timestamps,
                ":locked": locked,
                ":hist": history,
                ":cmsg": clarification_msg,
                ":false": False,
            },
            ReturnValues="ALL_NEW",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return error_response(409, "CONFLICT", "Handover status changed concurrently.")
        raise

    action = (
        "CLARIFICATION_REQUESTED"
        if is_clarification
        else ("HANDOVER_RECALLED" if to_status == "draft" else "STATUS_TRANSITION")
    )
    write_audit(
        ho["societyId"],
        user.id,
        action,
        f"Transitioned {ho['title']} from {ho['status']} to {to_status}"
        + (f": {message}" if is_clarification else ""),
        ho_id,
        ho["status"],
        to_status,
    )
    _log_event(action, user.id, ho_id)
    return json_response(200, resp["Attributes"])
