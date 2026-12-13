from __future__ import annotations

import re
from typing import Any

SECRET_WARNING_MESSAGE = (
    "Secrets must never be stored here. Use a dedicated secrets manager."
)

_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "Credential assignment (password/pin/secret/token/api key)",
        re.compile(
            r"\b(?:password|passwd|pwd|pin|secret|api[_\s-]?key|token)\s*[:=]\s*[^\s,;]{2,}",
            re.IGNORECASE,
        ),
    ),
    (
        "AWS Access Key ID",
        re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    ),
    (
        "API key prefix (sk- / AIza)",
        re.compile(r"\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,})\b"),
    ),
    (
        "16-digit card-like number",
        re.compile(r"\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b"),
    ),
    (
        "Banking or ATM PIN",
        re.compile(
            r"(?:\b(?:bank|atm)\b[^.\n]{0,40}\b\d{4,6}\b|\b\d{4,6}\b[^.\n]{0,40}\b(?:bank|atm)\b)",
            re.IGNORECASE,
        ),
    ),
    (
        "Private key block header",
        re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    ),
]


def scan_text(text: str | None) -> list[str]:
    if not text or not isinstance(text, str):
        return []
    matches: list[str] = []
    for label, pattern in _PATTERNS:
        if pattern.search(text):
            matches.append(label)
    return matches


def scan_fields(fields_map: dict[str, str | None]) -> list[dict[str, Any]]:
    violations: list[dict[str, Any]] = []
    for field_name, val in fields_map.items():
        if not val:
            continue
        types = scan_text(str(val))
        if types:
            violations.append({"field": field_name, "types": types})
    return violations


def scan_handover_payload(payload: dict[str, Any]) -> list[dict[str, Any]]:
    fields: dict[str, str | None] = {
        "Title": payload.get("title"),
        "Role Notes": payload.get("roleNotes"),
    }
    lessons = payload.get("lessons") or []
    if isinstance(lessons, list):
        for idx, lesson in enumerate(lessons):
            if isinstance(lesson, dict):
                fields[f"Lesson {idx + 1} Title"] = lesson.get("title")
                fields[f"Lesson {idx + 1} Body"] = lesson.get("body")
    return scan_fields(fields)
