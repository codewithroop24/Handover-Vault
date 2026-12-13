from __future__ import annotations

import logging
import os
from typing import Any

import boto3
from botocore.exceptions import ClientError

from src.lib.auth import UnauthorizedError, get_http_method, get_http_path, get_user_from_event
from src.lib.ddb import get_table, new_id, now_iso, query_all, write_audit
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

_cognito = boto3.client("cognito-idp")
VALID_GROUPS = ("Admin", "SocietyAdmin", "OutgoingLead", "IncomingLead", "Member", "FacultyAdvisor")


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    method = get_http_method(event)
    path = get_http_path(event)
    params = event.get("pathParameters") or {}
    member_id = params.get("id")
    pool_id = os.environ.get("USER_POOL_ID", "")
    soc_id = user.society_id

    try:
        if method == "GET" and path.endswith("/me"):
            return json_response(
                200,
                {
                    "id": user.id,
                    "email": user.email,
                    "name": user.name,
                    "group": user.group,
                    "societyId": soc_id,
                },
            )

        if method == "GET":
            users = query_all(f"SOC#{soc_id}", "USER#")
            return json_response(200, {"items": users})

        if not can(user, "members:manage"):
            return error_response(403, "FORBIDDEN", "Only Admins can manage members.")

        # A member invitation creates the actual Cognito identity first, then records its sub in DynamoDB.
        if method == "POST" and (path.endswith("/invitations") or path.endswith("/members")):
            body = parse_body(event)
            name = str(body.get("name") or "").strip()
            email = str(body.get("email") or "").strip().lower()
            group = str(body.get("group") or "Member")
            if not name or not email or group not in VALID_GROUPS:
                return error_response(400, "BAD_REQUEST", "Name, valid email, and role group are required.")
            if not pool_id:
                logger.error("USER_POOL_ID is not configured for member invitations.")
                return error_response(500, "CONFIGURATION_ERROR", "Cognito user pool is not configured.")

            created = _cognito.admin_create_user(
                UserPoolId=pool_id,
                Username=email,
                UserAttributes=[
                    {"Name": "email", "Value": email},
                    {"Name": "email_verified", "Value": "true"},
                    {"Name": "name", "Value": name},
                    {"Name": "custom:societyId", "Value": soc_id},
                ],
                DesiredDeliveryMediums=["EMAIL"],
            )
            cognito_user = created.get("User") or {}
            cognito_username = str(cognito_user.get("Username") or email)
            attrs = {
                str(attr.get("Name")): str(attr.get("Value"))
                for attr in (cognito_user.get("Attributes") or [])
            }
            cognito_sub = attrs.get("sub")
            if not cognito_sub:
                fetched = _cognito.admin_get_user(UserPoolId=pool_id, Username=cognito_username)
                attrs = {
                    str(attr.get("Name")): str(attr.get("Value"))
                    for attr in (fetched.get("UserAttributes") or [])
                }
                cognito_sub = attrs.get("sub")
            if not cognito_sub:
                raise RuntimeError("Cognito did not return the new user's sub claim.")

            _cognito.admin_add_user_to_group(
                UserPoolId=pool_id, Username=cognito_username, GroupName=group
            )

            initials = "".join(part[0].upper() for part in name.split()[:2]) or "HV"
            member = {
                "PK": f"SOC#{soc_id}",
                "SK": f"USER#{cognito_sub}",
                "id": cognito_sub,
                "societyId": soc_id,
                "name": name,
                "email": email,
                "group": group,
                "societyRole": str(body.get("societyRole") or group),
                "avatarInitials": initials,
                "status": "invited",
            }
            get_table().put_item(Item=member)

            inv_id = new_id("inv")
            get_table().put_item(
                Item={
                    "PK": f"SOC#{soc_id}",
                    "SK": f"INV#{inv_id}",
                    "id": inv_id,
                    "societyId": soc_id,
                    "cognitoSub": cognito_sub,
                    "email": email,
                    "group": group,
                    "status": "invited",
                    "invitedBy": user.id,
                    "createdAt": now_iso(),
                }
            )
            write_audit(soc_id, user.id, "MEMBER_INVITED", f"Invited {name} ({email}) as {group}")
            return json_response(201, member)

        if method == "PUT" and member_id:
            body = parse_body(event)
            group = str(body.get("group") or "")
            if group not in VALID_GROUPS:
                return error_response(400, "BAD_REQUEST", "Invalid Cognito group.")

            users = query_all(f"SOC#{soc_id}", "USER#")
            target = next((item for item in users if item.get("id") == member_id), None)
            if not target:
                return error_response(404, "NOT_FOUND", "Member not found.")

            previous_group = target.get("group")
            if not pool_id or not target.get("email"):
                return error_response(500, "CONFIGURATION_ERROR", "Cognito member configuration is incomplete.")
            if previous_group in VALID_GROUPS:
                _cognito.admin_remove_user_from_group(
                    UserPoolId=pool_id, Username=target["email"], GroupName=previous_group
                )
            _cognito.admin_add_user_to_group(
                UserPoolId=pool_id, Username=target["email"], GroupName=group
            )

            updated = get_table().update_item(
                Key={"PK": target["PK"], "SK": target["SK"]},
                UpdateExpression="SET #gp = :g",
                ExpressionAttributeNames={"#gp": "group"},
                ExpressionAttributeValues={":g": group},
                ReturnValues="ALL_NEW",
            )["Attributes"]
            write_audit(
                soc_id,
                user.id,
                "MEMBER_ROLE_CHANGED",
                f"Changed {target['name']} from {previous_group} to {group}",
                None,
                previous_group,
                group,
            )
            return json_response(200, updated)

        if method == "DELETE" and member_id:
            users = query_all(f"SOC#{soc_id}", "USER#")
            target = next((item for item in users if item.get("id") == member_id), None)
            if not target:
                return error_response(404, "NOT_FOUND", "Member not found.")
            if pool_id and target.get("email"):
                _cognito.admin_disable_user(UserPoolId=pool_id, Username=target["email"])
            get_table().delete_item(Key={"PK": target["PK"], "SK": target["SK"]})
            write_audit(soc_id, user.id, "MEMBER_REMOVED", f"Removed {target['name']}")
            return json_response(200, {"ok": True})

        return error_response(400, "BAD_REQUEST", "Unsupported members route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except ClientError as err:
        code = str((err.response.get("Error") or {}).get("Code") or "")
        if code == "UsernameExistsException":
            return error_response(409, "USER_ALREADY_EXISTS", "A Cognito account already exists for this email address.")
        logger.exception("Cognito operation failed in members handler")
        return error_response(502, "COGNITO_ERROR", "Cognito could not complete the member operation.")
    except Exception:
        logger.exception("Unhandled error in members handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
