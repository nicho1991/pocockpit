#!/usr/bin/env python3
"""Persistent virtual pointer Input Helper for a Sandbox.

Runs as uid 1000 inside the Sandbox under the outer headless sway environment.
Holds one zwlr_virtual_pointer_v1 device open for the Sandbox lifetime and
serves JSON-line requests on a Unix socket under /run/kde-sandbox so the host
Harness can send pointer gestures that reach nested KWin 1:1 with captured
frames.  Uses only the Python standard library and swaymsg (from sway).
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import sys
import time

from .input_helper_core import (
    WL_DISPLAY,
    WaylandConn,
    WaylandError,
    focus_kwin_toplevel,
    get_string,
    log as log_core,
    now_ms,
    run_swaymsg,
    serve,
)

LOG_PREFIX = "pointer-helper"

BUTTONS = {"left": 272, "right": 273, "middle": 274}
AXES = {"up": (0, -1), "down": (0, 1), "left": (1, -1), "right": (1, 1)}


def log(message: str) -> None:
    log_core(LOG_PREFIX, message)


class VirtualPointer:
    def __init__(self, display: str, width: int, height: int, sway_socket: str) -> None:
        self.width = width
        self.height = height
        self.sway_socket = sway_socket
        runtime = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
        path = os.path.join(runtime, display)
        self.conn = WaylandConn(path)
        c = self.conn
        registry = c.new_id
        c.new_id += 1
        c.send(WL_DISPLAY, 1, struct.pack("<I", registry))
        c.sync()
        manager = None
        seat = None
        for obj, op, payload in list(c.events):
            if obj != registry or op != 0:
                continue
            (name,) = struct.unpack_from("<I", payload, 0)
            interface, offset = get_string(payload, 4)
            (version,) = struct.unpack_from("<I", payload, offset)
            if interface == "zwlr_virtual_pointer_manager_v1" and manager is None:
                manager = (name, interface, min(version, 2))
            elif interface == "wl_seat" and seat is None:
                seat = (name, interface, min(version, 1))
        if manager is None:
            raise WaylandError(
                "outer sway does not expose zwlr_virtual_pointer_manager_v1"
            )
        c.events = []
        manager_id = c.new_id
        c.new_id += 1
        seat_id = c.new_id
        c.new_id += 1
        c.bind(registry, manager, manager_id)
        if seat is not None:
            c.bind(registry, seat, seat_id)
        c.sync()
        vptr = c.new_id
        c.new_id += 1
        c.send(manager_id, 0, struct.pack("<II", seat_id if seat is not None else 0, vptr))
        c.sync()
        self.vptr = vptr
        # KWin only binds wl_pointer after wl_seat.capabilities(pointer) arrives;
        # keep the virtual pointer alive and give clients time to bind it.
        time.sleep(0.25)
        self.geometry = None
        self._wait_and_focus()

    def _swaymsg(self, args: list[str], timeout: float = 2.0) -> str | None:
        return run_swaymsg(self.sway_socket, args, timeout)

    @staticmethod
    def _find_kwin_rect(node: dict) -> dict | None:
        name = str(node.get("name") or "")
        if node.get("type") == "con" and "KDE Wayland Compositor" in name:
            rect = node.get("rect")
            if isinstance(rect, dict):
                return rect
        for child in list(node.get("nodes") or []) + list(node.get("floating_nodes") or []):
            if isinstance(child, dict):
                found = VirtualPointer._find_kwin_rect(child)
                if found is not None:
                    return found
        return None

    def _wait_and_focus(self) -> None:
        deadline = time.monotonic() + 8.0
        while time.monotonic() < deadline:
            tree_text = self._swaymsg(["-t", "get_tree"])
            if tree_text:
                try:
                    tree = json.loads(tree_text)
                except json.JSONDecodeError:
                    tree = None
                if isinstance(tree, dict):
                    rect = self._find_kwin_rect(tree)
                    if rect is not None:
                        geometry = self._outer_geometry()
                        self.geometry = geometry
                        self._focus()
                        log(f"nested KWin rect={rect} outer={geometry}")
                        return
            time.sleep(0.2)
        raise WaylandError("nested KWin toplevel not found in outer sway tree")

    def _outer_geometry(self) -> tuple[int, int]:
        text = self._swaymsg(["-t", "get_outputs"])
        if text:
            try:
                outputs = json.loads(text)
            except json.JSONDecodeError:
                outputs = []
            for output in outputs if isinstance(outputs, list) else []:
                rect = output.get("rect") or {}
                width = int(rect.get("width") or 0)
                height = int(rect.get("height") or 0)
                if width > 0 and height > 0:
                    return width, height
        return self.width, self.height

    def _focus(self) -> None:
        focus_kwin_toplevel(self.sway_socket)

    def _target_rect(self) -> dict:
        tree_text = self._swaymsg(["-t", "get_tree"])
        if tree_text:
            try:
                tree = json.loads(tree_text)
            except json.JSONDecodeError:
                tree = None
            if isinstance(tree, dict):
                rect = self._find_kwin_rect(tree)
                if rect is not None:
                    return rect
        return {"x": 0, "y": 0, "width": self.width, "height": self.height}

    def _map_point(self, x: int, y: int) -> tuple[int, int]:
        if not (0 <= x < self.width and 0 <= y < self.height):
            raise ValueError(
                f"coordinate ({x}, {y}) is outside the Nested Desktop {self.width}x{self.height}"
            )
        rect = self._target_rect()
        outer_w, outer_h = self.geometry or (self.width, self.height)
        rx = int(rect.get("x", 0))
        ry = int(rect.get("y", 0))
        rw = int(rect.get("width", self.width)) or self.width
        rh = int(rect.get("height", self.height)) or self.height
        ox = rx + (x * rw) / self.width
        oy = ry + (y * rh) / self.height
        ox = max(0, min(outer_w - 1, int(round(ox))))
        oy = max(0, min(outer_h - 1, int(round(oy))))
        return ox, oy

    def _move_abs(self, x: int, y: int) -> None:
        ox, oy = self._map_point(x, y)
        outer_w, outer_h = self.geometry or (self.width, self.height)
        self.conn.send(
            self.vptr, 1, struct.pack("<IIIII", now_ms(), ox, oy, outer_w, outer_h)
        )
        self.conn.send(self.vptr, 4, b"")
        self.conn.sync()

    def _button(self, code: int, state: int) -> None:
        self.conn.send(self.vptr, 2, struct.pack("<III", now_ms(), code, state))
        self.conn.send(self.vptr, 4, b"")
        self.conn.sync()

    def _axis(self, axis: int, value: float) -> None:
        fixed = int(round(value * 256.0))
        self.conn.send(self.vptr, 3, struct.pack("<IIi", now_ms(), axis, fixed))
        self.conn.send(self.vptr, 4, b"")
        self.conn.sync()

    @staticmethod
    def _require_button(raw) -> int:
        name = str(raw)
        if name not in BUTTONS:
            raise ValueError(f"invalid pointer button {raw!r}: expected left, right, or middle")
        return BUTTONS[name]

    def handle(self, request: dict) -> None:
        action = request.get("action")
        self._focus()
        if action in ("click", "doubleclick"):
            x = int(request["x"])
            y = int(request["y"])
            button = self._require_button(request.get("button", "left"))
            self._move_abs(x, y)
            time.sleep(0.06)
            if action == "click":
                self._button(button, 1)
                time.sleep(0.08)
                self._button(button, 0)
                time.sleep(0.08)
            else:
                self._button(button, 1)
                time.sleep(0.03)
                self._button(button, 0)
                time.sleep(0.08)
                self._button(button, 1)
                time.sleep(0.03)
                self._button(button, 0)
                time.sleep(0.08)
            return
        if action == "drag":
            x1 = int(request["x1"])
            y1 = int(request["y1"])
            x2 = int(request["x2"])
            y2 = int(request["y2"])
            button = self._require_button(request.get("button", "left"))
            self._move_abs(x1, y1)
            time.sleep(0.06)
            self._button(button, 1)
            time.sleep(0.05)
            steps = 12
            for index in range(1, steps + 1):
                px = x1 + (x2 - x1) * index / steps
                py = y1 + (y2 - y1) * index / steps
                self._move_abs(int(round(px)), int(round(py)))
                time.sleep(0.025)
            time.sleep(0.03)
            self._button(button, 0)
            time.sleep(0.08)
            return
        if action == "scroll":
            x = int(request["x"])
            y = int(request["y"])
            direction = str(request.get("direction"))
            if direction not in AXES:
                raise ValueError(
                    f"invalid scroll direction {direction!r}: expected up, down, left, or right"
                )
            steps = int(request.get("steps", 1))
            if steps <= 0:
                raise ValueError(f"invalid scroll steps {steps}: expected a positive integer")
            axis, sign = AXES[direction]
            self._move_abs(x, y)
            time.sleep(0.06)
            for _ in range(steps):
                self._axis(axis, 15.0 * sign)
                time.sleep(0.05)
            time.sleep(0.05)
            return
        raise ValueError(f"unsupported pointer action {action!r}")

    def close(self) -> None:
        try:
            self.conn.send(self.vptr, 8, b"")  # destroy virtual pointer
            self.conn.sync()
        except Exception:
            pass
        try:
            self.conn.sock.close()
        except Exception:
            pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", default="/run/kde-sandbox/pointer-input.sock")
    parser.add_argument("--sway-socket", default=os.environ.get("SWAYSOCK", ""))
    parser.add_argument("--display", default=os.environ.get("WAYLAND_DISPLAY", ""))
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=800)
    args = parser.parse_args()
    if not args.display:
        log("missing --display / WAYLAND_DISPLAY for outer sway")
        return 1
    try:
        vpointer = VirtualPointer(
            args.display, args.width, args.height, args.sway_socket
        )
    except Exception as exc:
        log(f"failed to create persistent virtual pointer: {exc}")
        return 1
    try:
        return serve(vpointer, args.socket, LOG_PREFIX)
    except Exception as exc:
        log(f"server failed: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
