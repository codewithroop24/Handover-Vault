from __future__ import annotations

import logging
import os
from typing import Any

from src.lib.bedrock import ask_with_bedrock, sanitize_excerpt, summarize_with_bedrock
from src.lib.chunker import chunk_text, tokenize
from src.lib.ddb import (
    find_handover_by_id,
    get_table,
    new_id,
    now_iso,
    query_all,
    write_audit,
)
from src.lib.rbac import can
from src.lib.secret_scanner import scan_text

logger = logging.getLogger(__name__)


def _collect_society_chunks(
    user: Any, handover_id: str | None = None
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    all_ho = query_all(f"SOC#{soc_id}", "HO#")
    authorized_ho = [h for h in all_ho if can(user, "handover:view", h)]
    if handover_id:
        authorized_ho = [h for h in authorized_ho if h.get("id") == handover_id]

    all_vendors = {
        v["id"]: v for v in query_all(f"SOC#{soc_id}", "VEN#") if not v.get("archived")
    }
    memory_sources = [
        m for m in query_all(f"SOC#{soc_id}", "MEM#") if not m.get("archived")
    ]

    candidate_chunks: list[dict[str, Any]] = []
    for ho in authorized_ho:
        hid = ho["id"]
        for ch in query_all(f"HO#{hid}", "CHUNK#"):
            txt = str(ch.get("text") or "")
            if txt and not scan_text(txt):
                candidate_chunks.append({**ch, "text": sanitize_excerpt(txt)})
        if ho.get("roleNotes") and not scan_text(ho["roleNotes"]):
            for ch in chunk_text(sanitize_excerpt(ho["roleNotes"]), f"[notes:{hid}]"):
                candidate_chunks.append(
                    {
                        "sourceRef": f"[notes:{hid}]",
                        "text": ch["text"],
                        "tokens": ch["tokens"],
                        "handoverId": hid,
                    }
                )
        for lesson in ho.get("lessons") or []:
            lid = lesson.get("id", "item")
            txt = f"{lesson.get('title', '')}: {lesson.get('body', '')}"
            if not scan_text(txt):
                candidate_chunks.append(
                    {
                        "sourceRef": f"[lesson:{lid}]",
                        "text": sanitize_excerpt(txt),
                        "tokens": tokenize(txt),
                        "handoverId": hid,
                    }
                )
        for vid in ho.get("linkedVendorIds") or []:
            v = all_vendors.get(vid)
            if v:
                txt = f"{v.get('name')} ({v.get('type')}): {v.get('contactPerson')}, {v.get('email')}. {v.get('notes', '')}"
                candidate_chunks.append(
                    {
                        "sourceRef": f"[vendor:{vid}]",
                        "text": sanitize_excerpt(txt),
                        "tokens": tokenize(txt),
                        "handoverId": hid,
                    }
                )

    if not handover_id:
        for mem in memory_sources:
            txt = f"{mem.get('title', '')} ({mem.get('category', '')}, {mem.get('academicYear', '')}): {mem.get('content', '')}"
            if not scan_text(txt):
                candidate_chunks.append(
                    {
                        "sourceRef": f"[memory:{mem['id']}]",
                        "text": sanitize_excerpt(txt),
                        "tokens": tokenize(txt),
                        "memoryId": mem["id"],
                    }
                )

    return candidate_chunks, {
        "handovers": authorized_ho,
        "vendors": list(all_vendors.values()),
        "memory_sources": memory_sources,
    }


def _score_chunks(question: str, chunks: list[dict[str, Any]], limit: int = 8) -> list[dict[str, Any]]:
    q_tokens = set(tokenize(question))
    if not q_tokens:
        return []
    scored: list[tuple[float, dict[str, Any]]] = []
    for ch in chunks:
        ch_tokens = set(ch.get("tokens") or tokenize(str(ch.get("text") or "")))
        overlap = len(q_tokens & ch_tokens)
        if overlap > 0:
            scored.append((float(overlap), ch))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [pair[1] for pair in scored[:limit]]


def _deterministic_fallback_answer(question: str, top_chunks: list[dict[str, Any]]) -> dict[str, Any]:
    if not top_chunks:
        return {
            "answer": "Insufficient evidence in accessible society records to answer this reliably.",
            "citations": [],
            "evidenceStatus": "Insufficient evidence",
            "confidence": "Low",
        }
    lines = ["Based on the matching society records:", ""]
    cids: list[str] = []
    for ch in top_chunks[:3]:
        ref = str(ch.get("sourceRef") or "")
        snippet = str(ch.get("text") or "").strip().replace("\n", " ")[:220]
        lines.append(f"- {snippet} {ref}")
        if ref and ref not in cids:
            cids.append(ref)
    return {
        "answer": "\n".join(lines),
        "citations": cids,
        "evidenceStatus": f"Grounded in {len(cids)} source(s)",
        "confidence": "High" if len(cids) >= 2 else "Medium",
    }


def ask_assistant(user: Any, body: dict[str, Any]) -> dict[str, Any]:
    question = str(body.get("question") or "").strip()[:500]
    if not question:
        raise ValueError("Question is required.")

    handover_id = body.get("handoverId")
    chunks, _ctx = _collect_society_chunks(user, handover_id=handover_id)
    top_chunks = _score_chunks(question, chunks, limit=8)

    if not top_chunks:
        result = _deterministic_fallback_answer(question, [])
    elif os.environ.get("BEDROCK_MODEL_ID"):
        try:
            br = ask_with_bedrock(question, top_chunks)
            cids = br["citations"]
            result = {
                "answer": br["answer"],
                "citations": cids,
                "evidenceStatus": (
                    f"Grounded in {len(cids)} source(s)"
                    if cids
                    else "Insufficient evidence"
                ),
                "confidence": "High" if len(cids) >= 2 else ("Medium" if cids else "Low"),
            }
        except Exception as err:
            logger.warning("Bedrock fallback triggered: %s", err)
            result = _deterministic_fallback_answer(question, top_chunks)
    else:
        result = _deterministic_fallback_answer(question, top_chunks)

    meta = [
        {
            "id": cid,
            "handoverId": next(
                (c.get("handoverId") for c in top_chunks if c.get("sourceRef") == cid),
                None,
            ),
            "memoryId": next(
                (c.get("memoryId") for c in top_chunks if c.get("sourceRef") == cid),
                None,
            ),
        }
        for cid in result["citations"]
    ]

    conv_id = str(body.get("conversationId") or "") or new_id("conv")
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    ts = now_iso()
    table = get_table()
    existing = table.get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CONV#{conv_id}"}).get("Item")
    messages = list(existing.get("messages") or []) if existing else []
    messages.append({"role": "user", "content": question, "timestamp": ts})
    messages.append(
        {
            "role": "assistant",
            "content": result["answer"],
            "citations": result["citations"],
            "citationMeta": meta,
            "evidenceStatus": result["evidenceStatus"],
            "confidence": result["confidence"],
            "question": question,
            "timestamp": ts,
        }
    )
    conv_item = {
        "PK": f"SOC#{soc_id}",
        "SK": f"CONV#{conv_id}",
        "id": conv_id,
        "societyId": soc_id,
        "userId": user.id,
        "title": (existing.get("title") if existing else question[:60]),
        "messages": messages[-30:],
        "updatedAt": ts,
    }
    table.put_item(Item=conv_item)

    return {
        **result,
        "citationMeta": meta,
        "conversationId": conv_id,
        "suggestedActions": ["Inspect cited sources in Memory Vault before finalizing decisions."],
    }


def summarise_handover(user: Any, handover_id: str) -> dict[str, Any]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    ho = find_handover_by_id(handover_id, society_id=soc_id)
    if not ho:
        raise KeyError("Handover not found.")
    if not can(user, "ai:use", ho):
        raise PermissionError("Not authorized to summarize this handover.")

    docs = [
        d
        for d in query_all(f"HO#{handover_id}", "DOC#")
        if not d.get("flaggedSecret") and d.get("extractedText")
    ]
    tasks = query_all(f"HO#{handover_id}", "TASK#")
    context = "\n".join(
        [
            f"Title: {ho.get('title')}",
            f"Role: {ho.get('societyRole')} ({ho.get('academicYear', '2025-26')})",
            f"Role Notes: {ho.get('roleNotes', '')}",
            "Lessons: " + "; ".join(l.get("title", "") for l in (ho.get("lessons") or [])),
            "Tasks: " + "; ".join(f"{t.get('title')} [{t.get('status')}]" for t in tasks),
            "Documents: " + "\n".join(d.get("extractedText", "")[:1200] for d in docs),
        ]
    )

    if os.environ.get("BEDROCK_MODEL_ID"):
        try:
            text = summarize_with_bedrock(context)
        except Exception:
            text = (
                f"Overview:\n{ho.get('title')} transfers {ho.get('societyRole')} responsibilities.\n\n"
                f"Day-1 priorities:\n- Review {len(docs)} documents and {len(tasks)} checklist tasks."
            )
    else:
        text = (
            f"Overview:\n{ho.get('title')} transfers {ho.get('societyRole')} responsibilities.\n\n"
            f"Day-1 priorities:\n- Review {len(docs)} documents and {len(tasks)} checklist tasks."
        )

    summary = {"text": text, "generatedAt": now_iso()}
    get_table().update_item(
        Key={"PK": ho["PK"], "SK": ho["SK"]},
        UpdateExpression="SET summary = :s",
        ExpressionAttributeValues={":s": summary},
    )
    return {"summary": summary}


def review_handover(user: Any, handover_id: str) -> dict[str, Any]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    ho = find_handover_by_id(handover_id, society_id=soc_id)
    if not ho:
        raise KeyError("Handover not found.")
    if not can(user, "handover:view", ho):
        raise PermissionError("Access denied.")

    docs = query_all(f"HO#{handover_id}", "DOC#")
    tasks = query_all(f"HO#{handover_id}", "TASK#")
    checks = [
        ("Role notes documented", bool(str(ho.get("roleNotes") or "").strip())),
        ("At least 1 non-secret document attached", any(not d.get("flaggedSecret") for d in docs)),
        ("Lessons learned recorded", len(ho.get("lessons") or []) > 0),
        ("Vendors or sponsors linked", len(ho.get("linkedVendorIds") or []) > 0),
        ("Actionable tasks assigned", len(tasks) > 0),
    ]
    passed = sum(1 for _, ok in checks if ok)
    score = round((passed / len(checks)) * 100)
    missing = [label for label, ok in checks if not ok]
    lines = [
        f"Handover Readiness Review ({score}%):",
        "",
        *(f"- {label}: {'Present' if ok else 'Missing'}" for label, ok in checks),
    ]
    return {
        "score": score,
        "missing": missing,
        "evidenceStatus": f"Evaluated {len(checks)} handover criteria",
        "answer": "\n".join(lines),
        "citations": [f"[notes:{handover_id}]"] if ho.get("roleNotes") else [],
        "suggestedActions": missing or ["Package meets readiness criteria."],
    }


def generate_checklist(user: Any, body: dict[str, Any]) -> dict[str, Any]:
    role = str(body.get("role") or "Officer").strip()
    event_name = str(body.get("event") or "Annual Operations").strip()
    chunks, _ = _collect_society_chunks(user)
    matched = _score_chunks(f"{role} {event_name}", chunks, limit=5)

    items = [
        {
            "title": f"Verify institutional records for {c.get('sourceRef')}",
            "description": str(c.get("text") or "")[:160],
            "priority": "high",
            "isRecommendation": False,
            "citation": c.get("sourceRef"),
            "status": "todo",
        }
        for c in matched[:4]
    ]
    if not items:
        items.append(
            {
                "title": f"Confirm recurring deadlines and budget template for {role}",
                "description": "Recommendation when prior archived evidence is limited.",
                "priority": "medium",
                "isRecommendation": True,
                "citation": None,
                "status": "todo",
            }
        )
    return {
        "title": f"{role} — {event_name} Checklist",
        "role": role,
        "event": event_name,
        "evidenceStatus": f"{sum(1 for i in items if not i['isRecommendation'])} evidence-backed item(s)",
        "items": items,
    }


def generate_event_plan(user: Any, body: dict[str, Any]) -> dict[str, Any]:
    event_name = str(body.get("eventName") or "Society Event").strip()
    chunks, _ = _collect_society_chunks(user)
    matched = _score_chunks(event_name, chunks, limit=5)
    cids = [str(c.get("sourceRef")) for c in matched if c.get("sourceRef")]
    lines = [
        f"Event Plan Draft: {event_name}",
        "",
        "Evidence from past society records:",
        *([f"- {str(c.get('text'))[:180]} {c.get('sourceRef')}" for c in matched] or ["- No prior matching records found."]),
    ]
    return {
        "answer": "\n".join(lines),
        "citations": cids,
        "evidenceStatus": f"Grounded in {len(cids)} source(s)" if cids else "Insufficient evidence",
        "confidence": "High" if len(cids) >= 2 else "Low",
    }


def vendor_insights(user: Any) -> dict[str, Any]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    vendors = query_all(f"SOC#{soc_id}", "VEN#")
    lines = [f"Vendor & Sponsor Summary ({len(vendors)} contacts):", ""]
    cids = []
    for v in vendors[:8]:
        cids.append(f"[vendor:{v['id']}]")
        fu = f" · Follow-up {v['nextFollowUp']}" if v.get("nextFollowUp") else ""
        lines.append(f"- {v.get('name')} ({v.get('type')}){fu} [vendor:{v['id']}]")
    return {
        "answer": "\n".join(lines),
        "citations": cids,
        "evidenceStatus": f"Grounded in {len(cids)} vendor record(s)",
    }


def draft_vendor_message(user: Any, body: dict[str, Any]) -> dict[str, Any]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    vid = str(body.get("vendorId") or "")
    vendor = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"VEN#{vid}"}).get("Item")
    if not vendor:
        raise KeyError("Vendor not found.")
    goal = str(body.get("goal") or "Follow up on upcoming engagement").strip()
    subject = f"{vendor['name']} — {goal[:60]}"
    msg_body = (
        f"Hi {vendor.get('contactPerson', 'Partner')},\n\n"
        f"We are reaching out regarding {goal}. Based on our society records "
        f"(last engaged {vendor.get('lastEngaged', 'recently')}), we would love to confirm next steps.\n\n"
        f"Best regards,\n{user.name}"
    )
    return {
        "subject": subject,
        "body": msg_body,
        "citations": [f"[vendor:{vid}]"],
        "requiresHumanReview": True,
    }


def record_feedback(user: Any, body: dict[str, Any]) -> dict[str, Any]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    fb_id = new_id("fb")
    item = {
        "PK": f"SOC#{soc_id}",
        "SK": f"FB#{fb_id}",
        "id": fb_id,
        "societyId": soc_id,
        "userId": user.id,
        "conversationId": body.get("conversationId"),
        "rating": str(body.get("rating") or "useful"),
        "question": str(body.get("question") or "")[:300],
        "createdAt": now_iso(),
    }
    get_table().put_item(Item=item)
    write_audit(soc_id, user.id, "ASSISTANT_FEEDBACK", f"Rated assistant response {item['rating']}")
    return item


def list_conversations(user: Any) -> list[dict[str, Any]]:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    rows = query_all(f"SOC#{soc_id}", "CONV#")
    mine = [r for r in rows if r.get("userId") == user.id]
    mine.sort(key=lambda r: str(r.get("updatedAt", "")), reverse=True)
    return mine


def get_conversation(user: Any, conv_id: str) -> dict[str, Any] | None:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    item = get_table().get_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CONV#{conv_id}"}).get("Item")
    if item and item.get("userId") != user.id and not can(user, "audit:view"):
        return None
    return item


def delete_conversation(user: Any, conv_id: str) -> bool:
    soc_id = str(getattr(user, "society_id", None) or "soc-tech")
    item = get_conversation(user, conv_id)
    if not item:
        return False
    get_table().delete_item(Key={"PK": f"SOC#{soc_id}", "SK": f"CONV#{conv_id}"})
    return True
