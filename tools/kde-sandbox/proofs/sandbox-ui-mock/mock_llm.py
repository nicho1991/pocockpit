#!/usr/bin/env python3
"""Scripted OpenAI-compatible mock model for the Pocockpit Sandbox proof.

Pocockpit talks to real pi (`@earendil-works/pi-coding-agent`) inside the staged
app. `PI_CODING_AGENT_DIR` points at a scratch agent dir whose `models.json`
routes provider `mock` to this local server. The model is deterministic: for a
user turn containing the marker `SANDBOX-DEMO` it streams real tool calls in
order (`sandbox_status`, `sandbox_screenshot`, `present_artifact`), then a final
summary; every other turn gets a short plain-text reply.

Only the Python standard library is used so it runs inside the KDE Sandbox.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DEMO_MARKER = "SANDBOX-DEMO"
SCRIPT_SEQUENCE = ["sandbox_status", "sandbox_screenshot", "present_artifact"]
HOST_PATH_RE = re.compile(r"host path:\s*(\S+)")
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


def tool_progress(messages: list[dict], start: int) -> tuple[list[str], str]:
    names_by_id: dict[str, str] = {}
    completed: list[str] = []
    tool_texts: list[str] = []
    for message in messages[start + 1 :]:
        role = message.get("role")
        if role == "assistant":
            for call in message.get("tool_calls") or []:
                if isinstance(call, dict) and call.get("id"):
                    name = (call.get("function") or {}).get("name")
                    if isinstance(name, str):
                        names_by_id[call["id"]] = name
        elif role == "tool":
            tool_texts.append(text_of(message.get("content")))
            completed.append(names_by_id.get(str(message.get("tool_call_id")), "unknown"))
    return completed, "\n".join(tool_texts)


def decide(messages: list[dict]) -> dict:
    last_user = find_last_user_index(messages)
    if last_user < 0:
        return {"kind": "text", "text": "Mock model ready."}
    prompt = text_of(messages[last_user].get("content"))
    if DEMO_MARKER not in prompt:
        snippet = prompt.strip().splitlines()[0][:80] if prompt.strip() else "empty prompt"
        return {"kind": "text", "text": f"Mock model reply to: {snippet}"}
    completed, tool_text = tool_progress(messages, last_user)
    if "sandbox_status" not in completed:
        return {"kind": "tool", "name": "sandbox_status", "arguments": {}}
    if "sandbox_screenshot" not in completed:
        return {"kind": "tool", "name": "sandbox_screenshot", "arguments": {"filename": "agent-shot.png"}}
    if "present_artifact" not in completed:
        match = HOST_PATH_RE.search(tool_text)
        if match:
            return {
                "kind": "tool",
                "name": "present_artifact",
                "arguments": {
                    "kind": "image",
                    "title": "Sandbox screenshot agent-shot",
                    "ref": match.group(1),
                    "description": "Written to the Sandbox Outbox by sandbox_screenshot",
                },
            }
    return {
        "kind": "text",
        "text": (
            "Mock sandbox proof complete: sandbox_status reported the Session Sandbox usable, "
            "sandbox_screenshot wrote agent-shot.png to the Outbox, and present_artifact "
            "published it to Artifacts."
        ),
    }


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
        call_id = f"call_mock_{name}"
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
            "choices": [{"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}],
        }
    )
    events.append({**base, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
    return events


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PocockpitMockLLM/1.0"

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
        plan = decide(messages)
        log(
            {
                "path": self.path,
                "model": model,
                "stream": bool(body.get("stream")),
                "messageCount": len(messages),
                "roles": [m.get("role") for m in messages if isinstance(m, dict)],
                "toolNames": [t.get("function", {}).get("name") for t in body.get("tools") or [] if isinstance(t, dict)],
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
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8899)
    parser.add_argument("--log", default="/tmp/pocockpit-mock-state/llm-log.jsonl")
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
