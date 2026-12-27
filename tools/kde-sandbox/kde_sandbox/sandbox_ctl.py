#!/usr/bin/env python3
"""In-container helper for Nested Desktop screenshot, window query, and launch.

Invoked by the host Harness via podman exec with the Sandbox runtime state
directory mounted at /run/kde-sandbox.  Uses only python3-dbus, python3-gobject,
and the Python standard library.
"""

from __future__ import annotations

import json
import os
import secrets
import struct
import subprocess
import sys
import time
import zlib

LAUNCH_TIMEOUT_SECONDS = 10.0


def fail(message: str, code: int = 1) -> int:
    print(f"sandbox-ctl: {message}", file=sys.stderr, flush=True)
    return code


def query_windows(timeout: float = 2.0) -> list[dict]:
    """Return KWin's windows via a KWin scripting D-Bus dump."""
    import dbus
    import dbus.mainloop.glib
    import dbus.service
    from gi.repository import GLib

    dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus(private=True)
    receiver = None
    busname = None
    js_path = None
    plugin_name = None
    timer_id = None
    try:
        if not bus.name_has_owner("org.kde.KWin"):
            raise RuntimeError(
                "nested KWin is not reachable on the Sandbox session bus "
                "(the Nested Desktop may have exited; stop and start the Sandbox)"
            )
        suffix = f"p{os.getpid()}_{secrets.token_hex(4)}"
        busname = f"org.kde.sandbox.WinQuery.{suffix}"
        plugin_name = f"kde-sandbox-query-{suffix}"
        loop = GLib.MainLoop()
        replies: list[str] = []

        class Receiver(dbus.service.Object):
            @dbus.service.method("org.kde.sandbox.WinQuery", in_signature="s")
            def Submit(self, payload):
                replies.append(str(payload))
                GLib.idle_add(loop.quit)

        busname = dbus.service.BusName(busname, bus)
        receiver = Receiver(bus, "/Query")
        js_path = f"/tmp/kde-sandbox-winquery-{suffix}.js"
        script = (
            "try {\n"
            "  var wins = workspace.windowList();\n"
            "  var out = [];\n"
            "  for (var i = 0; i < wins.length; i++) {\n"
            "    var w = wins[i];\n"
            "    var g = w.frameGeometry;\n"
            "    out.push({\n"
            "      title: String(w.caption || ''),\n"
            "      app_id: String(w.resourceClass || w.desktopFileName || ''),\n"
            "      rect: {x: g.x, y: g.y, width: g.width, height: g.height},\n"
            "      pid: Number(w.pid || 0)\n"
            "    });\n"
            "  }\n"
            f"  callDBus({json.dumps(busname.get_name())}, '/Query', "
            "'org.kde.sandbox.WinQuery', 'Submit', JSON.stringify(out));\n"
            "} catch (e) {\n"
            f"  callDBus({json.dumps(busname.get_name())}, '/Query', "
            "'org.kde.sandbox.WinQuery', 'Submit', JSON.stringify({error: String(e)}));\n"
            "}\n"
        )
        with open(js_path, "w", encoding="utf-8") as fh:
            fh.write(script)
        script_id = bus.call_blocking(
            "org.kde.KWin",
            "/Scripting",
            "org.kde.kwin.Scripting",
            "loadScript",
            "ss",
            (js_path, plugin_name),
        )
        if int(script_id) < 0:
            raise RuntimeError(f"KWin refused to load the window-query script (id {script_id})")
        bus.call_blocking(
            "org.kde.KWin",
            f"/Scripting/Script{int(script_id)}",
            "org.kde.kwin.Script",
            "run",
            "",
            (),
        )
        timer_id = GLib.timeout_add(int(timeout * 1000), loop.quit)
        loop.run()
        if not replies:
            raise RuntimeError(
                f"KWin scripting window query timed out after {timeout:.1f}s "
                "(no reply from KWin; the Nested Desktop may be unresponsive)"
            )
        payload = json.loads(replies[-1])
        if isinstance(payload, dict) and "error" in payload:
            raise RuntimeError(f"KWin scripting window query failed: {payload['error']}")
        if not isinstance(payload, list):
            raise RuntimeError(f"unexpected KWin window list payload: {payload!r}")
        windows = []
        for item in payload:
            rect = item.get("rect") or {}
            windows.append(
                {
                    "title": str(item.get("title") or ""),
                    "app_id": str(item.get("app_id") or ""),
                    "rect": {
                        "x": int(rect.get("x", 0)),
                        "y": int(rect.get("y", 0)),
                        "width": int(rect.get("width", 0)),
                        "height": int(rect.get("height", 0)),
                    },
                    "pid": int(item.get("pid", 0)),
                }
            )
        return windows
    finally:
        if timer_id is not None:
            try:
                GLib.source_remove(timer_id)
            except Exception:
                pass
        if plugin_name is not None:
            try:
                bus.call_blocking(
                    "org.kde.KWin",
                    "/Scripting",
                    "org.kde.kwin.Scripting",
                    "unloadScript",
                    "s",
                    (plugin_name,),
                )
            except Exception:
                pass
        if js_path is not None:
            try:
                os.unlink(js_path)
            except OSError:
                pass
        if receiver is not None:
            try:
                receiver.remove_from_connection()
            except Exception:
                pass
        try:
            bus.close()
        except Exception:
            pass


def png_chunk(tag: bytes, body: bytes) -> bytes:
    return (
        struct.pack(">I", len(body))
        + tag
        + body
        + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)
    )


def encode_png(width: int, height: int, data: bytes, stride: int) -> bytes:
    raw = bytearray()
    for y in range(height):
        row = data[y * stride:y * stride + width * 4]
        rgb = bytearray(width * 3)
        rgb[0::3] = row[2::4]
        rgb[1::3] = row[1::4]
        rgb[2::3] = row[0::4]
        raw.append(0)  # PNG filter type None
        raw.extend(rgb)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        + png_chunk(b"IEND", b"")
    )


def capture_workspace_png() -> bytes:
    import dbus

    bus = dbus.SessionBus()
    if not bus.name_has_owner("org.kde.KWin"):
        raise RuntimeError(
            "nested KWin is not reachable on the Sandbox session bus "
            "(the Nested Desktop may have exited; stop and start the Sandbox)"
        )
    obj = bus.get_object("org.kde.KWin", "/org/kde/KWin/ScreenShot2")
    iface = dbus.Interface(obj, "org.kde.KWin.ScreenShot2")
    read_fd, write_fd = os.pipe()
    try:
        result = iface.CaptureWorkspace(
            dbus.Dictionary({}, signature="sv"),
            dbus.types.UnixFd(write_fd),
            dbus_interface="org.kde.KWin.ScreenShot2",
        )
        os.close(write_fd)
        write_fd = -1
    except Exception as exc:
        if write_fd >= 0:
            os.close(write_fd)
        os.close(read_fd)
        raise RuntimeError(
            f"KWin ScreenShot2 CaptureWorkspace failed: {exc!r}; "
            "the Nested Desktop may have exited or lack screenshot permission"
        ) from exc
    chunks = []
    try:
        while True:
            chunk = os.read(read_fd, 1 << 20)
            if not chunk:
                break
            chunks.append(chunk)
    finally:
        os.close(read_fd)
    data = b"".join(chunks)
    width = int(result["width"])
    height = int(result["height"])
    stride = int(result["stride"])
    fmt = int(result["format"])
    if fmt != 6:
        raise RuntimeError(
            f"KWin ScreenShot2 returned unexpected pixel format {fmt} "
            "(expected 6 = QImage::Format_RGB32)"
        )
    if width <= 0 or height <= 0 or stride < width * 4:
        raise RuntimeError(
            f"KWin ScreenShot2 returned invalid geometry {width}x{height} stride={stride}"
        )
    if len(data) != stride * height:
        raise RuntimeError(
            f"KWin ScreenShot2 returned {len(data)} bytes, expected {stride * height} "
            f"for {width}x{height} stride {stride}"
        )
    return encode_png(width, height, data, stride)


def cmd_screenshot() -> int:
    try:
        png = capture_workspace_png()
    except Exception as exc:
        return fail(f"capture failed: {exc}")
    sys.stdout.buffer.write(png)
    sys.stdout.buffer.flush()
    return 0


def cmd_windows() -> int:
    try:
        windows = query_windows()
    except Exception as exc:
        return fail(f"window query failed: {exc}")
    print(json.dumps(windows))
    return 0


def cmd_launch(args: list[str]) -> int:
    log_path = None
    index = 0
    while index < len(args):
        token = args[index]
        if token == "--":
            index += 1
            break
        if token == "--log":
            if index + 1 >= len(args):
                return fail("launch: --log requires a value")
            log_path = args[index + 1]
            index += 2
            continue
        if token.startswith("--log="):
            log_path = token.split("=", 1)[1]
            index += 1
            continue
        break
    command = args[index:]
    if log_path is None:
        return fail("launch: --log is required")
    if not command:
        return fail("launch: no application given")

    log_dir = os.path.dirname(log_path)
    if log_dir:
        os.makedirs(log_dir, exist_ok=True)

    def emit(payload: dict, code: int) -> int:
        print(json.dumps(payload), flush=True)
        return code

    try:
        log_fh = open(log_path, "wb")
    except OSError as exc:
        return emit(
            {"ok": False, "error": f"could not open log file {log_path}: {exc}", "log": log_path},
            1,
        )
    try:
        launch_env = dict(os.environ)
        launch_env.pop("PYTHONPATH", None)
        proc = subprocess.Popen(
            command,
            stdin=subprocess.DEVNULL,
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            close_fds=True,
            env=launch_env,
        )
    except OSError as exc:
        log_fh.close()
        try:
            with open(log_path, "ab") as fh:
                fh.write(f"sandbox-ctl: failed to execute {command!r}: {exc}\n".encode())
        except OSError:
            pass
        return emit(
            {
                "ok": False,
                "error": f"could not execute {command[0]!r}: {exc}",
                "log": log_path,
            },
            1,
        )
    log_fh.close()
    pid = proc.pid
    deadline = time.monotonic() + LAUNCH_TIMEOUT_SECONDS
    last_query_error = None
    while time.monotonic() < deadline:
        try:
            windows = query_windows(timeout=1.5)
            last_query_error = None
            for window in windows:
                if window["pid"] == pid:
                    return emit(
                        {"ok": True, "pid": pid, "window": window, "log": log_path},
                        0,
                    )
        except Exception as exc:
            last_query_error = str(exc)
        returncode = proc.poll()
        if returncode is not None:
            return emit(
                {
                    "ok": False,
                    "error": (
                        f"process exited with status {returncode} before showing a window"
                    ),
                    "exit_status": returncode,
                    "log": log_path,
                },
                1,
            )
        time.sleep(0.25)
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            proc.kill()
            try:
                proc.wait(timeout=1.0)
            except subprocess.TimeoutExpired:
                pass
    detail = f" ({last_query_error})" if last_query_error else ""
    return emit(
        {
            "ok": False,
            "error": (
                f"timed out after {LAUNCH_TIMEOUT_SECONDS:.0f}s waiting for a window "
                f"belonging to pid {pid}{detail}"
            ),
            "log": log_path,
        },
        1,
    )


def main(argv: list[str]) -> int:
    if not argv:
        return fail("usage: python3 -m kde_sandbox.sandbox_ctl <screenshot|windows|launch> ...", 2)
    command, rest = argv[0], argv[1:]
    try:
        if command == "screenshot":
            return cmd_screenshot()
        if command == "windows":
            return cmd_windows()
        if command == "launch":
            return cmd_launch(rest)
        return fail(f"unknown subcommand {command!r}", 2)
    except Exception as exc:
        return fail(f"{command} failed: {exc}")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
