#!/usr/bin/env python3
"""Deterministic OpenAI-compatible mock model for the Project TLDR live proof.

Runs inside the KDE Sandbox. The real Pocockpit main Session worker and the real
Project TLDR writer utilityProcess both call pi, whose scratch agent dir
(PI_CODING_AGENT_DIR) routes provider `mock` to this server.

Main Session turns:
  - prompt containing `TLDR-UPDATE` -> one real `refresh_project_tldr` tool call
    with a brief, then a final text reply (real material-change turn).
  - otherwise -> a plain reply (no refresh tool call: non-material turn).

Project TLDR writer prompt (pi session with no tools, user text starts
"Write one plain present-tense paragraph for the Project TLDR"):
  - reads control.json in STATE_DIR: {"writer": "ok"|"fail", "writerDelaySeconds": n}
  - ok   -> returns one plain paragraph per Project name (validated by the app)
  - fail -> returns "TL;DR: ..." which the app validator rejects (failed attempt)
  - delay -> sleeps before responding so the Updating TLDR... state stays visible
"""
from __future__ import annotations

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

STATE_DIR = Path("/tmp/pocockpit-tldr-state")
CONTROL = STATE_DIR / "control.json"
LOG = STATE_DIR / "llm-log.jsonl"
UPDATE_MARKER = "TLDR-UPDATE"
REFRESH_TOOL = "refresh_project_tldr"
WRITER_PREFIX = "Write one plain present-tense paragraph for the Project TLDR"

PARAGRAPHS = {
    "Payout reconciliation": (
        "Payout reconciliation matches Stripe payouts against the internal ledger and flags "
        "unmatched rows. The matching report is ready for review and the first live payout run is next."
    ),
    "Ledger migration": (
        "Ledger migration moves settlement entries onto the new posting engine. Backfill "
        "validation runs on staged data and the cutover checklist is next."
    ),
}
DEFAULT_PARAGRAPH = (
    "The Project tracks one objective and its current working state. The next step is the "
    "review of the current change and the open questions behind it."
)
FAIL_TEXT = "TL;DR: mock writer failure returned for the failed-attempt proof."


def log(entry: dict) -> None:
    entry = dict(entry)
    entry["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        with LOG.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
    except OSError:
        pass


def control() -> dict:
    try:
        return json.loads(CONTROL.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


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


def last_user(messages: list[dict]) -> tuple[int, str]:
    for index in range(len(messages) - 1, -1, -1):
        if messages[index].get("role") == "user":
            return index, text_of(messages[index].get("content"))
    return -1, ""


def tool_names_completed(messages: list[dict], start: int) -> list[str]:
    names_by_id: dict[str, str] = {}
    completed: list[str] = []
    for message in messages[start + 1 :]:
        role = message.get("role")
        if role == "assistant":
            for call in message.get("tool_calls") or []:
                if isinstance(call, dict) and call.get("id"):
                    name = (call.get("function") or {}).get("name")
                    if isinstance(name, str):
                        names_by_id[call["id"]] = name
        elif role == "tool":
            completed.append(names_by_id.get(str(message.get("tool_call_id")), "unknown"))
    return completed


def project_name(prompt: str) -> str:
    for line in prompt.splitlines():
        if line.startswith("Project name:"):
            return line.split(":", 1)[1].strip()
    return ""


def decide(messages: list[dict]) -> tuple[dict, str, float]:
    """Return (plan, kind, delaySeconds)."""
    if not messages:
        return {"kind": "text", "text": "Mock model ready."}, "empty", 0.0
    index, prompt = last_user(messages)
    if index < 0:
        return {"kind": "text", "text": "Mock model ready."}, "empty", 0.0
    if prompt.lstrip().startswith(WRITER_PREFIX):
        cfg = control()
        kind = "writer"
        delay = float(cfg.get("writerDelaySeconds", 0) or 0)
        if cfg.get("writer", "ok") == "fail":
            plan = {"kind": "text", "text": FAIL_TEXT}
        else:
            name = project_name(prompt)
            plan = {"kind": "text", "text": PARAGRAPHS.get(name, DEFAULT_PARAGRAPH)}
        return plan, kind, delay
    completed = tool_names_completed(messages, index)
    if UPDATE_MARKER in prompt and REFRESH_TOOL not in completed:
        return (
            {
                "kind": "tool",
                "name": REFRESH_TOOL,
                "arguments": {"brief": "Session reported a material change to the Project state."},
            },
            "main-tool",
            0.0,
        )
    if completed:
        text = "Recorded the Project change; the TLDR writer runs in the background."
    else:
        text = "Acknowledged; this turn reported no material change."
    return {"kind": "text", "text": text}, "main-text", 0.0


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
    if plan["kind"] == "tool":
        name = plan["name"]
        arguments = json.dumps(plan["arguments"])
        return [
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
                                    "id": f"call_mock_{name}",
                                    "type": "function",
                                    "function": {"name": name, "arguments": arguments},
                                }
                            ],
                        },
                        "finish_reason": None,
                    }
                ],
            },
            {**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]},
        ]
    return [
        {
            **base,
            "choices": [
                {
                    "index": 0,
                    "delta": {"role": "assistant", "content": plan["text"]},
                    "finish_reason": None,
                }
            ],
        },
        {**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
    ]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PocockpitTldrMockLLM/1.0"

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
                {"object": "list", "data": [{"id": "mock-1", "object": "model", "owned_by": "pocockpit-mock"}]},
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
        plan, kind, delay = decide(messages)
        started = time.time()
        if delay > 0:
            time.sleep(delay)
        log(
            {
                "kind": kind,
                "path": self.path,
                "model": model,
                "stream": bool(body.get("stream")),
                "messageCount": len(messages),
                "toolNames": [
                    (t.get("function") or {}).get("name")
                    for t in body.get("tools") or []
                    if isinstance(t, dict)
                ],
                "promptHead": (last_user(messages)[1].strip().splitlines() or [""])[0][:90],
                "plan": plan,
                "delaySeconds": delay,
                "elapsedSeconds": round(time.time() - started, 2),
            }
        )
        if not body.get("stream"):
            if plan["kind"] == "tool":
                message = {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": f"call_mock_{plan['name']}",
                            "type": "function",
                            "function": {"name": plan["name"], "arguments": json.dumps(plan["arguments"])},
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
    parser.add_argument("--port", type=int, default=8898)
    args = parser.parse_args()
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
