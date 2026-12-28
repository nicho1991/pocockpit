"""Unit tests for the pure Sandbox recorder pieces in sandbox_ctl."""

from __future__ import annotations

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import sandbox_ctl


class FrameBudgetTests(unittest.TestCase):
    def test_multiplies_whole_seconds_by_fps(self) -> None:
        self.assertEqual(sandbox_ctl.frame_budget(3, 10), 30)
        self.assertEqual(sandbox_ctl.frame_budget(1, 2), 2)
        self.assertEqual(sandbox_ctl.frame_budget(30, 15), 450)

    def test_rejects_out_of_range_or_non_integer_values(self) -> None:
        for duration, fps in [
            (0, 10),
            (31, 10),
            (1.5, 10),
            (True, 10),
            (3, 1),
            (3, 16),
            (3, 2.5),
            (3, False),
        ]:
            with self.subTest(duration=duration, fps=fps):
                with self.assertRaises(ValueError):
                    sandbox_ctl.frame_budget(duration, fps)


class EncoderArgumentsTests(unittest.TestCase):
    def test_uses_realtime_vp9_webm_without_audio(self) -> None:
        args = sandbox_ctl.encoder_args(1280, 800, 10, "/out/record-1.webm")
        self.assertEqual(
            args,
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "bgra",
                "-s",
                "1280x800",
                "-r",
                "10",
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
                "/out/record-1.webm",
            ],
        )

    def test_rejects_non_positive_geometry_or_bad_fps(self) -> None:
        for width, height, fps in [(0, 800, 10), (1280, 0, 10), (1280, 800, 0)]:
            with self.subTest(width=width, height=height, fps=fps):
                with self.assertRaises(ValueError):
                    sandbox_ctl.encoder_args(width, height, fps, "/out/x.webm")


class FramePackingTests(unittest.TestCase):
    def test_packs_rows_with_stride_padding_removed(self) -> None:
        row0 = bytes([1, 2, 3, 4, 5, 6, 7, 8]) + b"pad0"
        row1 = bytes([9, 10, 11, 12, 13, 14, 15, 16]) + b"pad1"
        packed = sandbox_ctl.pack_frame(row0 + row1, 2, 2, 12)
        self.assertEqual(packed, bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))

    def test_returns_tightly_packed_frame_unchanged(self) -> None:
        data = bytes(range(32))
        self.assertEqual(sandbox_ctl.pack_frame(data, 4, 2, 16), data)

    def test_rejects_invalid_stride_or_short_data(self) -> None:
        with self.assertRaises(ValueError):
            sandbox_ctl.pack_frame(bytes(16), 4, 2, 12)
        with self.assertRaises(ValueError):
            sandbox_ctl.pack_frame(bytes(8), 4, 2, 16)


class RecordingStatusTests(unittest.TestCase):
    def test_status_starts_recording_and_moves_to_completed(self) -> None:
        status = sandbox_ctl.new_recording_status(123, 1280, 800, 10, 3, 1)
        self.assertEqual(status["state"], "recording")
        self.assertEqual(status["pid"], 123)
        self.assertEqual(status["width"], 1280)
        self.assertEqual(status["height"], 800)
        self.assertEqual(status["fps"], 10)
        self.assertEqual(status["duration"], 3)
        self.assertEqual(status["frames"], 1)
        self.assertIsNone(status["error"])
        self.assertFalse(sandbox_ctl.recording_status_terminal(status))

        completed = sandbox_ctl.complete_recording_status(status, 30, 4096)
        self.assertEqual(completed["state"], "completed")
        self.assertEqual(completed["frames"], 30)
        self.assertEqual(completed["bytes"], 4096)
        self.assertIsNone(completed["error"])
        self.assertTrue(sandbox_ctl.recording_status_terminal(completed))

    def test_status_moves_to_failed_with_an_error(self) -> None:
        status = sandbox_ctl.new_recording_status(123, 1280, 800, 10, 3, 1)
        failed = sandbox_ctl.fail_recording_status(status, "capture failed: boom")
        self.assertEqual(failed["state"], "failed")
        self.assertEqual(failed["error"], "capture failed: boom")
        self.assertTrue(sandbox_ctl.recording_status_terminal(failed))

    def test_terminal_statuses_cannot_transition_again(self) -> None:
        status = sandbox_ctl.new_recording_status(123, 1280, 800, 10, 3, 1)
        completed = sandbox_ctl.complete_recording_status(status, 30, 4096)
        failed = sandbox_ctl.fail_recording_status(status, "boom")
        with self.assertRaises(ValueError):
            sandbox_ctl.complete_recording_status(completed, 31, 4097)
        with self.assertRaises(ValueError):
            sandbox_ctl.fail_recording_status(completed, "late failure")
        with self.assertRaises(ValueError):
            sandbox_ctl.complete_recording_status(failed, 30, 4096)


HARNESS_PATH = Path(__file__).resolve().parents[1] / "kde-harness"


def load_harness():
    loader = importlib.machinery.SourceFileLoader("kde_harness_under_test", str(HARNESS_PATH))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


class HarnessRecordingFailureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.harness = load_harness()

    def test_capture_failures_include_stop_start_hint(self) -> None:
        for error in [
            "KWin ScreenShot2 CaptureWorkspace failed: org.freedesktop.DBus.Error.UnknownObject",
            "nested KWin is not reachable on the Sandbox session bus",
            "resolution changed: Nested Desktop resolution changed from 1280x800 to 1400x900",
            "capture failed: boom",
        ]:
            with self.subTest(error=error):
                message = self.harness.recording_failure_message("demo", {"error": error})
                self.assertIn("capture failed in Sandbox 'demo'", message)
                self.assertIn(
                    "kde-harness stop --name demo && kde-harness start --name demo", message
                )

    def test_missing_encoder_failure_has_no_stop_start_hint(self) -> None:
        message = self.harness.recording_failure_message(
            "demo", {"error": "encoder missing: ffmpeg is not installed"}
        )
        self.assertIn("recording failed in Sandbox 'demo'", message)
        self.assertNotIn("stop and start", message)

    def test_recorder_died_message_includes_stop_start_hint(self) -> None:
        message = self.harness.recorder_died_message("demo", 42, Path("/run/demo/recording.log"))
        self.assertIn("recorder process 42 exited without finalising the clip", message)
        self.assertIn("kde-harness stop --name demo && kde-harness start --name demo", message)

    def test_stop_wait_deadline_gives_full_finalise_grace(self) -> None:
        self.assertEqual(self.harness.stop_wait_deadline(100.0), 125.0)
        self.assertGreaterEqual(
            self.harness.stop_wait_deadline(0.0), self.harness.RECORD_STOP_FINALISE_GRACE_SECONDS
        )
        self.assertGreaterEqual(self.harness.RECORD_STOP_FINALISE_GRACE_SECONDS, 15.0)


class RecordStartStateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.harness = load_harness()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.slug = "demo"
        self.outbox = self.root / "out"
        self.outbox.mkdir()
        self.alive = False
        self.harness.runtime_root = lambda: self.root / "state"
        self.harness.require_podman = lambda: None
        self.harness.require_running_sandbox = lambda slug, **kwargs: ({}, {})
        self.harness.outbox_dir_for = lambda slug, info: self.outbox
        self.harness.nested_env_for = lambda nested: {}
        self.harness.sandbox_workdir = lambda info: None
        self.harness.recorder_process_alive = lambda slug, pid: self.alive

        def fake_start(slug, env, helper_args, workdir) -> None:
            self.harness.write_record_state(
                self.harness.record_status_path(slug),
                {
                    "state": "recording",
                    "pid": 4242,
                    "fps": 10,
                    "duration": 30,
                    "frames": 1,
                },
            )

        self.harness.start_recorder_detached = fake_start
        self.state_path = self.harness.record_state_path(self.slug)
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self.harness.write_record_state(
            self.state_path,
            {
                "sandbox": self.slug,
                "target": str(self.outbox / "stale.webm"),
                "duration": 5,
                "fps": 10,
                "started_at": 0.0,
                "pid": 111,
            },
        )

    def test_stale_state_with_dead_recorder_is_replaced(self) -> None:
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = self.harness.cmd_record_start(
                ["--name", self.slug, "--duration", "3", "--fps", "10"]
            )
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue())
        self.assertEqual(payload["maxDuration"], 3)
        self.assertEqual(payload["fps"], 10)
        state = json.loads(self.state_path.read_text())
        self.assertNotEqual(state["target"], str(self.outbox / "stale.webm"))
        self.assertEqual(state["pid"], 4242)

    def test_live_recorder_blocks_start_and_keeps_state(self) -> None:
        self.alive = True
        with self.assertRaises(self.harness.HarnessError) as ctx:
            self.harness.cmd_record_start(["--name", self.slug, "--duration", "3"])
        self.assertIn("already in progress", str(ctx.exception))
        state = json.loads(self.state_path.read_text())
        self.assertEqual(state["target"], str(self.outbox / "stale.webm"))

    def test_rejects_explicit_target_without_webm_extension(self) -> None:
        with self.assertRaises(self.harness.HarnessError) as ctx:
            self.harness.cmd_record_start(
                ["--name", self.slug, "--duration", "3", str(self.outbox / "clip.mp4")]
            )
        self.assertIn(".webm", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
