from __future__ import annotations

import json
import logging
import os
from typing import Any

from src.lib.auth import UnauthorizedError, get_http_method, get_http_path, get_user_from_event
from src.lib.chunker import chunk_text
from src.lib.ddb import (
    find_handover_by_id,
    get_table,
    new_id,
    now_iso,
    query_all,
    sanitize_filename,
    write_audit,
)
from src.lib.rbac import can
from src.lib.responses import error_response, json_response, parse_body
from src.lib.s3 import (
    build_object_key,
    create_presigned_get,
    create_presigned_put,
    delete_object,
)
from src.lib.secret_scanner import scan_text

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
    body_peek = {}
    if method == "POST" and ("/uploads/" in path):
        try:
            body_peek = parse_body(event)
        except ValueError as err:
            return error_response(400, "BAD_REQUEST", str(err))

    ho_id = params.get("id") or str(body_peek.get("handoverId") or "")
    doc_id = params.get("docId") or body_peek.get("docId") or body_peek.get("documentId")

    ho = find_handover_by_id(ho_id, society_id=user.society_id)
    if not ho:
        return error_response(404, "NOT_FOUND", "Handover not found.")

    try:
        if method == "POST" and (not doc_id or path.endswith("/uploads/presign")):
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "document:upload", ho):
                return error_response(403, "FORBIDDEN", "Not allowed to upload documents.")

            body = body_peek or parse_body(event)
            name = str(body.get("name") or "").strip()
            mime = str(body.get("mimeType") or "application/octet-stream")
            size = int(body.get("size") or 0)
            category = str(body.get("category") or "Other")
            if not name or size > 5 * 1024 * 1024:
                return error_response(400, "BAD_REQUEST", "Invalid document name or size > 5 MB.")

            did = new_id("doc")
            key = build_object_key(
                ho["societyId"],
                sanitize_filename(ho.get("societyRole", "role")),
                ho_id,
                did,
                sanitize_filename(name),
            )
            doc_item = {
                "PK": f"HO#{ho_id}",
                "SK": f"DOC#{did}",
                "id": did,
                "societyId": ho["societyId"],
                "handoverId": ho_id,
                "name": name,
                "mimeType": mime,
                "size": size,
                "category": category,
                "s3Key": key,
                "extractedText": None,
                "aiIndexed": False,
                "flaggedSecret": False,
                "uploadedBy": user.id,
                "uploadedAt": now_iso(),
            }
            # Create the signed URL before writing metadata so a signing failure
            # cannot leave an orphan DynamoDB document record.
            upload_url = create_presigned_put(key, mime, expires_in=300)
            upload_headers = {"Content-Type": mime}
            kms_key_id = os.environ.get("KMS_KEY_ID")
            if kms_key_id:
                upload_headers["x-amz-server-side-encryption"] = "aws:kms"
                upload_headers["x-amz-server-side-encryption-aws-kms-key-id"] = kms_key_id
            get_table().put_item(Item=doc_item)
            return json_response(201, {
                "uploadUrl": upload_url,
                "uploadHeaders": upload_headers,
                "document": doc_item,
            })

        if method == "POST" and doc_id and (path.endswith("/confirm") or path.endswith("/uploads/complete")):
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "document:upload", ho):
                return error_response(403, "FORBIDDEN", "Forbidden.")
            resp = get_table().get_item(Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"})
            doc = resp.get("Item")
            if not doc:
                return error_response(404, "NOT_FOUND", "Document not found.")

            body = body_peek or parse_body(event)
            extracted = body.get("extractedText")
            normalized_text = extracted[:200000] if isinstance(extracted, str) and extracted.strip() else None
            is_text = normalized_text is not None
            flagged = bool(scan_text(normalized_text)) if is_text else False
            ai_indexed = is_text and not flagged

            updated = get_table().update_item(
                Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"},
                UpdateExpression="SET extractedText = :txt, aiIndexed = :idx, flaggedSecret = :flag",
                ExpressionAttributeValues={
                    ":txt": normalized_text if is_text else None,
                    ":idx": ai_indexed,
                    ":flag": flagged,
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]

            if ai_indexed and extracted:
                for ch in chunk_text(normalized_text, f"[doc:{doc['name']}]"):
                    get_table().put_item(
                        Item={
                            "PK": f"HO#{ho_id}",
                            "SK": f"CHUNK#{doc_id}#{ch['index']}",
                            "sourceRef": f"[doc:{doc['name']}#{ch['index'] + 1}]",
                            "text": ch["text"],
                            "tokens": ch["tokens"],
                            "handoverId": ho_id,
                        }
                    )

            action = "DOCUMENT_FLAGGED_SECRET" if flagged else "DOCUMENT_UPLOADED"
            write_audit(
                ho["societyId"],
                user.id,
                action,
                f"Uploaded {doc['name']}" + (" (flagged secret)" if flagged else ""),
                ho_id,
            )
            logger.info(json.dumps({"action": action, "docId": doc_id, "flagged": flagged}))
            return json_response(200, updated)

        if method == "GET" and doc_id and path.endswith("/download"):
            if not can(user, "handover:view", ho):
                return error_response(403, "FORBIDDEN", "Access denied.")
            doc = get_table().get_item(Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"}).get("Item")
            if not doc:
                return error_response(404, "NOT_FOUND", "Document not found.")
            url = create_presigned_get(doc["s3Key"], expires_in=300)
            return json_response(200, {"url": url, "name": doc["name"]})

        if method == "GET" and doc_id and path.endswith("/text"):
            if not can(user, "handover:view", ho):
                return error_response(403, "FORBIDDEN", "Access denied.")
            doc = get_table().get_item(Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"}).get("Item")
            if not doc:
                return error_response(404, "NOT_FOUND", "Document not found.")
            return json_response(
                200,
                {
                    "id": doc["id"],
                    "name": doc["name"],
                    "category": doc["category"],
                    "flaggedSecret": doc.get("flaggedSecret", False),
                    "aiIndexed": doc.get("aiIndexed", False),
                    "text": doc.get("extractedText"),
                },
            )

        if method == "DELETE" and doc_id:
            if ho.get("locked"):
                return error_response(409, "LOCKED", "Handover is locked.")
            if not can(user, "document:delete", ho):
                return error_response(403, "FORBIDDEN", "Cannot delete document.")
            doc = get_table().get_item(Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"}).get("Item")
            if not doc:
                return error_response(404, "NOT_FOUND", "Document not found.")
            get_table().delete_item(Key={"PK": f"HO#{ho_id}", "SK": f"DOC#{doc_id}"})
            for ch in query_all(f"HO#{ho_id}", f"CHUNK#{doc_id}#"):
                get_table().delete_item(Key={"PK": ch["PK"], "SK": ch["SK"]})
            delete_object(doc["s3Key"])
            write_audit(ho["societyId"], user.id, "DOCUMENT_DELETED", f"Deleted {doc['name']}", ho_id)
            return json_response(200, {"ok": True})

        return error_response(400, "BAD_REQUEST", "Unsupported documents route.")
    except ValueError as err:
        return error_response(400, "BAD_REQUEST", str(err))
    except Exception:
        logger.exception("Unhandled error in documents handler")
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
