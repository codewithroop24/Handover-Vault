from __future__ import annotations

import logging
import re
from typing import Any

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
from src.lib.secret_scanner import SECRET_WARNING_MESSAGE, scan_fields

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
PHONE_RE = re.compile(r"^[+]?[\d\s().-]{7,20}$")


def _find_vendor(vendor_id: str, society_id: str) -> dict[str, Any] | None:
    return get_table().get_item(
        Key={"PK": f"SOC#{society_id}", "SK": f"VEN#{vendor_id}"}
    ).get("Item")


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        user = get_user_from_event(event)
    except UnauthorizedError as err:
        return error_response(401, "UNAUTHORIZED", str(err))

    method = get_http_method(event)
    path = get_http_path(event)
    params = event.get("pathParameters") or {}
    ho_id = params.get("id")
    vendor_id = params.get("vendorId") or params.get("id")
    soc_id = user.society_id

    try:
        # Link / Unlink vendor on a handover
        if ho_id and params.get("vendorId"):
            ho = find_handover_by_id(ho_id, society_id=soc_id)
            if not ho:
                return error_response(404, "NOT_FOUND", "Handover not found.")
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "vendor:link", ho):
                return error_response(403, "FORBIDDEN", "Cannot modify vendor links.")

            vid = str(params["vendorId"])
            linked = list(ho.get("linkedVendorIds") or [])
            if method == "POST":
                if not _find_vendor(vid, soc_id):
                    return error_response(404, "NOT_FOUND", "Vendor not found.")
                if vid not in linked:
                    linked.append(vid)
                action = "VENDOR_LINKED"
            elif method == "DELETE":
                linked = [x for x in linked if x != vid]
                action = "VENDOR_UNLINKED"
            else:
                return error_response(400, "BAD_REQUEST", "Unsupported method.")

            updated = get_table().update_item(
                Key={"PK": ho["PK"], "SK": ho["SK"]},
                UpdateExpression="SET linkedVendorIds = :v, updatedAt = :now",
                ExpressionAttributeValues={":v": linked, ":now": now_iso()},
                ReturnValues="ALL_NEW",
            )["Attributes"]
            write_audit(ho["societyId"], user.id, action, f"{action} {vid}", ho_id)
            return json_response(200, updated)

        # Vendor interaction history & logging
        if vendor_id and path.endswith("/history") and method == "GET":
            vendor = _find_vendor(vendor_id, soc_id)
            if not vendor:
                return error_response(404, "NOT_FOUND", "Vendor not found.")
            history = query_all(f"VEN#{vendor_id}", "INT#")
            history.sort(key=lambda i: str(i.get("date", "")), reverse=True)
            return json_response(200, {"vendor": vendor, "history": history})

        if vendor_id and path.endswith("/interactions") and method == "POST":
            if not can(user, "vendor:interact"):
                return error_response(403, "FORBIDDEN", "Not allowed to log vendor interactions.")
            vendor = _find_vendor(vendor_id, soc_id)
            if not vendor:
                return error_response(404, "NOT_FOUND", "Vendor not found.")
            body = parse_body(event)
            violations = scan_fields({"Summary": body.get("summary")})
            if violations:
                return error_response(422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations})
            summary = str(body.get("summary") or "").strip()
            if not summary:
                return error_response(400, "BAD_REQUEST", "Interaction summary is required.")
            iid = new_id("vint")
            date_val = str(body.get("date") or now_iso()[:10])
            entry = {
                "PK": f"VEN#{vendor_id}",
                "SK": f"INT#{date_val}#{iid}",
                "id": iid,
                "societyId": soc_id,
                "vendorId": vendor_id,
                "actorId": user.id,
                "type": str(body.get("type") or "Note"),
                "date": date_val,
                "summary": summary[:1000],
            }
            get_table().put_item(Item=entry)
            next_fu = body.get("nextFollowUp")
            get_table().update_item(
                Key={"PK": vendor["PK"], "SK": vendor["SK"]},
                UpdateExpression="SET lastEngaged = :le, nextFollowUp = :nfu",
                ExpressionAttributeValues={
                    ":le": date_val,
                    ":nfu": next_fu if next_fu is not None else vendor.get("nextFollowUp"),
                },
            )
            write_audit(soc_id, user.id, "VENDOR_INTERACTION_LOGGED", f"Logged {entry['type']} with {vendor['name']}")
            return json_response(201, entry)

        if method == "GET":
            vendors = query_all(f"SOC#{soc_id}", "VEN#")
            if path.endswith("/sponsors"):
                vendors = [v for v in vendors if v.get("type") == "Sponsor"]
            handovers = query_all(f"SOC#{soc_id}", "HO#")
            for v in vendors:
                v["linkedHandoverCount"] = sum(
                    1 for h in handovers if v["id"] in (h.get("linkedVendorIds") or [])
                )
            return json_response(200, {"items": vendors})

        if method in ("POST", "PUT"):
            if not can(user, "vendor:manage"):
                return error_response(403, "FORBIDDEN", "Not allowed to manage vendors.")
            body = parse_body(event)
            violations = scan_fields(
                {"Vendor Name": body.get("name"), "Vendor Notes": body.get("notes")}
            )
            if violations:
                return error_response(
                    422, "SECRET_DETECTED", SECRET_WARNING_MESSAGE, {"fields": violations}
                )
            email = str(body.get("email") or "").strip()
            phone = str(body.get("phone") or "").strip()
            if not EMAIL_RE.match(email) or not PHONE_RE.match(phone):
                return error_response(400, "BAD_REQUEST", "Invalid email or phone format.")

            if method == "PUT" and vendor_id:
                existing = _find_vendor(vendor_id, soc_id)
                if not existing:
                    return error_response(404, "NOT_FOUND", "Vendor not found.")
                updated = get_table().update_item(
                    Key={"PK": existing["PK"], "SK": existing["SK"]},
                    UpdateExpression=(
                        "SET #nm = :name, #tp = :type, contactPerson = :cp, "
                        "email = :email, phone = :phone, notes = :notes, "
                        "lastEngaged = :le, nextFollowUp = :nfu"
                    ),
                    ExpressionAttributeNames={"#nm": "name", "#tp": "type"},
                    ExpressionAttributeValues={
                        ":name": str(body.get("name") or existing["name"]).strip(),
                        ":type": str(body.get("type") or existing["type"]),
                        ":cp": str(body.get("contactPerson") or existing["contactPerson"]).strip(),
                        ":email": email,
                        ":phone": phone,
                        ":notes": str(body.get("notes") or ""),
                        ":le": str(body.get("lastEngaged") or existing["lastEngaged"]),
                        ":nfu": body.get("nextFollowUp"),
                    },
                    ReturnValues="ALL_NEW",
                )["Attributes"]
                write_audit(existing["societyId"], user.id, "VENDOR_UPDATED", f"Updated {updated['name']}")
                return json_response(200, updated)

            vid = new_id("ven")
            vtype = str(body.get("type") or "Vendor")
            vname = str(body.get("name") or "").strip()
            item = {
                "PK": f"SOC#{soc_id}",
                "SK": f"VEN#{vid}",
                "GSI1PK": f"SOC#{soc_id}#VENTYPE#{vtype}",
                "GSI1SK": vname,
                "id": vid,
                "societyId": soc_id,
                "name": vname,
                "type": vtype,
                "contactPerson": str(body.get("contactPerson") or "").strip(),
                "email": email,
                "phone": phone,
                "notes": str(body.get("notes") or ""),
                "lastEngaged": str(body.get("lastEngaged") or now_iso()[:10]),
                "nextFollowUp": body.get("nextFollowUp"),
            }
            get_table().put_item(Item=item)
            write_audit(soc_id, user.id, "VENDOR_CREATED", f"Added {vname}")
            return json_response(201, item)

        if method == "DELETE" and vendor_id:
            if not can(user, "vendor:manage"):
                return error_response(403, "FORBIDDEN", "Not allowed to delete vendors.")
            existing = _find_vendor(vendor_id, soc_id)
            if not existing:
                return error_response(404, "NOT_FOUND", "Vendor not found.")
            get_table().delete_item(Key={"PK": existing["PK"], "SK": existing["SK"]})
            write_audit(existing["societyId"], user.id, "VENDOR_DELETED", f"Deleted {existing['name']}")
            return json_response(200, {"ok": True})

        return error_response(400, "BAD_REQUEST", "Unsupported vendors route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in vendors handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
