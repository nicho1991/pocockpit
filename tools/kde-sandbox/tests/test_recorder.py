"""Unit tests for the pure Sandbox recorder pieces in sandbox_ctl."""

from __future__ import annotations

import sys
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
        # 2x2 BGRA image, width row is 8 bytes, stride is 12 bytes (4 padding bytes per row).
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


if __name__ == "__main__":
    unittest.main()
