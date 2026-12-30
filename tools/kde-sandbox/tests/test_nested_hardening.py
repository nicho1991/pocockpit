"""Unit tests for Sandbox hardening: kded module masking and runtime guardrails."""

from __future__ import annotations

import errno
import importlib.machinery
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import nested_bootstrap, runtime_guard


class KdedMaskingTests(unittest.TestCase):
    def test_invalidates_plasma_welcome_and_bluedevil_modules(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            config_home = Path(tmp) / "config"
            nested_bootstrap.seed_plasma_config(config_home)
            content = (config_home / "kded5rc").read_text()
            self.assertIn("[Module-kded_plasma_welcome]\nautoload=false", content)
            self.assertIn("[Module-bluedevil]\nautoload=false", content)

    def test_preserves_unrelated_kded_config_and_rewrites_existing_sections(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            config_home = Path(tmp) / "config"
            config_home.mkdir()
            kdedrc = config_home / "kded5rc"
            kdedrc.write_text(
                "[Module-other]\nautoload=false\n\n"
                "[Module-bluedevil]\nautoload=true\nSomeKey=yes\n"
            )
            nested_bootstrap.seed_plasma_config(config_home)
            content = kdedrc.read_text()
            self.assertIn("[Module-other]\nautoload=false", content)
            self.assertIn("[Module-bluedevil]\nautoload=false\nSomeKey=yes", content)
            self.assertIn("[Module-kded_plasma_welcome]\nautoload=false", content)
            self.assertNotIn("autoload=true", content)

    def test_seeding_is_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            config_home = Path(tmp) / "config"
            nested_bootstrap.seed_plasma_config(config_home)
            first = (config_home / "kded5rc").read_text()
            nested_bootstrap.seed_plasma_config(config_home)
            self.assertEqual((config_home / "kded5rc").read_text(), first)


class RuntimeGuardTests(unittest.TestCase):
    def test_space_error_is_none_when_enough_free_space(self) -> None:
        runtime = Path("/run/user/1000/kde-sandbox")
        self.assertIsNone(runtime_guard.runtime_space_error(runtime, None))
        self.assertIsNone(
            runtime_guard.runtime_space_error(runtime, runtime_guard.MIN_RUNTIME_FREE_BYTES)
        )

    def test_space_error_names_runtime_dir_and_cleanup_commands(self) -> None:
        runtime = Path("/run/user/1000/kde-sandbox")
        message = runtime_guard.runtime_space_error(runtime, 1024 * 1024)
        assert message is not None
        self.assertIn("$XDG_RUNTIME_DIR (/run/user/1000)", message)
        self.assertIn("1.0 MiB free", message)
        self.assertIn("kde-harness stop --name", message)
        self.assertIn("/run/user/1000/kde-sandbox/*", message)

    def test_detects_no_space_errors_and_gives_full_diagnostic(self) -> None:
        self.assertTrue(runtime_guard.is_no_space_error(OSError(errno.ENOSPC, "full")))
        self.assertFalse(runtime_guard.is_no_space_error(OSError(errno.EACCES, "denied")))
        message = runtime_guard.runtime_full_message(Path("/run/user/1000/kde-sandbox"))
        self.assertIn("$XDG_RUNTIME_DIR (/run/user/1000) is full", message)
        self.assertIn("No space left on device", message)

    def test_disk_free_bytes_reads_an_existing_parent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "missing" / "kde-sandbox"
            free = runtime_guard.disk_free_bytes(target)
            assert free is not None
            self.assertGreater(free, 0)


class HarnessRuntimeGuardTests(unittest.TestCase):
    def load_harness(self):
        path = Path(__file__).resolve().parents[1] / "kde-harness"
        loader = importlib.machinery.SourceFileLoader("kde_harness_under_test", str(path))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        assert spec is not None
        module = importlib.util.module_from_spec(spec)
        loader.exec_module(module)
        return module

    def test_check_runtime_space_refuses_start_on_low_free_space(self) -> None:
        harness = self.load_harness()
        with mock.patch.object(harness, "disk_free_bytes", return_value=1024 * 1024):
            with self.assertRaises(harness.HarnessError) as raised:
                harness.check_runtime_space()
        self.assertIn("$XDG_RUNTIME_DIR", str(raised.exception))
        self.assertIn("kde-harness stop --name", str(raised.exception))

    def test_check_runtime_space_allows_enough_free_space(self) -> None:
        harness = self.load_harness()
        with mock.patch.object(
            harness, "disk_free_bytes", return_value=runtime_guard.MIN_RUNTIME_FREE_BYTES
        ):
            harness.check_runtime_space()

    def test_log_directory_is_off_the_runtime_tmpfs(self) -> None:
        harness = self.load_harness()
        logs = harness.log_dir("demo")
        self.assertEqual(logs, Path.home() / ".cache" / "kde-sandbox" / "demo" / "logs")
        self.assertNotIn(harness.runtime_root(), logs.parents)


if __name__ == "__main__":
    unittest.main()
