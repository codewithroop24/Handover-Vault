from __future__ import annotations

from typing import Any

from .rbac import same_society
from .secret_scanner import scan_handover_payload

ALLOWED_TRANSITIONS: dict[str, list[str]] = {
    "draft": ["sent"],
    "sent": ["received", "draft"],
    "received": ["accepted", "draft"],
    "accepted": [],
}


def _user_id(user: Any) -> str:
    return user.get("id", "") if isinstance(user, dict) else getattr(user, "id", "")


def _user_group(user: Any) -> str:
    g = user.get("group", "") if isinstance(user, dict) else getattr(user, "group", "")
    return "Admin" if g == "SocietyAdmin" else g


def can_transition(
    user: Any, handover: dict[str, Any], to_status: str
) -> tuple[bool, str | None]:
    if not user or not handover:
        return False, "Missing user or handover."
    if not same_society(user, handover):
        return False, "Cross-society transition is not allowed."
    if handover.get("locked"):
        return False, "Handover is locked in vault."

    current = str(handover.get("status", ""))
    if to_status not in ALLOWED_TRANSITIONS.get(current, []):
        return False, f"Transition from {current} to {to_status} is not allowed."

    uid = _user_id(user)
    group = _user_group(user)

    if current == "draft" and to_status == "sent":
        if group == "Admin" or (
            group == "OutgoingLead" and handover.get("fromUserId") == uid
        ):
            return True, None
        return False, "Only the authoring Outgoing Lead or Admin can send a draft."

    if current == "sent" and to_status == "received":
        if handover.get("toUserId") == uid:
            return True, None
        return False, "Only the designated recipient can mark a handover received."

    if current == "received" and to_status == "accepted":
        if handover.get("toUserId") == uid:
            return True, None
        return False, "Only the designated recipient can accept this handover."

    if current == "sent" and to_status == "draft":
        if handover.get("fromUserId") == uid:
            return True, None
        return False, "Only the author can recall a sent handover before it is received."

    if current == "received" and to_status == "draft":
        if handover.get("toUserId") == uid or group == "Admin":
            return True, None
        return False, "Only the recipient or Admin can return a received handover for clarification."

    return False, "Unauthorized transition."


def validate_send_requirements(
    handover: dict[str, Any], docs: list[dict[str, Any]]
) -> tuple[bool, list[dict[str, Any]]]:
    has_title = bool(str(handover.get("title") or "").strip())
    has_recipient = bool(str(handover.get("toUserId") or "").strip())
    has_doc_or_lesson = len(docs) > 0 or len(handover.get("lessons") or []) > 0

    payload_violations = scan_handover_payload(handover)
    doc_violations = [d for d in docs if d.get("flaggedSecret")]
    no_secrets = len(payload_violations) == 0 and len(doc_violations) == 0

    items = [
        {"label": "Handover title is provided", "passed": has_title},
        {"label": "Incoming recipient is assigned", "passed": has_recipient},
        {
            "label": "At least 1 document or 1 lesson learned is attached",
            "passed": has_doc_or_lesson,
        },
        {
            "label": "No secret-scan violations in text or documents",
            "passed": no_secrets,
        },
    ]
    return all(item["passed"] for item in items), items
