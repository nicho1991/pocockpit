#!/usr/bin/env python3
"""Scripted OpenAI-compatible mock model for the Pocockpit Conversation proof.

The real Pocockpit app, pi runtime, Session Worker, `talk` extension, Conversation
store/snapshot IPC, Questionnaire pipeline, and renderer run unchanged. A user
turn whose text contains one of the `CONV-*` markers scripts the model's tool
calls; every tool call goes through the real `talk` tool (mode "message" or
mode "questionnaire"), never the legacy `questionnaire` tool.

Markers:
- `CONV-DEMO`: two ordered talk messages, then a plain final assistant text
  (which must NOT appear in the Conversation).
- `CONV-SILENT`: plain assistant text only; the worker's silent-turn net posts
  the neutral silent-turn line.
- `CONV-HOLD`: one immediate talk message, then a deliberate `--hold-seconds`
  sleep before a second talk message, keeping `generating` true while the user
  queues and steers; then a plain final text.
- `CONV-QUESTIONNAIRE`: one talk call in mode "questionnaire", then a closing
  talk message after the human answers, then a plain final text.
- Any other prompt (a queued follow-up, a steer): one talk message echoing the
  prompt, then a plain final text.
"""

from __future__ import annotations

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DEMO_MARKER = "CONV-DEMO"
SILENT_MARKER = "CONV-SILENT"
HOLD_MARKER = "CONV-HOLD"
QUESTIONNAIRE_MARKER = "CONV-QUESTIONNAIRE"

QUESTIONNAIRE_ARGUMENTS = {
    "mode": "questionnaire",
    "context": "Release scope check for the Conversation Tab proof.",
    "questions": [
        {
            "prompt": "Ship the Conversation Tab in this release?",
            "recommendation": "Ship it",
        },
        {
            "prompt": "Which follow-up should we schedule?",
            "recommendation": "A short retro next week",
        },
    ],
}

LOG_PATH: Path | None = None
HOLD_SECONDS = 6.0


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


def completed_tool_names(messages: list[dict], start: int) -> list[str]:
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


def talk_message(text: str, call_id: str) -> dict:
    return {
        "kind": "tool",
        "name": "talk",
        "callId": call_id,
        "arguments": {"mode": "message", "text": text},
    }


def decide(messages: list[dict]) -> dict:
    last_user = find_last_user_index(messages)
    if last_user < 0:
        return {"kind": "text", "text": "Mock model ready."}
    prompt = text_of(messages[last_user].get("content"))
    completed = completed_tool_names(messages, last_user)
    talk_count = sum(1 for name in completed if name == "talk")

    if SILENT_MARKER in prompt:
        return {"kind": "text", "text": "Mock model replied only in the terminal."}

    if HOLD_MARKER in prompt:
        if talk_count == 0:
            return talk_message("Working on your request.", "call_mock_hold_0")
        if talk_count == 1:
            return {
                **talk_message("Hold request finished.", "call_mock_hold_1"),
                "delay": HOLD_SECONDS,
            }
        return {"kind": "text", "text": "Mock model finished the held turn."}

    if QUESTIONNAIRE_MARKER in prompt:
        if talk_count == 0:
            return {
                "kind": "tool",
                "name": "talk",
                "callId": "call_mock_questionnaire_0",
                "arguments": QUESTIONNAIRE_ARGUMENTS,
            }
        if talk_count == 1:
            return talk_message("Thanks - recorded your answers.", "call_mock_questionnaire_1")
        return {"kind": "text", "text": "Mock model finished the questionnaire turn."}

    if DEMO_MARKER in prompt:
        if talk_count == 0:
            return talk_message(
                "I will send two progress messages in order.", "call_mock_demo_0"
            )
        if talk_count == 1:
            return talk_message("Both messages sent in order.", "call_mock_demo_1")
        return {"kind": "text", "text": "Mock model finished the turn."}

    snippet = prompt.strip().splitlines()[0][:80] if prompt.strip() else "empty prompt"
    if talk_count == 0:
        return talk_message(f"Mock model reply to: {snippet}", f"call_mock_reply_{last_user}")
    return {"kind": "text", "text": "Mock model finished the reply."}


def usage_for(messages: list[dict], plan: dict) -> dict:
    prompt_chars = sum(len(text_of(m.get("content"))) for m in messages if isinstance(m, dict))
    prompt_tokens = max(1, prompt_chars // 4)
    if plan["kind"] == "tool":
        completion_tokens = len(json.dumps(plan["arguments"])) // 4 + 1
    else:
        completion_tokens = len(str(plan.get("text") or "")) // 4 + 1
    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": prompt_tokens + completion_tokens,
    }


def chunk_base(model: str, completion_id: str) -> dict:
    return {
        "id": completion_id,
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
    }


def stream_events(plan: dict, model: str, usage: dict) -> list[dict]:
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
            {
                **base,
                "choices": [
                    {"index": 0, "delta": {}, "finish_reason": "tool_calls", "usage": usage}
                ],
                "usage": usage,
            }
        )
        events.append({**base, "choices": [], "usage": usage})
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
    events.append(
        {
            **base,
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop", "usage": usage}],
            "usage": usage,
        }
    )
    return events


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PocockpitConversationMock/1.0"

    def log_message(self, format: str, *args: object) -> None:
        return

    def send_json(self, status: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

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
        usage = usage_for(messages, plan)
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
        delay = float(plan.get("delay") or 0.0)
        if delay > 0:
            time.sleep(delay)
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
                    "usage": usage,
                },
            )
            return
        payload = b""
        for event in stream_events(plan, model, usage):
            payload += f"data: {json.dumps(event)}\n\n".encode("utf-8")
        payload += b"data: [DONE]\n\n"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            log({"event": "client-aborted-response", "plan": plan})


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8897)
    parser.add_argument("--log", default="/tmp/pocockpit-conv-mock-state/llm-log.jsonl")
    parser.add_argument("--hold-seconds", type=float, default=6.0)
    args = parser.parse_args()
    global LOG_PATH, HOLD_SECONDS
    LOG_PATH = Path(args.log)
    HOLD_SECONDS = args.hold_seconds
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    log(
        {
            "event": "listening",
            "host": args.host,
            "port": args.port,
            "holdSeconds": HOLD_SECONDS,
        }
    )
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
