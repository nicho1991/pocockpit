#!/usr/bin/env python3
"""Scripted OpenAI-compatible mock model for the Pocockpit Retro UI proof.

The real Pocockpit app, pi runtime, worker, `retro` tool extension, handoff
writer, and renderer run unchanged. A user turn containing `RETRO-DEMO` makes
the scripted model call the real `retro` tool with a context note and three
ordered Retro Items. When the tool returns a `Retro sent back for redo.` result
the model issues the follow-up Retro call: it re-asks the remaining items with
the human's prior accepted fixes carried through `acceptedFix`, keeps skipped
items blank, drops one obsolete item, and re-presents every Retro Addition as
an ordinary Retro Item with finding and recommendation. After a Submitted,
Dismissed, or Stale result the model emits a short completion text. Every other
turn gets a plain-text reply.
"""

from __future__ import annotations

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DEMO_MARKER = "RETRO-DEMO"
REDO_PREFIX = "Retro sent back for redo."
FIRST_CONTEXT = "Retro UI live proof fixture context."
OBSOLETE_TITLE = "Mock obsolete item"
FIRST_ITEMS = [
    {
        "title": "Mock terminal palette",
        "finding": "Terminal palette drifts after a theme switch.",
        "recommendation": "Pin the terminal palette to theme tokens",
    },
    {
        "title": OBSOLETE_TITLE,
        "finding": "Placeholder finding that the redo makes obsolete.",
        "recommendation": "Drop this item on redo",
    },
    {
        "title": "Mock Retro flow docs",
        "finding": "The Retro flow is not documented.",
        "recommendation": "Add a short Retro flow note",
    },
]
FOLLOW_UP_CONTEXT = "Follow-up Retro after Submit & redo."
LOG_PATH: Path | None = None


def log(entry: dict) -> None:
    if LOG_PATH is None:
        return
    try:
        entry = dict(entry)
        entry["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        with LOG_PATH.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
    except OSError:
        pass


def text_of(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        return "\n".join(parts)
    return ""


def find_last_user_index(messages: list[dict]) -> int:
    for index in range(len(messages) - 1, -1, -1):
        if messages[index].get("role") == "user":
            return index
    return -1


def tool_results(messages: list[dict], start: int) -> list[tuple[str, str]]:
    """Return completed (tool name, result text) pairs after the last user turn."""
    names_by_id: dict[str, str] = {}
    results: list[tuple[str, str]] = []
    for message in messages[start + 1 :]:
        role = message.get("role")
        if role == "assistant":
            for call in message.get("tool_calls") or []:
                if isinstance(call, dict) and call.get("id"):
                    name = (call.get("function") or {}).get("name")
                    if isinstance(name, str):
                        names_by_id[call["id"]] = name
        elif role == "tool":
            call_id = str(message.get("tool_call_id"))
            results.append((names_by_id.get(call_id, "unknown"), text_of(message.get("content"))))
    return results


def parse_redo_result(text: str) -> tuple[dict[str, str], list[dict[str, str]]]:
    """Parse accepted fixes and Retro Additions out of a retroResultText redo message."""
    fixes: dict[str, str] = {}
    additions: list[dict[str, str]] = []
    current_title: str | None = None
    in_additions = False
    current_addition: dict[str, str] | None = None
    for raw_line in text.splitlines():
        line = raw_line.rstrip()
        if line.startswith("Retro Item "):
            in_additions = False
            current_title = line.split(": ", 1)[1].strip() if ": " in line else None
            continue
        if line.startswith("Accepted fix: ") and current_title is not None:
            value = line[len("Accepted fix: ") :].strip()
            if value and value != "Skipped":
                fixes[current_title] = value
            continue
        if line.strip() == "Retro Additions:":
            in_additions = True
            current_addition = None
            continue
        if line.startswith("Remarks:"):
            in_additions = False
            continue
        if in_additions:
            stripped = line.strip()
            if stripped.startswith("- "):
                current_addition = {"description": stripped[2:].strip()}
                additions.append(current_addition)
            elif stripped.startswith("Note: ") and current_addition is not None:
                current_addition["note"] = stripped[len("Note: ") :].strip()
    return fixes, additions


def addition_title(description: str) -> str:
    title = f"Investigate: {description}".strip()
    return title if len(title) <= 80 else f"{title[:77].rstrip()}..."


def follow_up_arguments(redo_text: str) -> dict:
    fixes, additions = parse_redo_result(redo_text)
    items: list[dict] = []
    for item in FIRST_ITEMS:
        if item["title"] == OBSOLETE_TITLE:
            continue
        entry = dict(item)
        fix = fixes.get(item["title"])
        if fix:
            entry["acceptedFix"] = fix
        items.append(entry)
    for addition in additions:
        description = addition["description"]
        note = addition.get("note", "")
        finding = f"Human Retro Addition: {description}"
        if note:
            finding = f"{finding} (note: {note})"
        items.append(
            {
                "title": addition_title(description),
                "finding": finding,
                "recommendation": "Investigate and propose a concrete fix",
            }
        )
    return {"context": FOLLOW_UP_CONTEXT, "items": items}


def decide(messages: list[dict]) -> dict:
    last_user = find_last_user_index(messages)
    if last_user < 0:
        return {"kind": "text", "text": "Mock model ready."}
    prompt = text_of(messages[last_user].get("content"))
    if DEMO_MARKER not in prompt:
        snippet = prompt.strip().splitlines()[0][:80] if prompt.strip() else "empty prompt"
        return {"kind": "text", "text": f"Mock model reply to: {snippet}"}
    results = tool_results(messages, last_user)
    retro = [text for name, text in results if name == "retro"]
    if not retro:
        return {
            "kind": "tool",
            "name": "retro",
            "callId": f"call_mock_retro_{last_user}_1",
            "arguments": {"context": FIRST_CONTEXT, "items": FIRST_ITEMS},
        }
    latest = retro[-1].strip()
    if latest.startswith(REDO_PREFIX) and len(retro) == 1:
        return {
            "kind": "tool",
            "name": "retro",
            "callId": f"call_mock_retro_{last_user}_2",
            "arguments": follow_up_arguments(latest),
        }
    if latest.startswith("Retro submitted."):
        return {
            "kind": "text",
            "text": "Mock model: Retro submitted, the Retro Handoff is ready for the fixing Session.",
        }
    if latest.startswith("Retro dismissed"):
        return {
            "kind": "text",
            "text": "Mock model: Retro dismissed, no handoff was written.",
        }
    if latest.startswith("Retro sent back for redo."):
        return {
            "kind": "text",
            "text": "Mock model: follow-up Retro sent back for redo.",
        }
    return {"kind": "text", "text": f"Mock model: Retro outcome noted ({latest.splitlines()[0][:60]})."}


def chunk_base(model: str, completion_id: str) -> dict:
    return {
        "id": completion_id,
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
    }


def stream_events(plan: dict, model: str) -> list[dict]:
    completion_id = f"chatcmpl-mock-{int(time.time() * 1000)}"
    base = chunk_base(model, completion_id)
    events: list[dict] = []
    if plan["kind"] == "tool":
        name = plan["name"]
        call_id = plan.get("callId") or f"call_mock_{name}"
        arguments = json.dumps(plan["arguments"])
        events.append(
            {
                **base,
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "role": "assistant",
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": call_id,
                                    "type": "function",
                                    "function": {"name": name, "arguments": arguments},
                                }
                            ],
                        },
                        "finish_reason": None,
                    }
                ],
            }
        )
        events.append(
            {**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}
        )
        return events
    text = plan["text"]
    events.append(
        {
            **base,
            "choices": [
                {"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}
            ],
        }
    )
    events.append({**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
    return events


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PocockpitRetroMock/1.0"

    def log_message(self, format: str, *args: object) -> None:
        return

    def send_json(self, status: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.rstrip("/").endswith("/models"):
            self.send_json(
                200,
                {
                    "object": "list",
                    "data": [
                        {"id": "mock-1", "object": "model", "owned_by": "pocockpit-mock"}
                    ],
                },
            )
            return
        self.send_json(404, {"error": {"message": "not found"}})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"error": {"message": "invalid JSON"}})
            return
        if not self.path.rstrip("/").endswith("chat/completions"):
            self.send_json(404, {"error": {"message": "not found"}})
            return
        model = str(body.get("model") or "mock-1")
        messages = body.get("messages") if isinstance(body.get("messages"), list) else []
        plan = decide(messages)
        log(
            {
                "path": self.path,
                "model": model,
                "stream": bool(body.get("stream")),
                "messageCount": len(messages),
                "roles": [m.get("role") for m in messages if isinstance(m, dict)],
                "toolNames": [
                    t.get("function", {}).get("name")
                    for t in body.get("tools") or []
                    if isinstance(t, dict)
                ],
                "plan": plan,
            }
        )
        if not body.get("stream"):
            if plan["kind"] == "tool":
                message = {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": plan.get("callId") or f"call_mock_{plan['name']}",
                            "type": "function",
                            "function": {
                                "name": plan["name"],
                                "arguments": json.dumps(plan["arguments"]),
                            },
                        }
                    ],
                }
                finish = "tool_calls"
            else:
                message = {"role": "assistant", "content": plan["text"]}
                finish = "stop"
            self.send_json(
                200,
                {
                    "id": f"chatcmpl-mock-{int(time.time() * 1000)}",
                    "object": "chat.completion",
                    "created": int(time.time()),
                    "model": model,
                    "choices": [{"index": 0, "message": message, "finish_reason": finish}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                },
            )
            return
        payload = b""
        for event in stream_events(plan, model):
            payload += f"data: {json.dumps(event)}\n\n".encode("utf-8")
        payload += b"data: [DONE]\n\n"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8898)
    parser.add_argument("--log", default="/tmp/pocockpit-r-mock-state/llm-log.jsonl")
    args = parser.parse_args()
    global LOG_PATH
    LOG_PATH = Path(args.log)
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    log({"event": "listening", "host": args.host, "port": args.port})
    print(f"mock LLM listening on http://{args.host}:{args.port}/v1", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
