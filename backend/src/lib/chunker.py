from __future__ import annotations

import re
from typing import TypedDict

STOP_WORDS = frozenset(
    {
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
        "have", "has", "had", "not", "but", "you", "your", "our", "all", "can",
        "will", "into", "about", "what", "who", "when", "where", "how", "last",
        "year", "per", "its", "they", "their", "been", "also", "each", "only",
    }
)


class TextChunk(TypedDict):
    index: int
    text: str
    tokens: list[str]
    sourceRef: str


def tokenize(text: str | None) -> list[str]:
    if not text:
        return []
    raw = re.findall(r"[a-z0-9]{2,}", text.lower())
    seen: list[str] = []
    seen_set: set[str] = set()
    for tok in raw:
        if tok not in STOP_WORDS and tok not in seen_set:
            seen_set.add(tok)
            seen.append(tok)
    return seen


def chunk_text(
    text: str | None, source_ref: str, max_len: int = 800
) -> list[TextChunk]:
    clean = (text or "").strip()
    if not clean:
        return []

    chunks: list[TextChunk] = []
    cursor = 0
    index = 0
    length = len(clean)

    while cursor < length:
        end = min(cursor + max_len, length)
        if end < length:
            last_break = max(
                clean.rfind("\n", cursor, end),
                clean.rfind(". ", cursor, end),
                clean.rfind(" ", cursor, end),
            )
            if last_break > cursor + int(max_len * 0.4):
                end = last_break + 1

        piece = clean[cursor:end].strip()
        if piece:
            chunks.append(
                {
                    "index": index,
                    "text": piece,
                    "tokens": tokenize(piece),
                    "sourceRef": source_ref,
                }
            )
            index += 1
        if end >= length:
            break
        cursor = end

    return chunks
