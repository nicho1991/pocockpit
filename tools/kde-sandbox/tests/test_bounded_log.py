"""Unit tests for the bounded Sandbox logs used by nested_bootstrap."""

from __future__ import annotations

import contextlib
import errno
import io
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import bounded_log, nested_bootstrap


class TailBytesTests(unittest.TestCase):
    def test_returns_input_when_within_limit(self) -> None:
        self.assertEqual(bounded_log.tail_bytes(b"short\n", 16), b"short\n")
        self.assertEqual(bounded_log.tail_bytes(b"", 16), b"")

    def test_keeps_newest_bytes_and_starts_on_a_whole_line(self) -> None:
        data = b"line-1\nline-2\nline-3\n"
        self.assertEqual(bounded_log.tail_bytes(data, 21), data)
        self.assertEqual(bounded_log.tail_bytes(data, 9), b"line-3\n")
        self.assertEqual(bounded_log.tail_bytes(data, 7), b"line-3\n")

    def test_falls_back_to_raw_tail_without_a_usable_newline(self) -> None:
        self.assertEqual(bounded_log.tail_bytes(b"abcdef", 3), b"def")
        self.assertEqual(bounded_log.tail_bytes(b"abcdef\n", 4), b"def\n")

    def test_non_positive_limit_returns_empty(self) -> None:
        self.assertEqual(bounded_log.tail_bytes(b"anything", 0), b"")
        self.assertEqual(bounded_log.tail_bytes(b"anything", -5), b"")


class BoundedLogFileTests(unittest.TestCase):
    def test_caps_size_and_retains_newest_tail_without_sparse_hole(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            with bounded_log.BoundedLogFile(path, max_bytes=1024) as log:
                for index in range(200):
                    log.write(f"line-{index:04d} {'x' * 40}\n".encode())
            content = path.read_bytes()
            self.assertLessEqual(len(content), 1024)
            self.assertNotIn(b"line-0000", content)
            self.assertNotIn(b"line-0100", content)
            self.assertIn(b"line-0199", content)
            self.assertEqual(os.stat(path).st_size, len(content))
            self.assertNotIn(b"\x00", content)

    def test_accepts_a_single_write_larger_than_the_cap(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            with bounded_log.BoundedLogFile(path, max_bytes=256) as log:
                log.write(b"a" * 1000)
                self.assertEqual(path.read_bytes(), b"a" * 256)
                log.write(b"OLD" * 500 + b"\nLAST-LINE\n")
                content = path.read_bytes()
                self.assertLessEqual(len(content), 256)
                self.assertEqual(content, b"LAST-LINE\n")

    def test_rejects_non_positive_cap(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                bounded_log.BoundedLogFile(Path(tmp) / "dbus.log", max_bytes=0)


class BoundedLogDrainerTests(unittest.TestCase):
    def test_drains_pipe_into_capped_log_and_joins_after_reader_exits(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            script = (
                "import sys\n"
                "for i in range(2000):\n"
                "    sys.stdout.write('line-%05d ' % i + 'x' * 50 + '\\n')\n"
            )
            proc = subprocess.Popen(
                [sys.executable, "-c", script],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
            )
            log = bounded_log.BoundedLogFile(path, max_bytes=2048)
            drainer = bounded_log.BoundedLogDrainer(log, chunk_bytes=128).start(proc.stdout)
            self.assertEqual(proc.wait(timeout=10), 0)
            self.assertTrue(drainer.join(timeout=10))
            self.assertIsNone(drainer.error)
            content = path.read_bytes()
            self.assertLessEqual(len(content), 2048)
            self.assertIn(b"line-01999", content)
            self.assertNotIn(b"line-00000", content)
            self.assertNotIn(b"\x00", content)

    def test_stop_returns_once_pipe_is_still_open(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            read_fd, write_fd = os.pipe()
            stream = os.fdopen(read_fd, "rb")
            log = bounded_log.BoundedLogFile(path, max_bytes=1024)
            drainer = bounded_log.BoundedLogDrainer(log, poll_seconds=0.05).start(stream)
            try:
                os.write(write_fd, b"kept-line\n")
                deadline = time.monotonic() + 5.0
                while time.monotonic() < deadline:
                    if path.exists() and b"kept-line" in path.read_bytes():
                        break
                    time.sleep(0.02)
                self.assertIn(b"kept-line", path.read_bytes())
                self.assertTrue(drainer.stop(timeout=5))
                self.assertIsNone(drainer.error)
            finally:
                os.close(write_fd)


class FailingLog:
    def __init__(self, exc: Exception) -> None:
        self.path = Path("/run/kde-sandbox/dbus.log")
        self.exc = exc
        self.close_calls = 0

    def write(self, _data: bytes) -> None:
        raise self.exc

    def close(self) -> None:
        self.close_calls += 1


class BoundedLogDrainerFailureTests(unittest.TestCase):
    def test_write_failure_keeps_draining_and_reports_once(self) -> None:
        for exc in (
            OSError(errno.ENOSPC, "No space left on device"),
            RuntimeError("unexpected sink failure"),
        ):
            with self.subTest(exc=type(exc).__name__), tempfile.TemporaryDirectory() as tmp:
                script = "import sys\nsys.stdout.write('x' * 1000000)\n"
                proc = subprocess.Popen(
                    [sys.executable, "-c", script],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                )
                sink = FailingLog(exc)
                messages: list[str] = []
                drainer = bounded_log.BoundedLogDrainer(
                    sink, chunk_bytes=4096, on_error=messages.append
                ).start(proc.stdout)
                self.assertEqual(proc.wait(timeout=10), 0)
                self.assertTrue(drainer.join(timeout=10))
                self.assertIs(drainer.error, exc)
                self.assertEqual(len(messages), 1)
                self.assertIn(str(sink.path), messages[0])
                self.assertEqual(sink.close_calls, 1)

    def test_reports_write_failure_to_stderr(self) -> None:
        path = Path("/run/kde-sandbox/dbus.log")
        read_fd, write_fd = os.pipe()
        stream = os.fdopen(read_fd, "rb")
        stderr = io.StringIO()
        try:
            with contextlib.redirect_stderr(stderr):
                drainer = bounded_log.BoundedLogDrainer(
                    FailingLog(OSError(errno.ENOSPC, "No space left on device")),
                    poll_seconds=0.05,
                ).start(stream)
                os.write(write_fd, b"some output\n")
                deadline = time.monotonic() + 5.0
                while drainer.error is None and time.monotonic() < deadline:
                    time.sleep(0.01)
                os.close(write_fd)
                write_fd = -1
                self.assertIsNotNone(drainer.error)
                self.assertTrue(drainer.join(timeout=5))
        finally:
            if write_fd != -1:
                os.close(write_fd)
        captured = stderr.getvalue()
        self.assertIn("nested-bootstrap: log drainer", captured)
        self.assertIn(str(path), captured)
        self.assertIn("No space left on device", captured)
        self.assertEqual(captured.count("nested-bootstrap: log drainer"), 1)


class StopDrainersTests(unittest.TestCase):
    def test_drains_buffered_tail_after_child_exit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            script = (
                "import sys\n"
                "sys.stdout.write('HEAD\\n' + 'x' * 3000 + '\\nFINAL-TAIL\\n')\n"
            )
            proc = subprocess.Popen(
                [sys.executable, "-c", script],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
            )
            self.assertEqual(proc.wait(timeout=10), 0)
            log = bounded_log.BoundedLogFile(path, max_bytes=1024)
            drainer = bounded_log.BoundedLogDrainer(log, chunk_bytes=128).start(proc.stdout)
            nested_bootstrap.stop_drainers([drainer], timeout=5.0)
            self.assertIsNone(drainer.error)
            content = path.read_bytes()
            self.assertLessEqual(len(content), 1024)
            self.assertIn(b"FINAL-TAIL", content)
            self.assertNotIn(b"HEAD", content)

    def test_force_stops_drainer_when_pipe_stays_open(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            read_fd, write_fd = os.pipe()
            stream = os.fdopen(read_fd, "rb")
            log = bounded_log.BoundedLogFile(path, max_bytes=1024)
            drainer = bounded_log.BoundedLogDrainer(log, poll_seconds=0.05).start(stream)
            try:
                started = time.monotonic()
                nested_bootstrap.stop_drainers([drainer], timeout=0.1, force_timeout=1.0)
                elapsed = time.monotonic() - started
            finally:
                os.close(write_fd)
            self.assertLess(elapsed, 2.0)
            self.assertTrue(drainer.join(timeout=0.5))


class NestedBootstrapLogTests(unittest.TestCase):
    def test_spawn_logged_process_uses_bounded_log(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dbus.log"
            script = (
                "import sys\n"
                "sys.stdout.write('OLD-START\\n' + 'x' * 20000 + '\\nLAST-MARKER\\n')\n"
            )
            drainers: list[bounded_log.BoundedLogDrainer] = []
            proc = nested_bootstrap.spawn_logged_process(
                [sys.executable, "-c", script], path, drainers, max_bytes=1024
            )
            self.assertEqual(proc.wait(timeout=10), 0)
            for drainer in drainers:
                self.assertTrue(drainer.join(timeout=10))
                self.assertIsNone(drainer.error)
            content = path.read_bytes()
            self.assertLessEqual(len(content), 1024)
            self.assertIn(b"LAST-MARKER", content)
            self.assertNotIn(b"OLD-START", content)

    def test_does_not_spawn_child_when_log_sink_cannot_open(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_path = Path(tmp) / "dbus.log"
            bad_path.mkdir()
            with mock.patch.object(nested_bootstrap.subprocess, "Popen") as popen:
                with self.assertRaises(OSError):
                    nested_bootstrap.spawn_logged_process(["true"], bad_path, [])
            popen.assert_not_called()


if __name__ == "__main__":
    unittest.main()
