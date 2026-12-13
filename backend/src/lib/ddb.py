from __future__ import annotations

import os
import re
import uuid
from datetime import datetime, timezone
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

_dynamodb = boto3.resource("dynamodb")
KNOWN_SOCIETIES = ("soc-tech", "soc-cult", "soc-robotics")


def get_table():
    return _dynamodb.Table(os.environ["TABLE_NAME"])


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


def sanitize_filename(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", name or "file")
    cleaned = re.sub(r"_+", "_", cleaned)
    return cleaned[:120]


def query_all(pk: str, sk_prefix: str | None = None) -> list[dict[str, Any]]:
    table = get_table()
    expr = Key("PK").eq(pk)
    if sk_prefix:
        expr = expr & Key("SK").begins_with(sk_prefix)

    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"KeyConditionExpression": expr}
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key
    return items


def query_societies_prefix(
    societies: list[str], sk_prefix: str
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for soc_id in societies:
        results.extend(query_all(f"SOC#{soc_id}", sk_prefix))
    return results


def find_handover_by_id(
    handover_id: str, society_id: str | None = None
) -> dict[str, Any] | None:
    candidates = [society_id] if society_id else list(KNOWN_SOCIETIES)
    for soc_id in candidates:
        if not soc_id:
            continue
        resp = get_table().get_item(
            Key={"PK": f"SOC#{soc_id}", "SK": f"HO#{handover_id}"}
        )
        item = resp.get("Item")
        if item:
            return item
    return None


def write_audit(
    society_id: str,
    actor_id: str,
    action: str,
    detail: str,
    handover_id: str | None = None,
    from_status: str | None = None,
    to_status: str | None = None,
) -> dict[str, Any]:
    ts = now_iso()
    aud_id = new_id("aud")
    item: dict[str, Any] = {
        "PK": f"SOC#{society_id}",
        "SK": f"AUD#{ts}#{aud_id}",
        "id": aud_id,
        "societyId": society_id,
        "handoverId": handover_id,
        "actorId": actor_id,
        "action": action,
        "fromStatus": from_status,
        "toStatus": to_status,
        "timestamp": ts,
        "detail": detail,
    }
    if handover_id:
        item["GSI1PK"] = f"HO#{handover_id}"
        item["GSI1SK"] = f"AUD#{ts}"
    get_table().put_item(Item=item)
    return item
