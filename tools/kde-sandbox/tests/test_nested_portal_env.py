"""Unit tests for the Nested Desktop env shared with D-Bus activation and portals."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import nested_bootstrap

BUS_ADDRESS = "unix:path=/run/user/1000/bus"


class NestedDesktopEnvTests(unittest.TestCase):
    def build_env(self, base: dict[str, str] | None = None, xwayland_display: str | None = ":0"):
        return nested_bootstrap.nested_desktop_env(
            base if base is not None else {"HOME": "/home/sandbox"},
            runtime_dir=Path("/run/user/1000"),
            bus_address=BUS_ADDRESS,
            wayland_display="wayland-kwin",
            xwayland_display=xwayland_display,
        )

    def test_carries_kde_session_and_nested_wayland_env(self) -> None:
        env = self.build_env()
        self.assertEqual(env["XDG_CURRENT_DESKTOP"], "KDE")
        self.assertEqual(env["WAYLAND_DISPLAY"], "wayland-kwin")
        self.assertEqual(env["DISPLAY"], ":0")
        self.assertEqual(env["QT_QPA_PLATFORM"], "wayland")
        self.assertEqual(env["XDG_SESSION_TYPE"], "wayland")
        self.assertEqual(env["KDE_SESSION_VERSION"], "6")
        self.assertEqual(env["QT_ACCESSIBILITY"], "1")
        self.assertEqual(env["QT_LINUX_ACCESSIBILITY_ALWAYS_ON"], "1")
        self.assertEqual(env["KWIN_SCREENSHOT_NO_PERMISSION_CHECKS"], "1")
        self.assertEqual(env["DBUS_SESSION_BUS_ADDRESS"], BUS_ADDRESS)
        self.assertEqual(env["XDG_RUNTIME_DIR"], "/run/user/1000")

    def test_omits_display_before_xwayland_is_known(self) -> None:
        env = self.build_env(xwayland_display=None)
        self.assertNotIn("DISPLAY", env)
        self.assertEqual(env["WAYLAND_DISPLAY"], "wayland-kwin")
        self.assertEqual(env["XDG_CURRENT_DESKTOP"], "KDE")

    def test_uses_sandbox_home_and_xdg_tree(self) -> None:
        env = self.build_env(
            {"HOME": "/home/sandbox", "USER": "sandbox", "LOGNAME": "sandbox"}
        )
        self.assertEqual(env["HOME"], "/home/sandbox")
        self.assertEqual(env["USER"], "sandbox")
        self.assertEqual(env["LOGNAME"], "sandbox")
        self.assertEqual(env["XDG_CONFIG_HOME"], "/home/sandbox/.config")
        self.assertEqual(env["XDG_CACHE_HOME"], "/home/sandbox/.cache")
        self.assertEqual(env["XDG_DATA_HOME"], "/home/sandbox/.local/share")
        self.assertEqual(env["XDG_STATE_HOME"], "/home/sandbox/.local/state")


class DbusActivationEnvTests(unittest.TestCase):
    def build_env(self, base: dict[str, str], xwayland_display: str | None = ":0"):
        nested = nested_bootstrap.nested_desktop_env(
            base,
            runtime_dir=Path("/run/user/1000"),
            bus_address=BUS_ADDRESS,
            wayland_display="wayland-kwin",
            xwayland_display=xwayland_display,
        )
        return nested_bootstrap.dbus_activation_env(base, nested)

    def test_dbus_daemon_env_includes_kde_session_and_nested_wayland_env(self) -> None:
        activation = self.build_env({"PATH": "/usr/bin", "HOME": "/home/sandbox"})
        self.assertEqual(activation["XDG_CURRENT_DESKTOP"], "KDE")
        self.assertEqual(activation["WAYLAND_DISPLAY"], "wayland-kwin")
        self.assertEqual(activation["DISPLAY"], ":0")
        self.assertEqual(activation["QT_QPA_PLATFORM"], "wayland")
        self.assertEqual(activation["KDE_SESSION_VERSION"], "6")
        self.assertEqual(activation["DBUS_SESSION_BUS_ADDRESS"], BUS_ADDRESS)

    def test_merges_base_process_env_so_activated_services_keep_path(self) -> None:
        activation = self.build_env(
            {"PATH": "/usr/bin:/bin", "HOME": "/home/sandbox", "LANG": "C.UTF-8"}
        )
        self.assertEqual(activation["PATH"], "/usr/bin:/bin")
        self.assertEqual(activation["LANG"], "C.UTF-8")

    def test_does_not_leak_outer_display_before_xwayland_is_known(self) -> None:
        activation = self.build_env(
            {"PATH": "/usr/bin", "HOME": "/home/sandbox", "DISPLAY": ":99"},
            xwayland_display=None,
        )
        self.assertNotIn("DISPLAY", activation)
        self.assertEqual(activation["XDG_CURRENT_DESKTOP"], "KDE")


class PortalIntrospectionTests(unittest.TestCase):
    def test_detects_file_chooser_interface_in_portal_introspection(self) -> None:
        xml = (
            '<node>\n'
            '  <interface name="org.freedesktop.portal.FileChooser">\n'
            '    <method name="OpenFile"/>\n'
            '  </interface>\n'
            '</node>\n'
        )
        self.assertTrue(
            nested_bootstrap.introspection_exports_interface(
                xml, nested_bootstrap.PORTAL_FILE_CHOOSER_INTERFACE
            )
        )

    def test_reports_missing_file_chooser_interface(self) -> None:
        xml = (
            '<node>\n'
            '  <interface name="org.freedesktop.portal.Trash"/>\n'
            '</node>\n'
        )
        self.assertFalse(
            nested_bootstrap.introspection_exports_interface(
                xml, nested_bootstrap.PORTAL_FILE_CHOOSER_INTERFACE
            )
        )


if __name__ == "__main__":
    unittest.main()
