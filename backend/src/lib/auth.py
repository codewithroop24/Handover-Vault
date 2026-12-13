from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class UserContext:
    id: str
    email: str
    name: str
    group: str
    society_id: str = ""


class UnauthorizedError(Exception):
    pass


def get_http_method(event: dict[str, Any]) -> str:
    if event.get("httpMethod"):
        return str(event["httpMethod"]).upper()
    rc = event.get("requestContext") or {}
    http = rc.get("http") or {}
    return str(http.get("method") or "").upper()


def get_http_path(event: dict[str, Any]) -> str:
    return str(event.get("rawPath") or event.get("path") or "")


def get_user_from_event(event: dict[str, Any]) -> UserContext:
    ctx = event.get("requestContext") or {}
    authorizer = ctx.get("authorizer") or {}
    jwt = authorizer.get("jwt") or {}
    claims = jwt.get("claims") or authorizer.get("claims") or {}
    sub = claims.get("sub")
    if not sub:
        raise UnauthorizedError("Missing Cognito authorizer claims.")

    raw_groups = claims.get("cognito:groups", [])
    if isinstance(raw_groups, str):
        groups = [g.strip() for g in raw_groups.strip("[]").split(",") if g.strip()]
    elif isinstance(raw_groups, list):
        groups = [str(g) for g in raw_groups]
    else:
        groups = []

    priority_order = [
        "Admin",
        "SocietyAdmin",
        "OutgoingLead",
        "IncomingLead",
        "FacultyAdvisor",
        "Member",
    ]
    group = "Member"
    for candidate in priority_order:
        if candidate in groups:
            group = candidate
            break

    email = str(claims.get("email", ""))
    name = str(claims.get("name") or email or "Member")
    society_id = str(claims.get("custom:societyId") or "").strip()
    if not society_id:
        raise UnauthorizedError("Your account has no society assignment. Ask an administrator to set custom:societyId.")
    return UserContext(
        id=str(sub),
        email=email,
        name=name,
        group=group,
        society_id=society_id,
    )
