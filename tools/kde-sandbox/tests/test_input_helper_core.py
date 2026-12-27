"""Unit tests for the shared Input Helper core module."""

from __future__ import annotations

import contextlib
import io
import json
import os
import signal
import socket
import stat
import struct
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import input_helper_core


class FakeDevice:
    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.error: Exception | None = None
        self.close_calls = 0

    def handle(self, request: dict) -> None:
        self.requests.append(request)
        if self.error is not None:
            raise self.error

    def close(self) -> None:
        self.close_calls += 1


def wait_for_socket(path: str, timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if os.path.exists(path):
            return
        time.sleep(0.01)
    raise AssertionError(f"socket path did not appear: {path}")


def connect_unix(path: str, timeout: float = 5.0) -> socket.socket:
    deadline = time.monotonic() + timeout
    last_error: OSError | None = None
    while time.monotonic() < deadline:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(5.0)
        try:
            sock.connect(path)
            return sock
        except OSError as exc:
            last_error = exc
            sock.close()
            time.sleep(0.01)
    raise AssertionError(f"could not connect to {path}: {last_error}")


def send_request(path: str, raw: bytes) -> dict:
    with connect_unix(path) as sock:
        sock.sendall(raw)
        buf = b""
        while b"\n" not in buf:
            chunk = sock.recv(4096)
            if not chunk:
                break
            buf += chunk
    line = buf.split(b"\n", 1)[0]
    return json.loads(line.decode("utf-8"))


def run_serve_scenario(device: FakeDevice, client_fn, log_prefix: str = "test-helper"):
    results: dict[str, object] = {}
    with tempfile.TemporaryDirectory() as directory:
        socket_path = os.path.join(directory, "input.sock")

        output = io.StringIO()

        def client() -> None:
            try:
                wait_for_socket(socket_path)
                client_fn(socket_path, results)
            except BaseException as exc:
                results["error"] = exc
            finally:
                os.kill(os.getpid(), signal.SIGTERM)

        previous_handler = signal.signal(signal.SIGTERM, lambda _signum, _frame: None)
        thread = threading.Thread(target=client, daemon=True)
        try:
            thread.start()
            with contextlib.redirect_stdout(output):
                rc = input_helper_core.serve(device, socket_path, log_prefix)
            thread.join(timeout=5.0)
        finally:
            thread.join(timeout=5.0)
            signal.signal(signal.SIGTERM, previous_handler)
        results["log"] = output.getvalue()
        if results.get("error") is not None:
            raise results["error"]
        if thread.is_alive():
            raise AssertionError("client thread did not finish")
        return rc, os.path.exists(socket_path), results


class WaylandConnTests(unittest.TestCase):
    def _socketpair(self) -> tuple[socket.socket, socket.socket]:
        client, server = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        self.addCleanup(client.close)
        self.addCleanup(server.close)
        return client, server

    def test_sync_frames_callback_request_and_dispatches_event(self) -> None:
        client, server = self._socketpair()
        server.settimeout(5.0)
        server.sendall(struct.pack("<II", 2, (8 << 16) | 0))

        conn = input_helper_core.WaylandConn(sock=client)
        conn.sync()

        self.assertEqual(conn.new_id, 3)
        self.assertEqual(conn.events, [])
        self.assertEqual(
            server.recv(1024),
            struct.pack("<II", 1, (12 << 16) | 0) + struct.pack("<I", 2),
        )

    def test_read_more_buffers_partial_messages_and_frames_multiple_events(self) -> None:
        client, server = self._socketpair()
        conn = input_helper_core.WaylandConn(sock=client)
        first = struct.pack("<II", 7, (12 << 16) | 3) + struct.pack("<I", 99)
        second = struct.pack("<II", 8, (8 << 16) | 1)

        server.sendall(first[:5])
        conn.read_more()
        self.assertEqual(conn.events, [])

        server.sendall(first[5:] + second)
        conn.read_more()
        self.assertEqual(
            conn.events,
            [(7, 3, struct.pack("<I", 99)), (8, 1, b"")],
        )
        self.assertTrue(
            conn.dispatch(lambda obj, op, _payload: obj == 7 and op == 3)
        )
        self.assertEqual(conn.events, [(8, 1, b"")])

    def test_send_passes_file_descriptor_via_scm_rights(self) -> None:
        client, server = self._socketpair()
        server.settimeout(5.0)
        fd = os.memfd_create("input-helper-core-test")
        self.addCleanup(os.close, fd)
        os.write(fd, b"keymap")
        os.lseek(fd, 0, os.SEEK_SET)

        conn = input_helper_core.WaylandConn(sock=client)
        payload = struct.pack("<II", 1, 6)
        conn.send(5, 0, payload, fd=fd)

        data, ancdata, _flags, _address = server.recvmsg(
            1024, socket.CMSG_SPACE(struct.calcsize("i"))
        )
        self.assertEqual(
            data,
            struct.pack("<II", 5, (16 << 16) | 0) + payload,
        )
        self.assertEqual(len(ancdata), 1)
        level, kind, cmsg_data = ancdata[0]
        self.assertEqual(level, socket.SOL_SOCKET)
        self.assertEqual(kind, socket.SCM_RIGHTS)
        received = struct.unpack("i", cmsg_data[: struct.calcsize("i")])[0]
        self.addCleanup(os.close, received)
        os.lseek(received, 0, os.SEEK_SET)
        self.assertEqual(os.read(received, 16), b"keymap")

    def test_get_string_decodes_wayland_string_and_advances_offset(self) -> None:
        payload = struct.pack("<I", 8) + b"wl_seat\0" + struct.pack("<I", 6)
        text, offset = input_helper_core.get_string(payload, 0)
        self.assertEqual(text, "wl_seat")
        self.assertEqual(offset, 12)
        self.assertEqual(struct.unpack_from("<I", payload, offset)[0], 6)


class ServeTests(unittest.TestCase):
    def test_serve_accepts_request_and_replies_ok(self) -> None:
        device = FakeDevice()
        payload = json.dumps({"action": "click", "x": 10}).encode("utf-8") + b"\n"

        def client(path: str, results: dict) -> None:
            results["reply"] = send_request(path, payload)

        rc, socket_exists, results = run_serve_scenario(
            device, client, log_prefix="test-helper"
        )

        self.assertEqual(rc, 0)
        self.assertFalse(socket_exists)
        self.assertEqual(results["reply"], {"ok": True})
        self.assertEqual(device.requests, [{"action": "click", "x": 10}])
        self.assertEqual(device.close_calls, 1)
        self.assertIn("test-helper: ready socket=", results["log"])
        self.assertIn(f"pid={os.getpid()}", results["log"])

    def test_serve_returns_device_error_and_keeps_running(self) -> None:
        device = FakeDevice()
        device.error = ValueError("pointer not ready")

        def client(path: str, results: dict) -> None:
            results["first"] = send_request(path, b'{"action": "click"}\n')
            results["second"] = send_request(path, b'{"action": "click"}\n')

        rc, socket_exists, results = run_serve_scenario(device, client)

        self.assertEqual(rc, 0)
        self.assertFalse(socket_exists)
        self.assertEqual(results["first"], {"ok": False, "error": "pointer not ready"})
        self.assertEqual(results["second"], {"ok": False, "error": "pointer not ready"})
        self.assertEqual(len(device.requests), 2)
        self.assertEqual(device.close_calls, 1)

    def test_serve_rejects_malformed_json_and_continues(self) -> None:
        device = FakeDevice()

        def client(path: str, results: dict) -> None:
            results["malformed"] = send_request(path, b"{not json\n")
            results["accepted"] = send_request(path, b'{"action": "click"}\n')

        rc, socket_exists, results = run_serve_scenario(device, client)

        self.assertEqual(rc, 0)
        self.assertFalse(socket_exists)
        malformed = results["malformed"]
        self.assertFalse(malformed["ok"])
        self.assertTrue(malformed["error"])
        self.assertEqual(results["accepted"], {"ok": True})
        self.assertEqual(device.requests, [{"action": "click"}])
        self.assertEqual(device.close_calls, 1)

    def test_serve_rejects_non_object_requests(self) -> None:
        device = FakeDevice()

        def client(path: str, results: dict) -> None:
            results["replies"] = [
                send_request(path, b'["not", "an", "object"]\n'),
                send_request(path, b"42\n"),
            ]

        rc, socket_exists, results = run_serve_scenario(device, client)

        self.assertEqual(rc, 0)
        self.assertFalse(socket_exists)
        expected = {"ok": False, "error": "request must be a JSON object"}
        self.assertEqual(results["replies"], [expected, expected])
        self.assertEqual(device.requests, [])
        self.assertEqual(device.close_calls, 1)

    def test_serve_shutdown_removes_socket_and_closes_device(self) -> None:
        device = FakeDevice()

        def client(path: str, results: dict) -> None:
            results["reply"] = send_request(path, b'{"action": "click"}\n')
            results["mode"] = stat.S_IMODE(os.stat(path).st_mode)
            results["socket_existed_during_serve"] = os.path.exists(path)

        rc, socket_exists, results = run_serve_scenario(device, client)

        self.assertTrue(results["socket_existed_during_serve"])
        self.assertEqual(results["mode"], 0o600)
        self.assertEqual(results["reply"], {"ok": True})
        self.assertEqual(rc, 0)
        self.assertFalse(socket_exists)
        self.assertEqual(device.close_calls, 1)


if __name__ == "__main__":
    unittest.main()
