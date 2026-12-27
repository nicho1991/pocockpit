"""Shared core for the persistent pointer and keyboard Input Helpers.

Runs as uid 1000 inside a Sandbox under the outer headless sway environment.
Owns the outer-Wayland connection client, Wayland string decoding, swaymsg
focus plumbing, and the JSON-line Unix socket server used by both Input
Helpers.  Uses only the Python standard library.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import time

WL_DISPLAY = 1


def log(log_prefix: str, message: str) -> None:
    print(f"{log_prefix}: {message}", flush=True)


def now_ms() -> int:
    return int(time.time() * 1000) & 0xFFFFFFFF


class WaylandError(Exception):
    pass


class WaylandConn:
    def __init__(
        self, path: str | None = None, *, sock: socket.socket | None = None
    ) -> None:
        if sock is not None:
            self.sock = sock
        else:
            if path is None:
                raise ValueError("WaylandConn requires a path or socket")
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.connect(path)
        self.buf = b""
        self.new_id = 2
        self.events: list[tuple[int, int, bytes]] = []

    def send(
        self, obj: int, opcode: int, payload: bytes = b"", fd: int | None = None
    ) -> None:
        size = 8 + len(payload)
        header = struct.pack("<II", obj, (size << 16) | opcode)
        try:
            if fd is None:
                self.sock.sendall(header + payload)
            else:
                self.sock.sendmsg(
                    [header + payload],
                    [(socket.SOL_SOCKET, socket.SCM_RIGHTS, struct.pack("i", fd))],
                )
        except OSError as exc:
            raise WaylandError(f"outer Wayland connection failed: {exc}") from exc

    def bind(self, registry: int, entry: tuple[int, str, int], new_id: int) -> None:
        name, interface, version = entry
        encoded = interface.encode("utf-8") + b"\0"
        encoded += b"\0" * ((4 - len(encoded) % 4) % 4)
        payload = (
            struct.pack("<I", name)
            + struct.pack("<I", len(interface) + 1)
            + encoded
            + struct.pack("<II", version, new_id)
        )
        self.send(registry, 0, payload)

    def read_more(self) -> None:
        try:
            data = self.sock.recv(65536)
        except OSError as exc:
            raise WaylandError(f"outer Wayland read failed: {exc}") from exc
        if not data:
            raise WaylandError("outer Wayland socket closed")
        self.buf += data
        while len(self.buf) >= 8:
            obj, size_op = struct.unpack_from("<II", self.buf, 0)
            size = size_op >> 16
            op = size_op & 0xFFFF
            if size < 8:
                raise WaylandError("invalid Wayland message size")
            if len(self.buf) < size:
                break
            payload = self.buf[8:size]
            self.buf = self.buf[size:]
            self.events.append((obj, op, payload))

    def dispatch(self, predicate) -> bool:
        hit = False
        keep: list[tuple[int, int, bytes]] = []
        for event in self.events:
            if not hit and predicate(*event):
                hit = True
            else:
                keep.append(event)
        self.events = keep
        return hit

    def sync(self) -> None:
        callback = self.new_id
        self.new_id += 1
        self.send(WL_DISPLAY, 0, struct.pack("<I", callback))
        while True:
            self.read_more()
            if self.dispatch(lambda obj, op, _payload: obj == callback and op == 0):
                return


def get_string(payload: bytes, offset: int) -> tuple[str, int]:
    (length,) = struct.unpack_from("<I", payload, offset)
    offset += 4
    text = payload[offset:offset + length - 1].decode("utf-8", errors="replace")
    offset += (length + 3) & ~3
    return text, offset


def run_swaymsg(sway_socket: str, args: list[str], timeout: float = 2.0) -> str | None:
    binary = shutil.which("swaymsg")
    if not binary or not sway_socket:
        return None
    env = os.environ.copy()
    env["SWAYSOCK"] = sway_socket
    try:
        proc = subprocess.run(
            [binary, *args],
            capture_output=True,
            text=True,
            env=env,
            timeout=timeout,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    return proc.stdout


def focus_kwin_toplevel(sway_socket: str) -> None:
    run_swaymsg(sway_socket, ['[title="KDE Wayland Compositor.*"] focus'])


def serve(device, socket_path: str, log_prefix: str) -> int:
    if os.path.exists(socket_path):
        try:
            os.unlink(socket_path)
        except OSError:
            pass
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(socket_path)
    os.chmod(socket_path, 0o600)
    server.listen(8)
    server.settimeout(0.5)
    log(log_prefix, f"ready socket={socket_path} pid={os.getpid()}")
    stop_requested = False

    def stop(_signum, _frame) -> None:
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        while not stop_requested:
            try:
                conn, _address = server.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with conn:
                conn.settimeout(5.0)
                try:
                    buf = b""
                    while b"\n" not in buf and len(buf) < 65536:
                        chunk = conn.recv(4096)
                        if not chunk:
                            break
                        buf += chunk
                    line = buf.split(b"\n", 1)[0].strip()
                    if not line:
                        continue
                    try:
                        request = json.loads(line.decode("utf-8"))
                        if not isinstance(request, dict):
                            raise ValueError("request must be a JSON object")
                        device.handle(request)
                        reply = {"ok": True}
                    except Exception as exc:
                        reply = {"ok": False, "error": str(exc)}
                    try:
                        conn.sendall(json.dumps(reply).encode("utf-8") + b"\n")
                    except OSError:
                        pass
                except (OSError, socket.timeout):
                    continue
    finally:
        try:
            server.close()
        except OSError:
            pass
        try:
            os.unlink(socket_path)
        except OSError:
            pass
        try:
            device.close()
        except Exception:
            pass
    return 0
