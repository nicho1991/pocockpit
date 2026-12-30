#!/usr/bin/env python3
"""In-container helper for Nested Desktop screenshot, window query, and launch.

Invoked by the host Harness via podman exec with the Sandbox runtime state
directory mounted at /run/kde-sandbox.  Uses only python3-dbus, python3-gobject,
and the Python standard library.
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import signal
import struct
import subprocess
import sys
import time
import zlib

LAUNCH_TIMEOUT_SECONDS = 10.0
RECORD_MIN_DURATION_SECONDS = 1
RECORD_MAX_DURATION_SECONDS = 30
RECORD_MIN_FPS = 2
RECORD_MAX_FPS = 15
RECORD_ENCODER_FINALISE_TIMEOUT_SECONDS = 20.0
RECORD_TERMINAL_STATES = frozenset({"completed", "failed"})


def frame_budget(duration: int, fps: int) -> int:
    if (
        not isinstance(duration, int)
        or isinstance(duration, bool)
        or not RECORD_MIN_DURATION_SECONDS <= duration <= RECORD_MAX_DURATION_SECONDS
    ):
        raise ValueError(
            f"duration must be an integer from {RECORD_MIN_DURATION_SECONDS} to "
            f"{RECORD_MAX_DURATION_SECONDS} seconds"
        )
    if (
        not isinstance(fps, int)
        or isinstance(fps, bool)
        or not RECORD_MIN_FPS <= fps <= RECORD_MAX_FPS
    ):
        raise ValueError(f"fps must be an integer from {RECORD_MIN_FPS} to {RECORD_MAX_FPS}")
    return duration * fps


def encoder_args(width: int, height: int, fps: int, target: str) -> list[str]:
    if width <= 0 or height <= 0:
        raise ValueError(f"invalid frame geometry {width}x{height}")
    if fps <= 0:
        raise ValueError(f"invalid frame rate {fps}")
    return [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgra",
        "-s",
        f"{width}x{height}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-c:v",
        "libvpx-vp9",
        "-deadline",
        "realtime",
        "-cpu-used",
        "5",
        "-row-mt",
        "1",
        "-b:v",
        "1200k",
        "-pix_fmt",
        "yuv420p",
        "-an",
        target,
    ]


def pack_frame(data: bytes, width: int, height: int, stride: int) -> bytes:
    row_bytes = width * 4
    if width <= 0 or height <= 0 or stride < row_bytes:
        raise ValueError(f"invalid frame layout {width}x{height} stride={stride}")
    if len(data) < stride * height:
        raise ValueError(
            f"frame buffer holds {len(data)} bytes, expected at least {stride * height}"
        )
    if stride == row_bytes:
        return bytes(data[: row_bytes * height])
    packed = bytearray(row_bytes * height)
    for y in range(height):
        packed[y * row_bytes : (y + 1) * row_bytes] = data[
            y * stride : y * stride + row_bytes
        ]
    return bytes(packed)


def new_recording_status(
    pid: int, width: int, height: int, fps: int, duration: int, frames: int
) -> dict:
    return {
        "state": "recording",
        "pid": pid,
        "width": width,
        "height": height,
        "fps": fps,
        "duration": duration,
        "frames": frames,
        "bytes": 0,
        "error": None,
    }


def complete_recording_status(status: dict, frames: int, bytes_written: int) -> dict:
    if status.get("state") != "recording":
        raise ValueError(f"cannot complete a recording in state {status.get('state')!r}")
    return {**status, "state": "completed", "frames": frames, "bytes": bytes_written, "error": None}


def fail_recording_status(status: dict, error: str) -> dict:
    if status.get("state") in RECORD_TERMINAL_STATES:
        raise ValueError(f"cannot fail a recording in state {status.get('state')!r}")
    if not error:
        raise ValueError("a failed recording needs an error message")
    return {**status, "state": "failed", "error": error}


def recording_status_terminal(status: dict) -> bool:
    return status.get("state") in RECORD_TERMINAL_STATES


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


def capture_workspace_raw() -> tuple[int, int, int, bytes]:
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
    return width, height, stride, data


def capture_workspace_png() -> bytes:
    width, height, stride, data = capture_workspace_raw()
    return encode_png(width, height, data, stride)


def cmd_screenshot() -> int:
    try:
        png = capture_workspace_png()
    except Exception as exc:
        return fail(f"capture failed: {exc}")
    sys.stdout.buffer.write(png)
    sys.stdout.buffer.flush()
    return 0


def write_json_atomic(path: str, payload: dict) -> None:
    directory = os.path.dirname(path) or "."
    temp = os.path.join(directory, f".{os.path.basename(path)}.tmp-{os.getpid()}")
    with open(temp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, sort_keys=True)
        handle.write("\n")
    os.replace(temp, path)


def redirect_output(log_path: str | None) -> None:
    if not log_path:
        return
    directory = os.path.dirname(log_path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    fd = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.dup2(fd, 1)
        os.dup2(fd, 2)
    finally:
        if fd > 2:
            os.close(fd)


def wait_for_frame_deadline(
    target_time: float, stop_path: str | None, stop_requested: dict
) -> bool:
    while True:
        if stop_requested["flag"]:
            return True
        if stop_path and os.path.exists(stop_path):
            return True
        remaining = target_time - time.monotonic()
        if remaining <= 0:
            return False
        time.sleep(min(remaining, 0.05))


def cmd_record(args: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="sandbox_ctl record")
    parser.add_argument("--target", required=True)
    parser.add_argument("--fps", type=int, required=True)
    parser.add_argument("--duration", type=int, required=True)
    parser.add_argument("--status", required=True)
    parser.add_argument("--stop")
    parser.add_argument("--log")
    parsed = parser.parse_args(args)
    redirect_output(parsed.log)
    status = new_recording_status(
        os.getpid(), 0, 0, parsed.fps, parsed.duration, 0
    )
    stop_requested = {"flag": False}

    def handle_signal(_signum, _frame) -> None:
        stop_requested["flag"] = True

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)
    if parsed.stop and os.path.exists(parsed.stop):
        try:
            os.unlink(parsed.stop)
        except OSError:
            pass
    encoder = None
    try:
        budget = frame_budget(parsed.duration, parsed.fps)
        if shutil.which("ffmpeg") is None:
            raise RuntimeError(
                "encoder missing: ffmpeg is not installed in the Sandbox image "
                "(declare ffmpeg-free in the Sandbox Containerfile)"
            )
        width, height, stride, data = capture_workspace_raw()
        frame = pack_frame(data, width, height, stride)
        status = new_recording_status(
            os.getpid(), width, height, parsed.fps, parsed.duration, 1
        )
        encoder = subprocess.Popen(
            encoder_args(width, height, parsed.fps, parsed.target),
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        assert encoder.stdin is not None
        encoder.stdin.write(frame)
        encoder.stdin.flush()
        write_json_atomic(parsed.status, status)
        started = time.monotonic()
        frames = 1
        while frames < budget:
            if time.monotonic() - started >= parsed.duration:
                break
            if wait_for_frame_deadline(
                started + frames / parsed.fps, parsed.stop, stop_requested
            ):
                break
            if time.monotonic() - started >= parsed.duration:
                break
            next_width, next_height, next_stride, next_data = capture_workspace_raw()
            if (next_width, next_height) != (width, height):
                raise RuntimeError(
                    f"resolution changed: Nested Desktop resolution changed from "
                    f"{width}x{height} to {next_width}x{next_height}; recording aborted"
                )
            encoder.stdin.write(
                pack_frame(next_data, next_width, next_height, next_stride)
            )
            encoder.stdin.flush()
            frames += 1
        encoder.stdin.close()
        try:
            returncode = encoder.wait(timeout=RECORD_ENCODER_FINALISE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(
                "encoder failed: ffmpeg did not finalise within "
                f"{RECORD_ENCODER_FINALISE_TIMEOUT_SECONDS:.0f}s"
            ) from exc
        stderr = b""
        if encoder.stderr is not None:
            stderr = encoder.stderr.read()
        encoder = None
        if returncode != 0:
            detail = stderr.decode("utf-8", errors="replace").strip() or "no encoder output"
            raise RuntimeError(f"encoder failed: ffmpeg exited {returncode}: {detail}")
        if not os.path.isfile(parsed.target) or os.path.getsize(parsed.target) <= 0:
            raise RuntimeError("encoder failed: ffmpeg did not write the recording file")
        completed = complete_recording_status(
            status, frames, os.path.getsize(parsed.target)
        )
        write_json_atomic(parsed.status, completed)
        print(json.dumps(completed), flush=True)
        return 0
    except Exception as exc:
        if encoder is not None:
            try:
                if encoder.stdin is not None:
                    encoder.stdin.close()
            except Exception:
                pass
            encoder.kill()
            try:
                encoder.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                pass
        try:
            if os.path.isfile(parsed.target):
                os.unlink(parsed.target)
        except OSError:
            pass
        message = str(exc)
        current = status if status.get("state") == "recording" else new_recording_status(
            os.getpid(), 0, 0, parsed.fps, parsed.duration, 0
        )
        failed = fail_recording_status(current, message)
        try:
            write_json_atomic(parsed.status, failed)
        except OSError:
            pass
        print(f"sandbox-ctl: record failed: {message}", file=sys.stderr, flush=True)
        return 1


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


def cmd_a11y(args: list[str]) -> int:
    from . import accessibility

    return accessibility.main(args)


def main(argv: list[str]) -> int:
    if not argv:
        return fail(
            "usage: python3 -m kde_sandbox.sandbox_ctl "
            "<screenshot|record|windows|launch|a11y> ...",
            2,
        )
    command, rest = argv[0], argv[1:]
    try:
        if command == "screenshot":
            return cmd_screenshot()
        if command == "record":
            return cmd_record(rest)
        if command == "windows":
            return cmd_windows()
        if command == "launch":
            return cmd_launch(rest)
        if command == "a11y":
            return cmd_a11y(rest)
        return fail(f"unknown subcommand {command!r}", 2)
    except Exception as exc:
        return fail(f"{command} failed: {exc}")


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
