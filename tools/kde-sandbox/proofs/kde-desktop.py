#!/usr/bin/env python3
"""Clean Fedora 43 KDE desktop proof for the KDE Sandbox Harness.

Starts a Sandbox, waits for Nested Desktop readiness, asserts the Plasma shell
renders and no app windows are present, captures a clean Nested Desktop PNG via
inner KWin ScreenShot2, writes and prints a manifest, and stops the Sandbox on
exit (success or failure). Outbox artifacts are preserved.

Usage:
  ./tools/kde-sandbox/proofs/kde-desktop.py [--name SLUG] [--out DIR]

Defaults:
  --name  kde-desktop-proof
  --out   ~/.cache/kde-sandbox/<name>/out

The proof PNG is evidence for the PR description and must not be committed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
import time
import zlib
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOL_DIR = HERE.parent
HARNESS = TOOL_DIR / "kde-harness"
DEFAULT_NAME = "kde-desktop-proof"
PROOF_PNG_NAME = "kde-desktop-proof.png"
PROOF_MANIFEST_NAME = "kde-desktop-proof-manifest.json"
NESTED_SIZE = (1280, 800)
PANEL_STRIP_HEIGHT = 40
NON_BLACK_THRESHOLD = 1000
MIN_UNIQUE_COLORS = 10
MIN_PANEL_STRIP_COLORS = 20
MIN_PANEL_NEUTRAL_FRACTION = 0.5
MIN_WALLPAPER_TOP_FRACTION = 0.3
MIN_PANEL_STRIP_FRACTION = 0.95
EXPECTED_UID = "1000"
SLUG_RE = re.compile(r"[a-z0-9][a-z0-9-]*")
SHELL_PROCESSES = (
    ("plasmashell", r"^plasmashell$"),
    ("kwin_wayland", r"^kwin_wayland "),
    ("kded6", r"^kded6$"),
    ("kactivitymanagerd", r"^/usr/libexec/kactivitymanagerd$"),
)


class ProofError(Exception):
    pass


def run_command(
    args: list[str], *, what: str, input_text: str | None = None
) -> subprocess.CompletedProcess:
    proc = subprocess.run(args, input=input_text, capture_output=True, text=True)
    if proc.returncode != 0:
        raise ProofError(
            f"{what} failed (rc={proc.returncode})\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return proc


def harness(*args: str, what: str, input_text: str | None = None) -> subprocess.CompletedProcess:
    return run_command([str(HARNESS), *args], what=what, input_text=input_text)


def pass_msg(message: str) -> None:
    print(f"PASS: {message}", flush=True)


def fail_msg(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr, flush=True)


def podman_inspect_container(cname: str) -> dict:
    proc = run_command(["podman", "inspect", cname], what=f"podman inspect {cname}")
    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ProofError(f"could not parse podman inspect output for {cname}: {exc}") from exc
    if not isinstance(data, list) or not data:
        raise ProofError(f"podman inspect {cname} returned no container data")
    return data[0]


def list_windows(name: str) -> list[dict]:
    proc = harness("windows", "--name", name, what="list Nested Desktop windows")
    try:
        windows = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ProofError(f"windows returned invalid JSON: {proc.stdout!r}") from exc
    if not isinstance(windows, list):
        raise ProofError(f"windows returned unexpected payload: {windows!r}")
    return windows


def find_plasma_surfaces(windows: list[dict]) -> tuple[dict, dict] | None:
    plasma = [
        w for w in windows
        if "plasmashell" in str(w.get("app_id", "")).lower()
    ]
    desktop = [
        w for w in plasma
        if w["rect"]["x"] == 0
        and w["rect"]["y"] == 0
        and w["rect"]["width"] >= NESTED_SIZE[0] - 80
        and w["rect"]["height"] >= NESTED_SIZE[1] - 100
    ]
    panel = [
        w for w in plasma
        if w["rect"]["y"] > 0
        and w["rect"]["width"] >= 1024
        and w["rect"]["height"] >= 20
        and NESTED_SIZE[1] - 20
        <= w["rect"]["y"] + w["rect"]["height"]
        <= NESTED_SIZE[1]
    ]
    if not desktop or not panel:
        return None
    return desktop[0], panel[0]


def plasma_surfaces(windows: list[dict]) -> tuple[dict, dict]:
    surfaces = find_plasma_surfaces(windows)
    if surfaces is None:
        raise ProofError(
            "Plasma shell desktop and bottom panel surfaces are not both visible: "
            f"{json.dumps(windows)}"
        )
    return surfaces


def wait_for_windows(name: str, predicate, what: str, timeout: float = 15.0) -> list[dict]:
    deadline = time.monotonic() + timeout
    last: list[dict] = []
    while time.monotonic() < deadline:
        last = list_windows(name)
        if predicate(last):
            return last
        time.sleep(0.2)
    raise ProofError(f"{what}: windows did not match within {timeout:.0f}s: {json.dumps(last)}")


def read_png_pixels(path: Path) -> tuple[int, int, bytearray]:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ProofError(f"{path} is not a PNG file")
    pos = 8
    idat = bytearray()
    width = height = 0
    color_type = 0
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", body)
            if depth != 8 or color_type not in (2, 6) or interlace != 0:
                raise ProofError(
                    f"unsupported PNG format depth={depth} color={color_type} interlace={interlace}"
                )
        elif tag == b"IDAT":
            idat.extend(body)
        elif tag == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    prev = bytearray(stride)
    pixels = bytearray()
    offset = 0
    for _ in range(height):
        filt = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        if filt == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif filt == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif filt == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif filt == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        elif filt != 0:
            raise ProofError(f"invalid PNG filter type {filt}")
        prev = line
        if bpp == 3:
            pixels.extend(line)
        else:
            rgb = bytearray(width * 3)
            rgb[0::3] = line[0::4]
            rgb[1::3] = line[1::4]
            rgb[2::3] = line[2::4]
            pixels.extend(rgb)
    return width, height, pixels


def region_pixel_stats(
    width: int, height: int, pixels: bytearray, rect: dict
) -> dict[str, int]:
    x0 = max(0, int(rect["x"]))
    y0 = max(0, int(rect["y"]))
    x1 = min(width, int(rect["x"]) + int(rect["width"]))
    y1 = min(height, int(rect["y"]) + int(rect["height"]))
    nonblack = 0
    neutral_bright = 0
    neutral_dark = 0
    colors: set[tuple[int, int, int]] = set()
    for y in range(y0, y1):
        row = y * width * 3
        for x in range(x0, x1):
            i = row + x * 3
            r, g, b = pixels[i], pixels[i + 1], pixels[i + 2]
            if r or g or b:
                nonblack += 1
                if len(colors) < 4096:
                    colors.add((r, g, b))
            lum = (r + g + b) / 3
            spread = max(r, g, b) - min(r, g, b)
            if lum > 195 and spread < 18:
                neutral_bright += 1
            if lum < 60 and spread < 18:
                neutral_dark += 1
    return {
        "non_black_pixels": nonblack,
        "unique_colors": len(colors),
        "total_pixels": (x1 - x0) * (y1 - y0),
        "neutral_bright_pixels": neutral_bright,
        "neutral_dark_pixels": neutral_dark,
    }


def sandbox_process_pids(name: str, pattern: str) -> list[int]:
    proc = subprocess.run(
        [str(HARNESS), "run", "--name", name, "--", "pgrep", "-f", pattern],
        capture_output=True,
        text=True,
    )
    if proc.returncode == 1:
        return []
    if proc.returncode != 0:
        raise ProofError(
            f"pgrep -f {pattern!r} in Sandbox '{name}' failed (rc={proc.returncode}): "
            f"{proc.stderr.strip()}"
        )
    return [int(token) for token in proc.stdout.split() if token.strip()]


def shell_process_uid(name: str, label: str, pattern: str) -> tuple[int, str]:
    pids = sandbox_process_pids(name, pattern)
    if not pids:
        raise ProofError(f"{label} process is not running in Sandbox '{name}'")
    pid = pids[0]
    proc = harness(
        "run", "--name", name, "--", "ps", "-o", "uid=", "-p", str(pid),
        what=f"verify {label} process uid",
    )
    uid = proc.stdout.strip()
    if uid != EXPECTED_UID:
        raise ProofError(f"{label} pid {pid} runs as uid {uid!r}, expected {EXPECTED_UID}")
    return pid, uid


def stop_sandbox(name: str) -> None:
    harness("stop", "--name", name, what=f"stop Sandbox '{name}'")
    exists = subprocess.run(
        ["podman", "container", "exists", f"kde-sandbox-{name}"],
        capture_output=True,
        text=True,
    )
    if exists.returncode == 0:
        raise ProofError(f"container kde-sandbox-{name} still exists after stop")
    if exists.returncode not in (0, 1):
        raise ProofError(
            f"podman container exists failed for kde-sandbox-{name}: {exists.stderr.strip()}"
        )


def run_proof(name: str, outbox: Path) -> None:
    png_path = (outbox / PROOF_PNG_NAME).resolve()
    manifest_path = (outbox / PROOF_MANIFEST_NAME).resolve()
    for stale in (png_path, manifest_path):
        try:
            stale.unlink()
        except FileNotFoundError:
            pass

    harness("stop", "--name", name, what=f"pre-run stop of Sandbox '{name}'")

    start = harness(
        "start", "--name", name, "--out", str(outbox),
        what=f"start Sandbox '{name}' with --out",
    )
    if "Nested Desktop: ready" not in start.stdout:
        raise ProofError(f"start did not report Nested Desktop readiness: {start.stdout!r}")
    if str(outbox) not in start.stdout:
        raise ProofError(f"start did not print resolved Outbox {outbox}: {start.stdout!r}")
    pass_msg(f"started Sandbox '{name}'; Nested Desktop ready with Outbox {outbox} -> /out")

    info = podman_inspect_container(f"kde-sandbox-{name}")
    full_id = str(info.get("Id") or "")
    if not full_id:
        raise ProofError(f"podman inspect returned no container ID: {info}")
    short_id = full_id[:12]
    if short_id not in start.stdout:
        raise ProofError(
            f"start output did not report container short ID {short_id}: {start.stdout!r}"
        )
    pass_msg(
        f"container kde-sandbox-{name} full ID {full_id} (short {short_id}) verified via podman inspect"
    )

    shell_pids: dict[str, int] = {}
    for label, pattern in SHELL_PROCESSES:
        pid, uid = shell_process_uid(name, label, pattern)
        shell_pids[label] = pid
        pass_msg(f"{label} process pid {pid} running as uid {uid}")

    welcome_pids = sandbox_process_pids(name, "plasma-welcome")
    if welcome_pids:
        raise ProofError(f"plasma-welcome process is running in Sandbox '{name}': {welcome_pids}")

    windows = wait_for_windows(
        name,
        lambda ws: find_plasma_surfaces(ws) is not None,
        "Plasma desktop and bottom panel surfaces",
    )
    desktop_surface, panel_surface = plasma_surfaces(windows)
    desktop_rect = desktop_surface["rect"]
    panel_rect = panel_surface["rect"]
    non_shell_windows = [
        window
        for window in windows
        if "plasmashell" not in str(window.get("app_id", "")).lower()
    ]
    if non_shell_windows:
        raise ProofError(
            f"clean desktop has non-shell window(s): {json.dumps(non_shell_windows)}"
        )
    pass_msg(
        f"Plasma shell renders: desktop surface {desktop_rect}, bottom panel surface "
        f"{panel_rect}; no non-shell windows present"
    )

    target_png = png_path
    shot = harness(
        "screenshot", "--name", name, str(target_png),
        what="capture clean Nested Desktop PNG via inner KWin ScreenShot2",
    )
    if shot.stdout.strip() != str(target_png):
        raise ProofError(f"screenshot stdout did not report {target_png}: {shot.stdout!r}")
    if not target_png.is_file():
        raise ProofError(f"proof PNG was not written: {target_png}")
    captured_at = datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
        "+00:00", "Z"
    )

    width, height, pixels = read_png_pixels(target_png)
    if (width, height) != NESTED_SIZE:
        raise ProofError(f"proof PNG dimensions {width}x{height}, expected {NESTED_SIZE}")

    total_pixels = width * height
    full_stats = region_pixel_stats(
        width, height, pixels, {"x": 0, "y": 0, "width": width, "height": height}
    )
    if full_stats["non_black_pixels"] <= NON_BLACK_THRESHOLD:
        raise ProofError(f"proof PNG appears blank: {full_stats}")
    if full_stats["unique_colors"] < MIN_UNIQUE_COLORS:
        raise ProofError(f"proof PNG has too few colors: {full_stats}")

    desktop_top_rect = {"x": 0, "y": 0, "width": width, "height": 100}
    desktop_top_stats = region_pixel_stats(width, height, pixels, desktop_top_rect)
    if (
        desktop_top_stats["non_black_pixels"]
        <= MIN_WALLPAPER_TOP_FRACTION * desktop_top_stats["total_pixels"]
        or desktop_top_stats["unique_colors"] < MIN_UNIQUE_COLORS
    ):
        raise ProofError(f"Plasma wallpaper/top desktop strip not rendered: {desktop_top_stats}")

    panel_strip_rect = {
        "x": 0,
        "y": height - PANEL_STRIP_HEIGHT,
        "width": width,
        "height": PANEL_STRIP_HEIGHT,
    }
    panel_strip = region_pixel_stats(width, height, pixels, panel_strip_rect)
    panel_neutral = max(
        panel_strip["neutral_bright_pixels"], panel_strip["neutral_dark_pixels"]
    )
    if (
        panel_strip["non_black_pixels"] < MIN_PANEL_STRIP_FRACTION * panel_strip["total_pixels"]
        or panel_strip["unique_colors"] < MIN_PANEL_STRIP_COLORS
        or panel_neutral < MIN_PANEL_NEUTRAL_FRACTION * panel_strip["total_pixels"]
    ):
        raise ProofError(f"Plasma bottom panel/dock/tray strip not rendered: {panel_strip}")

    desktop_region = region_pixel_stats(width, height, pixels, desktop_rect)
    if (
        desktop_region["non_black_pixels"] <= NON_BLACK_THRESHOLD
        or desktop_region["unique_colors"] < MIN_UNIQUE_COLORS
    ):
        raise ProofError(
            f"Plasma desktop surface region not rendered: {desktop_region} (rect {desktop_rect})"
        )
    panel_region = region_pixel_stats(width, height, pixels, panel_rect)
    if (
        panel_region["non_black_pixels"] <= NON_BLACK_THRESHOLD
        or panel_region["unique_colors"] < MIN_UNIQUE_COLORS
    ):
        raise ProofError(
            f"Plasma panel surface region not rendered: {panel_region} (rect {panel_rect})"
        )

    png_sha256 = hashlib.sha256(target_png.read_bytes()).hexdigest()
    manifest = {
        "sandbox_name": name,
        "container_name": f"kde-sandbox-{name}",
        "container_id": full_id,
        "container_short_id": short_id,
        "captured_at": captured_at,
        "png_path": str(target_png),
        "png_outbox_path": f"/out/{PROOF_PNG_NAME}",
        "png_sha256": png_sha256,
        "png_size_bytes": target_png.stat().st_size,
        "png_dimensions": {"width": width, "height": height},
        "total_pixels": total_pixels,
        "non_black_pixels": full_stats["non_black_pixels"],
        "non_black_percent": round(
            100.0 * full_stats["non_black_pixels"] / total_pixels, 4
        ),
        "unique_colors": full_stats["unique_colors"],
        "non_black_threshold": NON_BLACK_THRESHOLD,
        "shell_processes": shell_pids,
        "shell_process_uid": 1000,
        "shell_window_count": len(windows),
        "non_shell_windows": [],
        "plasma_desktop_rect": desktop_rect,
        "plasma_panel_rect": panel_rect,
        "desktop_region_non_black_pixels": desktop_region["non_black_pixels"],
        "desktop_region_unique_colors": desktop_region["unique_colors"],
        "panel_region_non_black_pixels": panel_region["non_black_pixels"],
        "panel_region_unique_colors": panel_region["unique_colors"],
        "panel_strip_rect": panel_strip_rect,
        "panel_strip_non_black_pixels": panel_strip["non_black_pixels"],
        "panel_strip_unique_colors": panel_strip["unique_colors"],
        "panel_strip_neutral_fraction": round(
            panel_neutral / panel_strip["total_pixels"], 4
        ),
        "wallpaper_top_rect": desktop_top_rect,
        "wallpaper_top_non_black_pixels": desktop_top_stats["non_black_pixels"],
        "wallpaper_top_unique_colors": desktop_top_stats["unique_colors"],
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    pass_msg(
        f"captured clean desktop PNG {target_png} ({width}x{height}, "
        f"non-black={full_stats['non_black_pixels']}/{total_pixels} "
        f"({manifest['non_black_percent']}%), colors={full_stats['unique_colors']}, "
        f"sha256={png_sha256})"
    )
    pass_msg(
        f"rendered regions verified: desktop {desktop_rect} non-black="
        f"{desktop_region['non_black_pixels']} colors={desktop_region['unique_colors']}; "
        f"panel {panel_rect} non-black={panel_region['non_black_pixels']} "
        f"colors={panel_region['unique_colors']}; panel strip {panel_strip_rect} "
        f"non-black={panel_strip['non_black_pixels']} "
        f"colors={panel_strip['unique_colors']} neutral={manifest['panel_strip_neutral_fraction']}"
    )

    loaded = json.loads(manifest_path.read_text())
    if loaded != manifest:
        raise ProofError(f"written manifest does not match computed manifest: {loaded}")
    if hashlib.sha256(target_png.read_bytes()).hexdigest() != loaded["png_sha256"]:
        raise ProofError("manifest png_sha256 does not match the produced PNG")
    if podman_inspect_container(f"kde-sandbox-{name}").get("Id") != loaded["container_id"]:
        raise ProofError("manifest container_id does not match the running container")
    if loaded["sandbox_name"] != name:
        raise ProofError("manifest Sandbox Name mismatch")
    if loaded["container_short_id"] != loaded["container_id"][:12]:
        raise ProofError("manifest short container ID does not match full container ID")
    if loaded["png_dimensions"] != {"width": width, "height": height}:
        raise ProofError("manifest PNG dimensions mismatch")
    if loaded["non_black_pixels"] != full_stats["non_black_pixels"]:
        raise ProofError("manifest non-black pixel stats mismatch")
    if loaded["non_shell_windows"]:
        raise ProofError("manifest reports non-shell windows on a clean desktop")
    if loaded["shell_window_count"] != len(windows):
        raise ProofError("manifest shell window count mismatch")
    pass_msg("manifest verified against produced PNG (SHA-256) and running container ID")
    pass_msg(f"wrote manifest {manifest_path}")
    print(f"Proof PNG: {target_png}", flush=True)
    print(f"Manifest: {manifest_path}", flush=True)
    print("Capture manifest (JSON):", flush=True)
    print(json.dumps(loaded, indent=2, sort_keys=True), flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Capture a clean Fedora 43 KDE desktop proof in a KDE Sandbox: start a "
            "Sandbox, wait for readiness, assert the Plasma shell renders with no app "
            "windows, capture the Nested Desktop PNG, and write a manifest."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Example:\n"
            "  ./tools/kde-sandbox/proofs/kde-desktop.py\n"
            "  ./tools/kde-sandbox/proofs/kde-desktop.py --name proof-1 --out /tmp/proof-out\n\n"
            "The Sandbox is stopped on exit; Outbox artifacts are preserved. Do not commit the\n"
            "proof PNG; attach it to the PR description as evidence."
        ),
    )
    parser.add_argument(
        "--name",
        default=DEFAULT_NAME,
        help=f"Sandbox Name (default: {DEFAULT_NAME})",
    )
    parser.add_argument(
        "--out",
        default=None,
        help="host Outbox directory (default: ~/.cache/kde-sandbox/<name>/out)",
    )
    args = parser.parse_args()
    if not SLUG_RE.fullmatch(args.name):
        fail_msg(
            f"invalid Sandbox Name {args.name!r}: expected lowercase slug matching "
            "[a-z0-9][a-z0-9-]*"
        )
        return 2

    outbox = (
        Path(os.path.expanduser(args.out)).resolve()
        if args.out is not None
        else (Path.home() / ".cache" / "kde-sandbox" / args.name / "out").resolve()
    )
    sandbox_touched = False
    exit_code = 0
    try:
        if not HARNESS.is_file():
            raise ProofError(f"Harness CLI not found at {HARNESS}")
        sandbox_touched = True
        run_proof(args.name, outbox)
    except Exception as exc:
        fail_msg(str(exc))
        exit_code = 1
    finally:
        if sandbox_touched:
            try:
                stop_sandbox(args.name)
                if exit_code == 0:
                    pass_msg(
                        f"stopped Sandbox '{args.name}'; no kde-sandbox-{args.name} container remains"
                    )
                else:
                    print(
                        f"INFO: stopped Sandbox '{args.name}'; no kde-sandbox-{args.name} container remains",
                        flush=True,
                    )
            except Exception as exc:
                fail_msg(f"cleanup failed: {exc}")
                exit_code = 1
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
