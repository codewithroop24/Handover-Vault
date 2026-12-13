from __future__ import annotations

from typing import Any

from src.handlers.assistant import handler as assistant_handler


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    return assistant_handler(event, context)
