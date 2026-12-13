from __future__ import annotations

from typing import Any


def _user_id(user: Any) -> str:
    return user.get("id", "") if isinstance(user, dict) else getattr(user, "id", "")


def _user_group(user: Any) -> str:
    g = user.get("group", "") if isinstance(user, dict) else getattr(user, "group", "")
    return "Admin" if g == "SocietyAdmin" else g


def _user_society(user: Any) -> str:
    if isinstance(user, dict):
        return str(user.get("societyId") or user.get("society_id") or "")
    return str(getattr(user, "society_id", "") or getattr(user, "societyId", ""))


def same_society(user: Any, resource: dict[str, Any] | None) -> bool:
    if resource is None:
        return True
    res_soc = resource.get("societyId")
    usr_soc = _user_society(user)
    # Fail closed: missing tenant data must never grant cross-society access.
    if not res_soc or not usr_soc:
        return False
    return str(res_soc) == usr_soc


def can(user: Any, action: str, resource: dict[str, Any] | None = None) -> bool:
    if not user:
        return False
    uid = _user_id(user)
    g = _user_group(user)
    if not uid or not g:
        return False

    if resource is not None and action not in ("task:status",):
        if not same_society(user, resource):
            return False

    if action == "handover:view":
        if resource is None:
            return True
        status = resource.get("status")
        if status == "draft":
            return g == "Admin" or resource.get("fromUserId") == uid
        if g in ("Admin", "FacultyAdvisor"):
            return True
        if g == "OutgoingLead":
            return resource.get("fromUserId") == uid or status != "draft"
        if g == "IncomingLead":
            return resource.get("toUserId") == uid
        if g == "Member":
            return status in ("received", "accepted")
        return False

    if action == "handover:create":
        return g in ("Admin", "OutgoingLead")

    if action == "handover:edit":
        if not resource or resource.get("locked"):
            return False
        if g == "Admin":
            return resource.get("status") in ("draft", "sent")
        if g == "OutgoingLead":
            return resource.get("fromUserId") == uid and resource.get("status") == "draft"
        return False

    if action == "handover:clarify":
        if not resource or resource.get("locked") or resource.get("status") != "received":
            return False
        return g == "Admin" or resource.get("toUserId") == uid

    if action == "handover:delete":
        if not resource or resource.get("locked") or resource.get("status") != "draft":
            return False
        return g == "Admin" or (g == "OutgoingLead" and resource.get("fromUserId") == uid)

    if action == "document:upload":
        if not resource or resource.get("locked"):
            return False
        return g == "Admin" or (
            g == "OutgoingLead"
            and resource.get("fromUserId") == uid
            and resource.get("status") == "draft"
        )

    if action == "document:delete":
        if not resource or resource.get("locked") or resource.get("status") != "draft":
            return False
        return g == "Admin" or (g == "OutgoingLead" and resource.get("fromUserId") == uid)

    if action == "memory:view":
        return True

    if action == "memory:create":
        return g in ("Admin", "OutgoingLead", "IncomingLead")

    if action == "memory:edit":
        if not resource:
            return g in ("Admin", "OutgoingLead", "IncomingLead")
        return g == "Admin" or resource.get("createdBy") == uid

    if action == "memory:archive":
        if not resource:
            return g == "Admin"
        return g == "Admin" or resource.get("createdBy") == uid

    if action == "checklist:view":
        return True

    if action in ("checklist:create", "checklist:edit"):
        return g in ("Admin", "OutgoingLead", "IncomingLead")

    if action == "vendor:view":
        return True

    if action == "vendor:manage":
        return g in ("Admin", "OutgoingLead", "IncomingLead")

    if action == "vendor:interact":
        return g in ("Admin", "OutgoingLead", "IncomingLead")

    if action == "vendor:link":
        if not resource or resource.get("locked"):
            return False
        return g == "Admin" or (
            g == "OutgoingLead"
            and resource.get("fromUserId") == uid
            and resource.get("status") == "draft"
        )

    if action in ("task:create", "task:edit"):
        if not resource:
            return g in ("Admin", "OutgoingLead", "IncomingLead")
        if resource.get("locked"):
            return False
        return g == "Admin" or (
            g == "OutgoingLead"
            and resource.get("fromUserId") == uid
            and resource.get("status") == "draft"
        )

    if action == "task:status":
        if not resource:
            return False
        handover = resource.get("handover")
        task = resource.get("task", resource)
        if not same_society(user, handover or task):
            return False
        if handover and handover.get("locked"):
            return False
        if g == "Admin":
            return True
        if g == "FacultyAdvisor":
            return False
        if task.get("assigneeId") == uid:
            return True
        if (
            g == "OutgoingLead"
            and handover
            and handover.get("fromUserId") == uid
            and handover.get("status") == "draft"
        ):
            return True
        if g == "IncomingLead" and handover and handover.get("toUserId") == uid:
            return True
        return False

    if action == "secretRef:view":
        return g in ("Admin", "OutgoingLead", "IncomingLead", "FacultyAdvisor")

    if action == "secretRef:manage":
        return g in ("Admin", "OutgoingLead", "IncomingLead")

    if action == "audit:view":
        return g in ("Admin", "FacultyAdvisor")

    if action == "members:manage":
        return g == "Admin"

    if action == "ai:use":
        return can(user, "handover:view", resource) if resource is not None else True

    return False
