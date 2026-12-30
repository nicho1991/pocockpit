"""Unit tests for the pure AT-SPI accessibility payload helpers."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import accessibility_core as core


class FakeNode:
    """Minimal stand-in for a pyatspi Accessible."""

    def __init__(
        self,
        role: str,
        name: str = "",
        text: str = "",
        rect: tuple[int, int, int, int] | None = None,
        children: list["FakeNode"] | None = None,
    ) -> None:
        self._role = role
        self._name = name
        self._text = text
        self._rect = rect
        self._children = children or []

    def children(self) -> list["FakeNode"]:
        return self._children

    def role(self) -> str:
        return self._role

    def name(self) -> str:
        return self._name

    def text(self) -> str:
        return self._text

    def rect(self) -> tuple[int, int, int, int] | None:
        return self._rect


def collect(root: FakeNode, max_nodes: int = core.MAX_NODES_PER_WINDOW):
    return core.collect_nodes(
        root,
        lambda node: node.children(),
        lambda node: node.role(),
        lambda node: node.name(),
        lambda node: node.text(),
        lambda node: node.rect(),
        max_nodes=max_nodes,
    )


class ClipTests(unittest.TestCase):
    def test_collapses_whitespace_and_clips_with_ellipsis(self) -> None:
        self.assertEqual(core.clip_text("  New\n  project  ", 120), "New project")
        self.assertEqual(core.clip_text("a" * 10, 5), "aaaa…")
        self.assertEqual(core.clip_text(None, 10), "")
        self.assertEqual(core.clip_text("abc", 0), "")

    def test_rect_record_omits_zero_and_invalid_extents(self) -> None:
        self.assertEqual(
            core.rect_record(4, 5, 6, 7), {"x": 4, "y": 5, "width": 6, "height": 7}
        )
        self.assertIsNone(core.rect_record(0, 0, 0, 0))
        self.assertIsNone(core.rect_record(0, 0, 10, 0))
        self.assertIsNone(core.rect_record(None, 0, 1, 1))


class CollectNodesTests(unittest.TestCase):
    def test_walks_depth_first_in_document_order(self) -> None:
        root = FakeNode(
            "frame",
            "Welcome",
            children=[
                FakeNode("menu bar", "Menu", children=[FakeNode("menu item", "File")]),
                FakeNode("push button", "New project", rect=(4, 5, 6, 7)),
            ],
        )
        nodes, truncated = collect(root)
        self.assertFalse(truncated)
        self.assertEqual(
            [(n["role"], n["name"]) for n in nodes],
            [
                ("menu bar", "Menu"),
                ("menu item", "File"),
                ("push button", "New project"),
            ],
        )
        self.assertEqual(nodes[0], {"role": "menu bar", "name": "Menu"})
        self.assertEqual(
            nodes[2],
            {"role": "push button", "name": "New project", "x": 4, "y": 5, "width": 6, "height": 7},
        )

    def test_includes_text_only_when_non_empty_and_omits_zero_bounds(self) -> None:
        root = FakeNode(
            "frame",
            "Doc",
            children=[
                FakeNode("text", "", text="hello   world", rect=(0, 0, 0, 0)),
                FakeNode("text", "", text="   ", rect=None),
            ],
        )
        nodes, _ = collect(root)
        self.assertEqual(nodes[0]["text"], "hello world")
        self.assertNotIn("x", nodes[0])
        self.assertNotIn("text", nodes[1])

    def test_truncates_long_names_and_text(self) -> None:
        root = FakeNode(
            "frame",
            "Doc",
            children=[FakeNode("label", "n" * 200, text="t" * 200)],
        )
        nodes, _ = collect(root)
        self.assertEqual(len(nodes[0]["name"]), core.MAX_NAME_CHARS)
        self.assertEqual(len(nodes[0]["text"]), core.MAX_TEXT_CHARS)
        self.assertTrue(nodes[0]["name"].endswith("…"))
        self.assertTrue(nodes[0]["text"].endswith("…"))

    def test_caps_node_count_and_flags_truncation(self) -> None:
        root = FakeNode(
            "frame",
            "Doc",
            children=[FakeNode("push button", f"b{i}") for i in range(5)],
        )
        nodes, truncated = collect(root, max_nodes=3)
        self.assertTrue(truncated)
        self.assertEqual([n["name"] for n in nodes], ["b0", "b1", "b2"])


class FilterTests(unittest.TestCase):
    def test_matches_app_name_or_window_title_case_insensitively(self) -> None:
        windows = [
            {"app": "kwrite", "title": "Welcome — KWrite"},
            {"app": "konsole", "title": "Shell"},
        ]
        self.assertEqual(len(core.filter_windows(windows, None)), 2)
        self.assertEqual([w["app"] for w in core.filter_windows(windows, "KWRITE")], ["kwrite"])
        self.assertEqual([w["app"] for w in core.filter_windows(windows, "shell")], ["konsole"])
        self.assertEqual(core.filter_windows(windows, "missing"), [])


class PayloadTests(unittest.TestCase):
    def test_builds_stable_shape_with_optional_fields(self) -> None:
        payload = core.build_payload(
            [
                {
                    "app": "kwrite",
                    "title": "Welcome — KWrite",
                    "pid": 42,
                    "rect": {"x": 0, "y": 0, "width": 640, "height": 480},
                    "screen": {"x": 320, "y": 114, "width": 640, "height": 526},
                    "nodes": [{"role": "push button", "name": "New", "x": 1, "y": 2, "width": 3, "height": 4}],
                },
                {"app": "ksecretd", "title": "", "pid": 0, "nodes": []},
            ]
        )
        self.assertEqual(payload["origin"], "window")
        self.assertFalse(payload["truncated"])
        self.assertEqual(payload["windows"][0]["pid"], 42)
        self.assertEqual(payload["windows"][0]["screen"]["x"], 320)
        self.assertNotIn("pid", payload["windows"][1])
        self.assertNotIn("rect", payload["windows"][1])
        self.assertEqual(json.loads(core.encode_payload(payload)), payload)

    def test_caps_nodes_per_window(self) -> None:
        payload = core.build_payload(
            [
                {
                    "app": "kwrite",
                    "title": "Doc",
                    "nodes": [{"role": "label", "name": f"n{i}"} for i in range(5)],
                }
            ],
            max_nodes=2,
        )
        self.assertTrue(payload["truncated"])
        self.assertEqual([n["name"] for n in payload["windows"][0]["nodes"]], ["n0", "n1"])

    def test_drops_trailing_nodes_to_fit_byte_budget(self) -> None:
        window = {
            "app": "kwrite",
            "title": "Doc",
            "nodes": [{"role": "label", "name": "x" * 60} for _ in range(20)],
        }
        payload = core.build_payload([window, dict(window, title="Second")], max_bytes=600)
        self.assertTrue(payload["truncated"])
        encoded = core.encode_payload(payload).encode("utf-8")
        self.assertLessEqual(len(encoded), 600)
        self.assertLess(
            len(payload["windows"][0]["nodes"]) + len(payload["windows"][-1]["nodes"]),
            40,
        )

    def test_empty_payload_round_trips(self) -> None:
        payload = core.build_payload([])
        self.assertEqual(payload, {"origin": "window", "windows": [], "truncated": False})


if __name__ == "__main__":
    unittest.main()
