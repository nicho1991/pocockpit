#!/usr/bin/env python3
"""Persistent virtual keyboard Input Helper for a Sandbox.

Runs as uid 1000 inside the Sandbox under the outer headless sway environment.
Holds one zwp_virtual_keyboard_v1 device open for the Sandbox lifetime with a
memfd-backed keymap and serves JSON-line requests on a Unix socket under
/run/kde-sandbox.  Emits real evdev keycodes so nested KWin decodes them with
its own US XKB layout (KWin ignores the uploaded virtual-keyboard keymap).
Uses only the Python standard library.
"""

from __future__ import annotations

import argparse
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
    serve,
)

LOG_PREFIX = "keyboard-helper"

MODIFIERS = {"ctrl": 29, "shift": 42, "alt": 56, "super": 125}

BASE_KEYCODES: dict[str, int] = {}
for _i, _ch in enumerate("1234567890"):
    BASE_KEYCODES[_ch] = 2 + _i
for _i, _ch in enumerate("qwertyuiop"):
    BASE_KEYCODES[_ch] = 16 + _i
for _i, _ch in enumerate("asdfghjkl"):
    BASE_KEYCODES[_ch] = 30 + _i
for _i, _ch in enumerate("zxcvbnm"):
    BASE_KEYCODES[_ch] = 44 + _i
BASE_KEYCODES.update(
    {
        " ": 57,
        "-": 12,
        "=": 13,
        "[": 26,
        "]": 27,
        ";": 39,
        "'": 40,
        "`": 41,
        "\\": 43,
        ",": 51,
        ".": 52,
        "/": 53,
    }
)

SHIFTED_CHARS = {
    "!": "1",
    "@": "2",
    "#": "3",
    "$": "4",
    "%": "5",
    "^": "6",
    "&": "7",
    "*": "8",
    "(": "9",
    ")": "0",
    "_": "-",
    "+": "=",
    "{": "[",
    "}": "]",
    ":": ";",
    '"': "'",
    "~": "`",
    "|": "\\",
    "<": ",",
    ">": ".",
    "?": "/",
}

NAMED_KEYS = {
    "return": 28,
    "tab": 15,
    "escape": 1,
    "backspace": 14,
    "delete": 111,
    "left": 105,
    "right": 106,
    "up": 103,
    "down": 108,
    "home": 102,
    "end": 107,
    "f1": 59,
    "f2": 60,
    "f3": 61,
    "f4": 62,
    "f5": 63,
    "f6": 64,
    "f7": 65,
    "f8": 66,
    "f9": 67,
    "f10": 68,
    "f11": 87,
    "f12": 88,
}
# Minimal XKB keymap handed to the compositor.  KWin ignores it and decodes
# evdev keycodes with its own US layout, but wlroots requires a valid text
# keymap and mmaps the fd before accepting key events.
KEYMAP = b"""xkb_keymap {
xkb_keycodes "min" { minimum = 8; maximum = 255; <I1> = 8; <I2> = 9; };
xkb_types "min" { type "ONE_LEVEL" { modifiers = none; level_name[Level1] = "Any"; }; };
xkb_compatibility "min" { };
xkb_symbols "min" { key <I1> { [ a ] }; key <I2> { [ b ] }; };
};
"""


def log(message: str) -> None:
    log_core(LOG_PREFIX, message)


def char_key(ch: str) -> tuple[int, bool]:
    """Return (evdev keycode, needs_shift) for one printable ASCII character."""
    code = ord(ch)
    if code == 0x0A:
        raise ValueError(
            "newline is not supported; send 'key Return' for a newline. "
            "Only printable ASCII (0x20-0x7E) and spaces are accepted"
        )
    if code < 0x20 or code == 0x7F:
        raise ValueError(
            f"control character {ch!r} (0x{code:02x}) is not supported; "
            "only printable ASCII (0x20-0x7E) and spaces are accepted"
        )
    if code > 0x7E:
        raise ValueError(
            f"non-ASCII character {ch!r} (U+{code:04X}) is not supported; "
            "only printable ASCII (0x20-0x7E) and spaces are accepted"
        )
    if ch in SHIFTED_CHARS:
        return BASE_KEYCODES[SHIFTED_CHARS[ch]], True
    if "A" <= ch <= "Z":
        return BASE_KEYCODES[ch.lower()], True
    if ch in BASE_KEYCODES:
        return BASE_KEYCODES[ch], False
    raise ValueError(
        f"character {ch!r} (U+{code:04X}) has no US evdev mapping; "
        "only printable ASCII (0x20-0x7E) and spaces are accepted"
    )


def validate_text(text) -> str:
    if not isinstance(text, str):
        raise ValueError("type request requires a string 'text' field")
    for ch in text:
        char_key(ch)
    return text


def resolve_key(raw) -> int:
    if not isinstance(raw, str) or not raw:
        raise ValueError(
            "missing key; expected a letter, digit, or one of: Return, Tab, Escape, "
            "Backspace, Delete, Left, Right, Up, Down, Home, End, F1-F12"
        )
    name = raw.lower()
    if name in NAMED_KEYS:
        return NAMED_KEYS[name]
    if len(name) == 1:
        if "a" <= name <= "z":
            return BASE_KEYCODES[name]
        if "0" <= name <= "9":
            return BASE_KEYCODES[name]
    raise ValueError(
        f"unsupported key {raw!r}; expected a letter (a-z), digit (0-9), or one of: "
        "Return, Tab, Escape, Backspace, Delete, Left, Right, Up, Down, Home, End, F1-F12"
    )


def validate_modifiers(raw) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("key request 'modifiers' must be a list")
    modifiers: list[str] = []
    for item in raw:
        name = str(item).lower()
        if name not in MODIFIERS:
            raise ValueError(
                f"unknown modifier {item!r}; expected ctrl, shift, alt, or super"
            )
        if name in modifiers:
            raise ValueError(f"duplicate modifier {name!r}")
        modifiers.append(name)
    return modifiers


class VirtualKeyboard:
    def __init__(self, display: str, sway_socket: str) -> None:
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
            if interface == "zwp_virtual_keyboard_manager_v1" and manager is None:
                manager = (name, interface, min(version, 1))
            elif interface == "wl_seat" and seat is None:
                seat = (name, interface, min(version, 1))
        if manager is None:
            raise WaylandError(
                "outer sway does not expose zwp_virtual_keyboard_manager_v1"
            )
        if seat is None:
            raise WaylandError("outer sway does not expose a wl_seat")
        c.events = []
        manager_id = c.new_id
        c.new_id += 1
        seat_id = c.new_id
        c.new_id += 1
        c.bind(registry, manager, manager_id)
        c.bind(registry, seat, seat_id)
        c.sync()
        vkb = c.new_id
        c.new_id += 1
        c.send(manager_id, 0, struct.pack("<II", seat_id, vkb))
        c.sync()
        self.vkb = vkb
        keymap_fd = os.memfd_create("kde-sandbox-keymap")
        try:
            os.write(keymap_fd, KEYMAP)
            os.lseek(keymap_fd, 0, os.SEEK_SET)
            c.send(vkb, 0, struct.pack("<II", 1, len(KEYMAP)), fd=keymap_fd)
        finally:
            os.close(keymap_fd)
        c.sync()
        # KWin binds wl_keyboard after wl_seat.capabilities(keyboard) arrives;
        # keep the virtual keyboard alive and give clients time to bind it.
        time.sleep(0.25)

    def _focus_outer(self) -> None:
        focus_kwin_toplevel(self.sway_socket)

    def _key(self, code: int, state: int) -> None:
        self.conn.send(self.vkb, 1, struct.pack("<III", now_ms(), code, state))

    def tap(self, code: int, modifiers: list[str] | tuple[str, ...] = ()) -> None:
        pressed: list[int] = []
        key_down = False
        try:
            for name in modifiers:
                mod_code = MODIFIERS[name]
                self._key(mod_code, 1)
                pressed.append(mod_code)
            if pressed:
                self.conn.sync()
                time.sleep(0.005)
            self._key(code, 1)
            key_down = True
            self.conn.sync()
            time.sleep(0.02)
            self._key(code, 0)
            key_down = False
            self.conn.sync()
            time.sleep(0.02)
        finally:
            try:
                if key_down:
                    self._key(code, 0)
                for mod_code in reversed(pressed):
                    self._key(mod_code, 0)
                if pressed or key_down:
                    self.conn.sync()
                    time.sleep(0.005)
            except Exception:
                pass

    def type_text(self, text: str) -> None:
        validate_text(text)
        for ch in text:
            code, needs_shift = char_key(ch)
            self.tap(code, ["shift"] if needs_shift else ())

    def handle(self, request: dict) -> None:
        action = request.get("action")
        if action == "type":
            text = validate_text(request.get("text"))
            self._focus_outer()
            self.type_text(text)
            return
        if action == "key":
            mods = validate_modifiers(request.get("modifiers"))
            key = request.get("key")
            code = resolve_key(key)
            self._focus_outer()
            self.tap(code, mods)
            return
        raise ValueError(f"unsupported keyboard action {action!r}")

    def close(self) -> None:
        try:
            self.conn.send(self.vkb, 3, b"")  # destroy virtual keyboard
            self.conn.sync()
        except Exception:
            pass
        try:
            self.conn.sock.close()
        except Exception:
            pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", default="/run/kde-sandbox/keyboard-input.sock")
    parser.add_argument("--sway-socket", default=os.environ.get("SWAYSOCK", ""))
    parser.add_argument("--display", default=os.environ.get("WAYLAND_DISPLAY", ""))
    args = parser.parse_args()
    if not args.display:
        log("missing --display / WAYLAND_DISPLAY for outer sway")
        return 1
    try:
        keyboard = VirtualKeyboard(args.display, args.sway_socket)
    except Exception as exc:
        log(f"failed to create persistent virtual keyboard: {exc}")
        return 1
    try:
        return serve(keyboard, args.socket, LOG_PREFIX)
    except Exception as exc:
        log(f"server failed: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
