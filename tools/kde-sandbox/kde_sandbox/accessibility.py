#!/usr/bin/env python3
"""Read the Nested Desktop AT-SPI accessibility tree and print compact JSON.

Runs inside the Sandbox as uid 1000.  The host Harness invokes this through
``python3 -m kde_sandbox.sandbox_ctl a11y ...``; pyatspi lives in the system
python (/usr/sbin/python3), so when the current interpreter cannot import it
the module re-executes itself there.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from typing import Any

from . import accessibility_core as core

SYSTEM_PYTHON = "/usr/sbin/python3"
ATSPI_BUS_LAUNCHER = "/usr/libexec/at-spi-bus-launcher"
DEFAULT_RUNTIME_DIR = "/run/user/1000"
DEFAULT_SESSION_BUS = "unix:path=/run/user/1000/bus"
BUS_WAIT_SECONDS = 5.0
MIN_MAX_CHARS = 400
MAX_MAX_CHARS = 64000


def _session_env() -> dict[str, str]:
    runtime = os.environ.get("XDG_RUNTIME_DIR") or DEFAULT_RUNTIME_DIR
    return {
        "XDG_RUNTIME_DIR": runtime,
        "DBUS_SESSION_BUS_ADDRESS": os.environ.get("DBUS_SESSION_BUS_ADDRESS")
        or DEFAULT_SESSION_BUS,
    }


def _bus_address_from_session_bus(env: dict[str, str]) -> str | None:
    try:
        import dbus
    except Exception:
        return None
    try:
        bus = dbus.SessionBus()
        address = bus.get_object("org.a11y.Bus", "/org/a11y/bus").GetAddress(
            dbus_interface="org.a11y.Bus"
        )
    except Exception:
        return None
    address = str(address)
    return address or None


def ensure_atspi_bus(env: dict[str, str]) -> str | None:
    """Return the accessibility bus address, starting the bus if needed."""
    runtime = env["XDG_RUNTIME_DIR"]
    socket_path = os.path.join(runtime, "at-spi", "bus")
    if os.path.exists(socket_path):
        return f"unix:path={socket_path}"
    address = _bus_address_from_session_bus(env)
    if address:
        return address
    if os.path.exists(ATSPI_BUS_LAUNCHER):
        child_env = dict(os.environ)
        child_env.update(env)
        try:
            subprocess.Popen(
                [ATSPI_BUS_LAUNCHER, "--launch-immediately"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
                env=child_env,
            )
        except OSError:
            return None
        deadline = time.monotonic() + BUS_WAIT_SECONDS
        while time.monotonic() < deadline:
            if os.path.exists(socket_path):
                return f"unix:path={socket_path}"
            address = _bus_address_from_session_bus(env)
            if address:
                return address
            time.sleep(0.1)
    return None


def load_pyatspi() -> Any:
    """Import pyatspi, re-executing under the system python when needed."""
    try:
        import pyatspi

        return pyatspi
    except ImportError:
        if os.path.exists(SYSTEM_PYTHON) and os.path.realpath(sys.executable) != os.path.realpath(
            SYSTEM_PYTHON
        ):
            args = list(sys.argv[1:])
            module = "kde_sandbox.sandbox_ctl" if args[:1] == ["a11y"] else "kde_sandbox.accessibility"
            os.execv(SYSTEM_PYTHON, [SYSTEM_PYTHON, "-m", module, *args])
        raise


class PyatspiSource:
    """Adapter presenting pyatspi accessibles as plain tree callbacks."""

    def __init__(self, pyatspi: Any) -> None:
        self._pyatspi = pyatspi

    def children(self, node: Any) -> list[Any]:
        try:
            count = int(node.childCount)
        except Exception:
            return []
        out: list[Any] = []
        for index in range(count):
            try:
                child = node.getChildAtIndex(index)
            except Exception:
                continue
            if child is not None:
                out.append(child)
        return out

    def role(self, node: Any) -> str:
        try:
            return str(node.getRoleName() or "")
        except Exception:
            return ""

    def name(self, node: Any) -> str:
        try:
            return str(node.name or "")
        except Exception:
            return ""

    def text(self, node: Any) -> str:
        try:
            text_iface = node.queryText()
        except Exception:
            return ""
        try:
            count = int(text_iface.characterCount)
        except Exception:
            return ""
        if count <= 0:
            return ""
        try:
            return str(text_iface.getText(0, min(count, core.MAX_TEXT_CHARS * 2)) or "")
        except Exception:
            return ""

    def rect(self, node: Any) -> tuple[int, int, int, int] | None:
        try:
            extents = node.queryComponent().getExtents(self._pyatspi.DESKTOP_COORDS)
            return (
                int(extents.x),
                int(extents.y),
                int(extents.width),
                int(extents.height),
            )
        except Exception:
            return None


def kwin_screen_rects() -> dict[int, dict]:
    """KWin's screen-space window rects keyed by pid, when available."""
    try:
        from .sandbox_ctl import query_windows

        rects: dict[int, dict] = {}
        for window in query_windows(timeout=1.5):
            pid = window.get("pid")
            rect = window.get("rect")
            if isinstance(pid, int) and isinstance(rect, dict):
                rects[pid] = rect
        return rects
    except Exception:
        return {}


def collect(
    pyatspi: Any,
    window_filter: str | None = None,
    max_bytes: int = core.MAX_PAYLOAD_BYTES,
) -> dict:
    """Walk the AT-SPI desktop and return the compact payload."""
    source = PyatspiSource(pyatspi)
    desktop = pyatspi.Registry.getDesktop(0)
    screens = kwin_screen_rects()
    windows: list[dict] = []
    truncated = False
    for app in source.children(desktop):
        app_name = source.name(app)
        pid: int | None = None
        try:
            pid = int(app.get_process_id())
        except Exception:
            pid = None
        for window in source.children(app):
            title = source.name(window)
            if not core.matches_window(app_name, title, window_filter):
                continue
            nodes, cut = core.collect_nodes(
                window,
                source.children,
                source.role,
                source.name,
                source.text,
                source.rect,
            )
            truncated = truncated or cut
            entry: dict = {"app": app_name, "title": title}
            if pid is not None and pid > 0:
                entry["pid"] = pid
            extents = source.rect(window)
            bounds = core.rect_record(*extents) if extents is not None else None
            if bounds is not None:
                entry["rect"] = bounds
            if pid is not None and pid in screens:
                entry["screen"] = screens[pid]
            entry["nodes"] = nodes
            windows.append(entry)
    payload = core.build_payload(
        windows,
        max_bytes=max_bytes,
        truncated=truncated,
    )
    if not payload["windows"]:
        payload["note"] = (
            "no accessible windows matched"
            if window_filter
            else "no accessible windows exposed on the AT-SPI bus"
        )
    return payload


def empty_payload(note: str, max_bytes: int = core.MAX_PAYLOAD_BYTES) -> dict:
    payload = core.build_payload([], max_bytes=max_bytes)
    payload["note"] = note
    return payload


def observe(
    window_filter: str | None = None,
    max_bytes: int = core.MAX_PAYLOAD_BYTES,
) -> dict:
    env = _session_env()
    os.environ.setdefault("DBUS_SESSION_BUS_ADDRESS", env["DBUS_SESSION_BUS_ADDRESS"])
    os.environ.setdefault("XDG_RUNTIME_DIR", env["XDG_RUNTIME_DIR"])
    address = ensure_atspi_bus(env)
    if address is None:
        return empty_payload(
            "AT-SPI accessibility bus is unavailable in this Sandbox "
            f"(no {ATSPI_BUS_LAUNCHER} and no /run/user/1000/at-spi/bus)",
            max_bytes,
        )
    os.environ["AT_SPI_BUS_ADDRESS"] = address
    try:
        pyatspi = load_pyatspi()
    except Exception as exc:
        return empty_payload(f"pyatspi is unavailable in this Sandbox: {exc}", max_bytes)
    try:
        return collect(pyatspi, window_filter, max_bytes)
    except Exception as exc:
        return empty_payload(f"AT-SPI walk failed: {exc}", max_bytes)


def clamp_max_chars(value: int) -> int:
    return max(MIN_MAX_CHARS, min(int(value), MAX_MAX_CHARS))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python3 -m kde_sandbox.accessibility",
        description="Read the Nested Desktop AT-SPI accessibility tree as compact JSON.",
    )
    parser.add_argument(
        "--window",
        default=None,
        help="case-insensitive substring matching the application name or window title",
    )
    parser.add_argument(
        "--max-chars",
        type=int,
        default=core.MAX_PAYLOAD_BYTES,
        help=f"JSON byte budget for the payload ({MIN_MAX_CHARS}-{MAX_MAX_CHARS})",
    )
    args = parser.parse_args(argv)
    payload = observe(args.window, clamp_max_chars(args.max_chars))
    print(core.encode_payload(payload), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
