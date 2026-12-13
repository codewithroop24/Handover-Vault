from __future__ import annotations

import logging
from typing import Any

from src.lib.auth import UnauthorizedError, get_http_method, get_http_path, get_user_from_event
from src.lib.responses import error_response, json_response, parse_body
from src.services.assistant_service import (
    ask_assistant,
    delete_conversation,
    draft_vendor_message,
    generate_checklist,
    generate_event_plan,
    get_conversation,
    list_conversations,
    record_feedback,
    review_handover,
    summarise_handover,
    vendor_insights,
)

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
    conv_id = params.get("id")

    try:
        if method == "GET" and path.endswith("/conversations"):
            return json_response(200, {"items": list_conversations(user)})

        if method == "GET" and conv_id and "/conversations/" in path:
            conv = get_conversation(user, conv_id)
            if not conv:
                return error_response(404, "NOT_FOUND", "Conversation not found.")
            return json_response(200, conv)

        if method == "DELETE" and conv_id and "/conversations/" in path:
            ok = delete_conversation(user, conv_id)
            if not ok:
                return error_response(404, "NOT_FOUND", "Conversation not found.")
            return json_response(200, {"ok": True})

        body = parse_body(event)
        if method == "POST" and path.endswith("/ask"):
            return json_response(200, ask_assistant(user, body))
        if method == "POST" and (path.endswith("/summarise") or path.endswith("/summarize")):
            return json_response(200, summarise_handover(user, str(body.get("handoverId") or "")))
        if method == "POST" and path.endswith("/handover-review"):
            return json_response(200, review_handover(user, str(body.get("handoverId") or "")))
        if method == "POST" and path.endswith("/generate-checklist"):
            return json_response(200, generate_checklist(user, body))
        if method == "POST" and path.endswith("/event-plan"):
            return json_response(200, generate_event_plan(user, body))
        if method == "POST" and path.endswith("/vendor-insights"):
            return json_response(200, vendor_insights(user))
        if method == "POST" and path.endswith("/draft-message"):
            return json_response(200, draft_vendor_message(user, body))
        if method == "POST" and path.endswith("/feedback"):
            return json_response(201, record_feedback(user, body))

        return error_response(400, "BAD_REQUEST", "Unsupported assistant route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except KeyError as err:
        return error_response(404, "NOT_FOUND", str(err))
    except PermissionError as err:
        return error_response(403, "FORBIDDEN", str(err))
    except Exception:
        logger.exception("Unhandled error in assistant handler")
        return error_response(500, "AI_ERROR", "Unable to complete assistant request.")
