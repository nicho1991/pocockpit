#!/usr/bin/env python3
"""Container PID 1 for a Sandbox: start D-Bus, headless sway, nested KWin, and Plasma shell.

Run inside the Sandbox container as uid 1000.  The container's runtime state
directory is bind-mounted at /run/kde-sandbox; readiness, pids and the Nested
Desktop environment are written there for the host Harness.
"""

from __future__ import annotations

import glob
import json
import os
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

from .bounded_log import BoundedLogDrainer, BoundedLogFile, DEFAULT_MAX_BYTES

STATE_DIR = Path(os.environ.get("KDE_SANDBOX_STATE_DIR", "/run/kde-sandbox"))
PACKAGE_DIR = STATE_DIR / "kde_sandbox"
RUNTIME_DIR = Path(os.environ.get("XDG_RUNTIME_DIR", "/run/user/1000"))
LOG_DIR = Path(os.environ.get("KDE_SANDBOX_LOG_DIR", str(STATE_DIR / "logs")))
INNER_DISPLAY = "wayland-kwin"
READY_FILE = STATE_DIR / "nested-ready.json"
STOP_REQUESTED = False
KDE_PROFILE_XDG_CONFIG_DIRS = "/etc/xdg:/usr/share/kde-settings/kde-profile/default/xdg"
KDE_PROFILE_XDG_DATA_DIRS = (
    "/usr/share/kde-settings/kde-profile/default/share:/usr/local/share:/usr/share"
)
PLASMA_SHELL_TIMEOUT = 30.0
PLASMA_WELCOME_KDED_MODULE = "kded_plasma_welcome"
BLUEDEVIL_KDED_MODULE = "bluedevil"
DISABLED_KDED_MODULES = (PLASMA_WELCOME_KDED_MODULE, BLUEDEVIL_KDED_MODULE)
PORTAL_SERVICE = "org.freedesktop.portal.Desktop"
PORTAL_OBJECT_PATH = "/org/freedesktop/portal/desktop"
PORTAL_FILE_CHOOSER_INTERFACE = "org.freedesktop.portal.FileChooser"
PORTAL_FRONTEND_EXECUTABLE = "/usr/libexec/xdg-desktop-portal"
PORTAL_FILE_CHOOSER_TIMEOUT = 10.0


def log(message: str) -> None:
    print(f"nested-bootstrap: {message}", file=sys.stderr, flush=True)


def handle_signal(signum, _frame) -> None:
    global STOP_REQUESTED
    STOP_REQUESTED = True
    log(f"received signal {signum}; shutting down Nested Desktop")


def is_socket(path: str) -> bool:
    try:
        return stat.S_ISSOCK(os.stat(path).st_mode)
    except OSError:
        return False


def bus_name_has_owner(bus_address: str, name: str) -> bool:
    import dbus

    try:
        connection = dbus.bus.BusConnection(bus_address)
    except Exception:
        return False
    try:
        return bool(connection.name_has_owner(name))
    except Exception:
        return False
    finally:
        try:
            connection.close()
        except Exception:
            pass


def session_bus_names(bus_address: str) -> set[str]:
    import dbus

    try:
        connection = dbus.bus.BusConnection(bus_address)
    except Exception:
        return set()
    try:
        return {str(name) for name in connection.list_names()}
    except Exception:
        return set()
    finally:
        try:
            connection.close()
        except Exception:
            pass


def plasma_shell_ready(bus_address: str) -> bool:
    """True once plasmashell owns the desktop/panel layout and tray host."""
    import dbus

    names = session_bus_names(bus_address)
    if "org.kde.plasmashell" not in names:
        return False
    if "org.kde.StatusNotifierWatcher" not in names:
        return False
    if not any(name.startswith("org.kde.StatusNotifierHost-") for name in names):
        return False
    try:
        connection = dbus.bus.BusConnection(bus_address)
    except Exception:
        return False
    try:
        obj = connection.get_object("org.kde.plasmashell", "/PlasmaShell")
        iface = dbus.Interface(obj, "org.kde.PlasmaShell")
        output = str(
            iface.evaluateScript(
                "var d = desktopsForActivity(currentActivity()).length; "
                "var p = panels().length; "
                'print((d > 0 && p > 0) ? "shell-ready" : "d=" + d + " p=" + p);'
            )
        )
    except Exception:
        return False
    finally:
        try:
            connection.close()
        except Exception:
            pass
    return "shell-ready" in output


def introspection_exports_interface(introspection_xml: str, interface: str) -> bool:
    return f'name="{interface}"' in introspection_xml


def portal_file_chooser_available(bus_address: str) -> bool:
    """True once the portal frontend exports org.freedesktop.portal.FileChooser."""
    import dbus

    try:
        connection = dbus.bus.BusConnection(bus_address)
    except Exception:
        return False
    try:
        obj = connection.get_object(PORTAL_SERVICE, PORTAL_OBJECT_PATH)
        iface = dbus.Interface(obj, "org.freedesktop.DBus.Introspectable")
        introspection = str(iface.Introspect())
    except Exception:
        return False
    finally:
        try:
            connection.close()
        except Exception:
            pass
    return introspection_exports_interface(introspection, PORTAL_FILE_CHOOSER_INTERFACE)


def nested_desktop_env(
    base_env: dict[str, str],
    *,
    runtime_dir: Path,
    bus_address: str,
    wayland_display: str,
    xwayland_display: str | None,
) -> dict[str, str]:
    """The Nested Desktop session environment, shared by D-Bus activation and shells.

    Built before dbus-daemon starts so D-Bus-activated services (notably
    xdg-desktop-portal and its KDE backend) inherit the KDE session env.
    """
    home_dir = base_env.get("HOME", "/home/sandbox")
    env = {
        "HOME": home_dir,
        "USER": base_env.get("USER", "sandbox"),
        "LOGNAME": base_env.get("LOGNAME", "sandbox"),
        "XDG_RUNTIME_DIR": str(runtime_dir),
        "XDG_CONFIG_HOME": base_env.get("XDG_CONFIG_HOME", str(Path(home_dir) / ".config")),
        "XDG_CACHE_HOME": base_env.get("XDG_CACHE_HOME", str(Path(home_dir) / ".cache")),
        "XDG_DATA_HOME": base_env.get("XDG_DATA_HOME", str(Path(home_dir) / ".local/share")),
        "XDG_STATE_HOME": base_env.get("XDG_STATE_HOME", str(Path(home_dir) / ".local/state")),
        "XDG_CONFIG_DIRS": KDE_PROFILE_XDG_CONFIG_DIRS,
        "XDG_DATA_DIRS": KDE_PROFILE_XDG_DATA_DIRS,
        "XDG_MENU_PREFIX": "kf5-",
        "DBUS_SESSION_BUS_ADDRESS": bus_address,
        "WAYLAND_DISPLAY": wayland_display,
        "QT_QPA_PLATFORM": "wayland",
        "QT_ACCESSIBILITY": "1",
        "QT_LINUX_ACCESSIBILITY_ALWAYS_ON": "1",
        "XDG_SESSION_TYPE": "wayland",
        "XDG_CURRENT_DESKTOP": "KDE",
        "KDE_SESSION_VERSION": "6",
        "KWIN_SCREENSHOT_NO_PERMISSION_CHECKS": "1",
    }
    if xwayland_display is not None:
        env["DISPLAY"] = xwayland_display
    return env


def dbus_activation_env(base_env: dict[str, str], nested_env: dict[str, str]) -> dict[str, str]:
    """Environment for dbus-daemon so activated services inherit the KDE session env."""
    env = dict(base_env)
    env.update(nested_env)
    if "DISPLAY" not in nested_env:
        env.pop("DISPLAY", None)
    return env


def update_activation_environment(bus_address: str, env: dict[str, str]) -> bool:
    """Push env to the session bus so later D-Bus-activated services inherit it."""
    import dbus

    try:
        connection = dbus.bus.BusConnection(bus_address)
    except Exception:
        return False
    try:
        bus = connection.get_object("org.freedesktop.DBus", "/org/freedesktop/DBus")
        iface = dbus.Interface(bus, "org.freedesktop.DBus")
        iface.UpdateActivationEnvironment(dbus.Dictionary(env, signature="ss"))
        return True
    except Exception:
        return False
    finally:
        try:
            connection.close()
        except Exception:
            pass


def ensure_portal_file_chooser(
    bus_address: str,
    env: dict[str, str],
    drainers: list[BoundedLogDrainer],
    *,
    home_dir: Path,
    timeout: float = PORTAL_FILE_CHOOSER_TIMEOUT,
) -> subprocess.Popen | None:
    """Start the portal frontend if needed and wait for portal FileChooser."""
    proc: subprocess.Popen | None = None
    if not bus_name_has_owner(bus_address, PORTAL_SERVICE):
        proc = spawn_logged_process(
            [PORTAL_FRONTEND_EXECUTABLE],
            LOG_DIR / "portal.log",
            drainers,
            env=env,
            cwd=str(home_dir),
        )
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if STOP_REQUESTED:
            return proc
        if portal_file_chooser_available(bus_address):
            log(f"{PORTAL_SERVICE} exports {PORTAL_FILE_CHOOSER_INTERFACE}")
            return proc
        if proc is not None and proc.poll() is not None:
            break
        time.sleep(0.2)
    log(
        f"warning: {PORTAL_SERVICE} does not export {PORTAL_FILE_CHOOSER_INTERFACE}; "
        "native file dialogs may fall back to GTK and abort "
        f"(see {LOG_DIR / 'portal.log'})"
    )
    return proc


def disable_kded_module(content: str, module: str) -> str:
    section = f"[Module-{module}]"
    lines = content.splitlines()
    start = next((index for index, line in enumerate(lines) if line.strip() == section), None)
    if start is None:
        if lines and lines[-1].strip():
            lines.append("")
        lines.extend([section, "autoload=false"])
        return "\n".join(lines) + "\n"
    end = start + 1
    while end < len(lines):
        stripped = lines[end].strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            break
        end += 1
    replaced = False
    for index in range(start + 1, end):
        if lines[index].split("=", 1)[0].strip() == "autoload":
            lines[index] = "autoload=false"
            replaced = True
    if not replaced:
        lines.insert(start + 1, "autoload=false")
    return "\n".join(lines) + "\n"


def seed_plasma_config(config_home: Path) -> None:
    """Disable kded modules that misbehave without a full host session."""
    config_home.mkdir(parents=True, exist_ok=True)
    # kded6 reads kded5rc per kded6(8); the filename keeps the KF5 name.
    kdedrc = config_home / "kded5rc"
    existing = kdedrc.read_text() if kdedrc.is_file() else ""
    content = existing
    for module in DISABLED_KDED_MODULES:
        content = disable_kded_module(content, module)
    if content == existing:
        return
    kdedrc.write_text(content)
    try:
        os.chmod(kdedrc, 0o600)
    except OSError:
        pass


def wait_for(check, proc: subprocess.Popen, label: str, timeout: float = 20.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if STOP_REQUESTED:
            raise RuntimeError(f"stopped while waiting for {label}")
        if check():
            return
        if proc.poll() is not None:
            raise RuntimeError(f"{label} process exited early with status {proc.returncode}")
        time.sleep(0.1)
    raise RuntimeError(f"timed out after {timeout:.0f}s waiting for {label}")


def parse_size(raw: str) -> tuple[int, int]:
    width_text, height_text = raw.lower().split("x", 1)
    width, height = int(width_text), int(height_text)
    if width <= 0 or height <= 0:
        raise ValueError(f"invalid Nested Desktop size: {raw!r}")
    return width, height


def terminate(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
    except ProcessLookupError:
        return
    try:
        proc.wait(timeout=1.0)
    except subprocess.TimeoutExpired:
        try:
            proc.kill()
            proc.wait(timeout=1.0)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            pass


def spawn_logged_process(
    args: list[str],
    log_path: Path,
    drainers: list[BoundedLogDrainer],
    *,
    max_bytes: int = DEFAULT_MAX_BYTES,
    env: dict[str, str] | None = None,
    cwd: str | None = None,
) -> subprocess.Popen:
    log = BoundedLogFile(log_path, max_bytes=max_bytes)
    try:
        proc = subprocess.Popen(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            env=env,
            cwd=cwd,
        )
    except BaseException:
        try:
            log.close()
        except Exception:
            pass
        raise
    try:
        assert proc.stdout is not None
        drainer = BoundedLogDrainer(log).start(proc.stdout)
    except BaseException:
        terminate(proc)
        try:
            if proc.stdout is not None:
                proc.stdout.close()
        except Exception:
            pass
        try:
            log.close()
        except Exception:
            pass
        raise
    drainers.append(drainer)
    return proc


def stop_drainers(
    drainers: list[BoundedLogDrainer],
    *,
    timeout: float = 2.0,
    force_timeout: float = 1.0,
) -> None:
    """Drain logs to pipe EOF after children exit, force-stopping any that hang."""
    deadline = time.monotonic() + timeout
    for drainer in drainers:
        remaining = max(0.0, deadline - time.monotonic())
        if not drainer.join(timeout=remaining):
            drainer.stop(timeout=force_timeout)


def main() -> int:
    size = sys.argv[1] if len(sys.argv) > 1 else "1280x800"
    width, height = parse_size(size)
    # Python startup already resolved kde_sandbox via PYTHONPATH; strip it so
    # child processes do not inherit the Harness's package path.
    os.environ.pop("PYTHONPATH", None)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.environ["XDG_RUNTIME_DIR"] = str(RUNTIME_DIR)

    signal.signal(signal.SIGTERM, handle_signal)
    signal.signal(signal.SIGINT, handle_signal)

    bus_path = RUNTIME_DIR / "bus"
    bus_address = f"unix:path={bus_path}"
    for stale in [bus_path, RUNTIME_DIR / INNER_DISPLAY, *RUNTIME_DIR.glob("wayland-*")]:
        try:
            if stale.is_file() or stale.is_socket():
                stale.unlink()
        except OSError:
            pass
    try:
        READY_FILE.unlink()
    except OSError:
        pass

    base_env = os.environ.copy()
    # Build the Nested Desktop session env before dbus-daemon starts: D-Bus-activated
    # services (xdg-desktop-portal and its KDE backend) inherit the daemon's env,
    # and the portal only exports FileChooser when XDG_CURRENT_DESKTOP=KDE.
    nested_env = nested_desktop_env(
        base_env,
        runtime_dir=RUNTIME_DIR,
        bus_address=bus_address,
        wayland_display=INNER_DISPLAY,
        xwayland_display=None,
    )
    activation_env = dbus_activation_env(base_env, nested_env)

    portal_proc = None
    dbus_proc = sway_proc = kwin_proc = pointer_proc = keyboard_proc = None
    activity_proc = kded_proc = plasmashell_proc = None
    drainers: list[BoundedLogDrainer] = []
    try:
        dbus_proc = spawn_logged_process(
            ["dbus-daemon", "--session", f"--address={bus_address}", "--nofork", "--nopidfile"],
            LOG_DIR / "dbus.log",
            drainers,
            env=activation_env,
        )
        wait_for(lambda: is_socket(str(bus_path)), dbus_proc, "session D-Bus socket", timeout=10.0)
        wait_for(
            lambda: bus_name_has_owner(bus_address, "org.freedesktop.DBus"),
            dbus_proc,
            "session D-Bus readiness",
            timeout=10.0,
        )

        sway_conf = STATE_DIR / "sway.conf"
        sway_conf.write_text(
            "xwayland disable\n"
            "default_border none\n"
            f"output HEADLESS-1 resolution {width}x{height} bg #336699 solid_color\n"
        )
        sway_env = dict(base_env)
        sway_env.update(
            {
                "DBUS_SESSION_BUS_ADDRESS": bus_address,
                "WLR_BACKENDS": "headless",
                "WLR_RENDERER": "gles2",
                "WLR_LIBINPUT_NO_DEVICES": "1",
            }
        )
        sway_proc = spawn_logged_process(
            ["sway", "--unsupported-gpu", "-c", str(sway_conf)],
            LOG_DIR / "sway.log",
            drainers,
            env=sway_env,
            cwd=os.environ.get("HOME", "/home/sandbox"),
        )

        def find_outer_display() -> str | None:
            candidates = []
            for path in glob.glob(str(RUNTIME_DIR / "wayland-*")):
                name = os.path.basename(path)
                if name == INNER_DISPLAY:
                    continue
                if is_socket(path):
                    candidates.append(name)
            return sorted(candidates)[0] if candidates else None

        wait_for(
            lambda: find_outer_display() is not None,
            sway_proc,
            "outer sway Wayland socket",
            timeout=15.0,
        )
        outer_display = find_outer_display()
        assert outer_display is not None
        sway_sockets = sorted(glob.glob(str(RUNTIME_DIR / "sway-ipc.*.sock")))
        sway_socket = sway_sockets[0] if sway_sockets else None

        Path("/tmp/.X11-unix").mkdir(parents=True, exist_ok=True)
        os.chmod("/tmp/.X11-unix", 0o1777)
        kwin_env = dict(base_env)
        kwin_env.update(
            {
                "DBUS_SESSION_BUS_ADDRESS": bus_address,
                "KWIN_SCREENSHOT_NO_PERMISSION_CHECKS": "1",
                "WAYLAND_DISPLAY": outer_display,
                "XDG_SESSION_TYPE": "wayland",
                "XDG_CURRENT_DESKTOP": "KDE",
            }
        )
        kwin_proc = spawn_logged_process(
            [
                "kwin_wayland",
                "--wayland-display",
                outer_display,
                "--xwayland",
                "--no-lockscreen",
                "--width",
                str(width),
                "--height",
                str(height),
                "--socket",
                INNER_DISPLAY,
            ],
            LOG_DIR / "kwin.log",
            drainers,
            env=kwin_env,
            cwd=os.environ.get("HOME", "/home/sandbox"),
        )
        inner_socket = RUNTIME_DIR / INNER_DISPLAY
        wait_for(
            lambda: is_socket(str(inner_socket)),
            kwin_proc,
            "nested KWin Wayland socket",
            timeout=25.0,
        )
        wait_for(
            lambda: bus_name_has_owner(bus_address, "org.kde.KWin"),
            kwin_proc,
            "nested KWin D-Bus service",
            timeout=25.0,
        )

        def find_xwayland_display() -> str | None:
            for path in sorted(glob.glob("/tmp/.X11-unix/X*")):
                suffix = os.path.basename(path)[1:]
                if suffix.isdigit() and is_socket(path):
                    return f":{suffix}"
            return None

        wait_for(
            lambda: find_xwayland_display() is not None,
            kwin_proc,
            "nested KWin Xwayland socket",
            timeout=10.0,
        )
        xwayland_display = find_xwayland_display()
        assert xwayland_display is not None
        nested_env["DISPLAY"] = xwayland_display
        activation_env = dbus_activation_env(base_env, nested_env)
        if update_activation_environment(bus_address, nested_env):
            log(f"session D-Bus activation env updated (DISPLAY={xwayland_display})")
        else:
            log("warning: failed to update the session D-Bus activation environment")

        def spawn_input_helper(
            label: str,
            module_name: str,
            socket_name: str,
            log_name: str,
            extra_env: dict[str, str] | None = None,
            extra_args: list[str] | None = None,
        ) -> tuple[subprocess.Popen, Path, Path]:
            module = PACKAGE_DIR / f"{module_name}.py"
            if not module.is_file():
                raise RuntimeError(f"{label} Input Helper module missing: {module}")
            helper_socket = STATE_DIR / socket_name
            helper_log = LOG_DIR / log_name
            try:
                if helper_socket.exists() or helper_socket.is_socket():
                    helper_socket.unlink()
            except OSError:
                pass
            helper_env = dict(base_env)
            helper_env.update(
                {
                    "DBUS_SESSION_BUS_ADDRESS": bus_address,
                    "PYTHONPATH": str(STATE_DIR),
                    "WAYLAND_DISPLAY": outer_display,
                    "SWAYSOCK": sway_socket or "",
                    "XDG_RUNTIME_DIR": str(RUNTIME_DIR),
                    "HOME": base_env.get("HOME", "/home/sandbox"),
                }
            )
            if extra_env:
                helper_env.update(extra_env)
            args = [
                sys.executable,
                "-m",
                f"kde_sandbox.{module_name}",
                "--socket",
                str(helper_socket),
                "--display",
                outer_display,
                "--sway-socket",
                sway_socket or "",
            ]
            args.extend(extra_args or [])
            proc = spawn_logged_process(
                args,
                helper_log,
                drainers,
                env=helper_env,
                cwd=os.environ.get("HOME", "/home/sandbox"),
            )
            wait_for(
                lambda: is_socket(str(helper_socket)),
                proc,
                f"{label} Input Helper socket",
                timeout=12.0,
            )
            return proc, helper_socket, helper_log

        pointer_proc, pointer_socket, pointer_log = spawn_input_helper(
            "pointer",
            "pointer_helper",
            "pointer-input.sock",
            "pointer-helper.log",
            extra_args=["--width", str(width), "--height", str(height)],
        )
        keyboard_proc, keyboard_socket, keyboard_log = spawn_input_helper(
            "keyboard",
            "keyboard_helper",
            "keyboard-input.sock",
            "keyboard-helper.log",
            extra_env={"DBUS_SESSION_BUS_ADDRESS": bus_address},
        )

        home_dir = Path(nested_env["HOME"])
        config_home = Path(nested_env["XDG_CONFIG_HOME"])
        seed_plasma_config(config_home)
        shell_env = activation_env
        activity_proc = spawn_logged_process(
            ["/usr/libexec/kactivitymanagerd"],
            LOG_DIR / "kactivitymanagerd.log",
            drainers,
            env=shell_env,
            cwd=str(home_dir),
        )
        wait_for(
            lambda: bus_name_has_owner(bus_address, "org.kde.ActivityManager"),
            activity_proc,
            "Plasma Activity Manager",
            timeout=10.0,
        )
        kded_proc = spawn_logged_process(
            ["kded6"],
            LOG_DIR / "kded.log",
            drainers,
            env=shell_env,
            cwd=str(home_dir),
        )
        wait_for(
            lambda: bus_name_has_owner(bus_address, "org.kde.kded6"),
            kded_proc,
            "kded6 D-Bus service",
            timeout=10.0,
        )
        wait_for(
            lambda: bus_name_has_owner(bus_address, "org.kde.StatusNotifierWatcher"),
            kded_proc,
            "StatusNotifierWatcher",
            timeout=10.0,
        )
        plasmashell_proc = spawn_logged_process(
            ["plasmashell"],
            LOG_DIR / "plasmashell.log",
            drainers,
            env=shell_env,
            cwd=str(home_dir),
        )
        wait_for(
            lambda: plasma_shell_ready(bus_address),
            plasmashell_proc,
            "Plasma shell desktop/panel/system tray",
            timeout=PLASMA_SHELL_TIMEOUT,
        )
        portal_proc = ensure_portal_file_chooser(
            bus_address,
            activation_env,
            drainers,
            home_dir=home_dir,
        )
        ready = {
            "ready": True,
            "size": f"{width}x{height}",
            "width": width,
            "height": height,
            "outer_wayland_display": outer_display,
            "inner_wayland_display": INNER_DISPLAY,
            "sway_socket": sway_socket,
            "dbus_session_bus_address": bus_address,
            "pids": {
                "dbus": dbus_proc.pid,
                "sway": sway_proc.pid,
                "kwin": kwin_proc.pid,
                "activity": activity_proc.pid,
                "kded": kded_proc.pid,
                "plasmashell": plasmashell_proc.pid,
            },
            "env": nested_env,
            "input_helpers": {
                "pointer": {
                    "pid": pointer_proc.pid,
                    "socket": str(pointer_socket),
                    "log": str(pointer_log),
                    "wayland_display": outer_display,
                },
                "keyboard": {
                    "pid": keyboard_proc.pid,
                    "socket": str(keyboard_socket),
                    "log": str(keyboard_log),
                    "wayland_display": outer_display,
                },
            },
            "started_at": time.time(),
        }
        tmp = READY_FILE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(ready, indent=2, sort_keys=True) + "\n")
        os.replace(tmp, READY_FILE)
        log(
            f"ready size={width}x{height} outer={outer_display} inner={INNER_DISPLAY} "
            f"pids={ready['pids']} pointer={pointer_proc.pid} keyboard={keyboard_proc.pid}"
        )

        while not STOP_REQUESTED:
            for proc, name in (
                (dbus_proc, "dbus"),
                (sway_proc, "sway"),
                (kwin_proc, "kwin"),
                (activity_proc, "kactivitymanagerd"),
                (kded_proc, "kded6"),
                (plasmashell_proc, "plasmashell"),
            ):
                if proc.poll() is not None:
                    raise RuntimeError(f"{name} exited unexpectedly with status {proc.returncode}")
            # Reap orphaned launched applications reparented to PID 1.
            while True:
                try:
                    pid, _status = os.waitpid(-1, os.WNOHANG)
                except ChildProcessError:
                    break
                if pid == 0:
                    break
            time.sleep(0.1)
        log("stopping Nested Desktop")
        return 0
    except Exception as exc:
        log(f"startup/runtime failure: {exc}")
        import traceback

        traceback.print_exc()
        return 1
    finally:
        terminate(portal_proc)
        terminate(plasmashell_proc)
        terminate(kded_proc)
        terminate(activity_proc)
        terminate(keyboard_proc)
        terminate(pointer_proc)
        terminate(kwin_proc)
        terminate(sway_proc)
        terminate(dbus_proc)
        stop_drainers(drainers)
        try:
            READY_FILE.unlink()
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
