"""Pure helpers for the Sandbox AT-SPI accessibility tree observation path.

Nothing here talks to AT-SPI, D-Bus, or KWin: the tree walk is fed through a
small duck-typed source so the formatting, bounds handling, filtering, and
truncation rules can be unit tested without a live bus.
"""

from __future__ import annotations

import json
from typing import Any, Callable, Iterable

MAX_NAME_CHARS = 120
MAX_TEXT_CHARS = 120
MAX_NODES_PER_WINDOW = 300
MAX_PAYLOAD_BYTES = 16384
# pyatspi DESKTOP_COORDS measured in this Nested Desktop: window-content-relative
# (0,0 at the window's content top-left), not screen. The payload pairs bounds
# with KWin's screen rect so callers can map to click coordinates.
COORDINATE_ORIGIN = "window"


def clip_text(value: Any, limit: int) -> str:
    """Collapse whitespace and clip to ``limit`` characters with an ellipsis."""
    if not isinstance(value, str):
        return ""
    collapsed = " ".join(value.split())
    if limit <= 0:
        return ""
    if len(collapsed) <= limit:
        return collapsed
    if limit == 1:
        return "…"
    return collapsed[: limit - 1].rstrip() + "…"


def rect_record(x: Any, y: Any, width: Any, height: Any) -> dict | None:
    """Return a rect dict, or None when the extents are missing or zero."""
    values = (x, y, width, height)
    if not all(isinstance(v, int) and not isinstance(v, bool) for v in values):
        return None
    if width <= 0 or height <= 0:
        return None
    return {"x": x, "y": y, "width": width, "height": height}


def matches_window(app: str, title: str, substring: str | None) -> bool:
    """Case-insensitive app-name/window-title substring filter."""
    if not substring:
        return True
    needle = substring.casefold()
    return needle in str(app).casefold() or needle in str(title).casefold()


def filter_windows(windows: Iterable[dict], substring: str | None) -> list[dict]:
    if not substring:
        return list(windows)
    return [
        window
        for window in windows
        if matches_window(window.get("app", ""), window.get("title", ""), substring)
    ]


def collect_nodes(
    root: Any,
    children: Callable[[Any], Iterable[Any]],
    role: Callable[[Any], str],
    name: Callable[[Any], str],
    text: Callable[[Any], str],
    rect: Callable[[Any], tuple[int, int, int, int] | None],
    *,
    max_nodes: int = MAX_NODES_PER_WINDOW,
) -> tuple[list[dict], bool]:
    """Depth-first pre-order walk of ``root``'s descendants.

    Returns ``(nodes, truncated)``. Nodes keep document order; a node is kept
    even when it carries no name or bounds, and bounds are omitted when the
    source reports zero or unavailable extents.
    """
    nodes: list[dict] = []
    truncated = False
    stack = list(reversed(list(children(root))))
    while stack:
        node = stack.pop()
        if len(nodes) >= max_nodes:
            truncated = True
            break
        record: dict = {
            "role": clip_text(role(node), MAX_NAME_CHARS),
            "name": clip_text(name(node), MAX_NAME_CHARS),
        }
        value = clip_text(text(node), MAX_TEXT_CHARS)
        if value:
            record["text"] = value
        extents = rect(node)
        if extents is not None:
            bounds = rect_record(*extents)
            if bounds is not None:
                record.update(bounds)
        nodes.append(record)
        stack.extend(reversed(list(children(node))))
    return nodes, truncated


def encode_payload(payload: dict) -> str:
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False)


def payload_size(payload: dict) -> int:
    return len(encode_payload(payload).encode("utf-8"))


def fit_bytes(payload: dict, max_bytes: int) -> dict:
    """Drop trailing nodes/windows until the encoded payload fits the budget."""
    if payload_size(payload) <= max_bytes:
        return payload
    windows = [
        dict(window, nodes=list(window.get("nodes", [])))
        for window in payload.get("windows", [])
    ]
    result = dict(payload, windows=windows, truncated=True)
    while windows:
        last = windows[-1]
        if last["nodes"]:
            last["nodes"].pop()
        else:
            windows.pop()
        if payload_size(result) <= max_bytes:
            break
    return result


def build_payload(
    windows: Iterable[dict],
    *,
    max_nodes: int = MAX_NODES_PER_WINDOW,
    max_bytes: int = MAX_PAYLOAD_BYTES,
    truncated: bool = False,
) -> dict:
    """Assemble the compact JSON payload printed by the a11y helper."""
    entries: list[dict] = []
    cut = truncated
    for window in windows:
        nodes = list(window.get("nodes", []))
        if len(nodes) > max_nodes:
            nodes = nodes[:max_nodes]
            cut = True
        entry: dict = {
            "app": str(window.get("app", "")),
            "title": str(window.get("title", "")),
        }
        pid = window.get("pid")
        if isinstance(pid, int) and not isinstance(pid, bool) and pid > 0:
            entry["pid"] = pid
        for key in ("rect", "screen"):
            value = window.get(key)
            if isinstance(value, dict):
                entry[key] = value
        entry["nodes"] = nodes
        entries.append(entry)
    payload: dict = {
        "origin": COORDINATE_ORIGIN,
        "windows": entries,
        "truncated": cut,
    }
    return fit_bytes(payload, max_bytes)
