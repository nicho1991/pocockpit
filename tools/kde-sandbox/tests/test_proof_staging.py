"""Unit tests for the shared KDE proof staging helpers and fixture scripts."""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from kde_sandbox import proof_staging

TOOLS_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = TOOLS_DIR.parents[1]
FIXTURE_SCRIPTS = (
    TOOLS_DIR / "proofs" / "retro-ui" / "stage_proof.py",
    TOOLS_DIR / "proofs" / "conversation-ui" / "stage_proof.py",
    TOOLS_DIR / "proofs" / "questionnaire-ui" / "stage_proof.py",
)


class ProofFailure(Exception):
    pass


def raising_fail(message: str) -> None:
    raise ProofFailure(message)


def set_tree_mtime(root: Path, mtime: float) -> None:
    if root.is_file():
        os.utime(root, (mtime, mtime))
        return
    for path in root.rglob("*"):
        if path.is_file():
            os.utime(path, (mtime, mtime))


def write_file(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def fake_repo(root: Path, *, source_mtime: float = 1000.0, dist_mtime: float = 2000.0) -> Path:
    source = root / "src" / "main" / "main.ts"
    write_file(source, "export const main = true;\n")
    write_file(root / "package.json", '{"name": "fixture"}\n')
    write_file(root / "electron.vite.config.ts", "export default {};\n")
    set_tree_mtime(root / "src", source_mtime)
    os.utime(root / "package.json", (source_mtime, source_mtime))
    os.utime(root / "electron.vite.config.ts", (source_mtime, source_mtime))
    dist = root / "dist"
    write_file(
        dist / "renderer" / "index.html",
        '<!doctype html><script src="./assets/app.js"></script>'
        '<link rel="stylesheet" href="./assets/app.css">\n',
    )
    write_file(dist / "renderer" / "assets" / "app.js", "const proof = 'proof-js-marker';\n")
    write_file(dist / "renderer" / "assets" / "app.css", ".proof-marker { color: #fff; }\n")
    set_tree_mtime(dist, dist_mtime)
    return root


def png_chunk(tag: bytes, body: bytes) -> bytes:
    return (
        struct.pack(">I", len(body))
        + tag
        + body
        + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)
    )


def write_png(path: Path, width: int, height: int, pixels: list[tuple[int, int, int]]) -> None:
    raw = bytearray()
    for row in range(height):
        raw.append(0)
        for column in range(width):
            red, green, blue = pixels[row * width + column]
            raw.extend((red, green, blue))
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    data = (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(bytes(raw)))
        + png_chunk(b"IEND", b"")
    )
    path.write_bytes(data)


class FreshnessAndMarkerTests(unittest.TestCase):
    def test_fresh_build_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = fake_repo(Path(tmp))
            proof_staging.validate_build(
                repo,
                source_inputs=("src/main", "package.json", "electron.vite.config.ts"),
                css_markers=(".proof-marker",),
                js_markers=("proof-js-marker",),
                label="Proof",
                fail=raising_fail,
            )

    def test_stale_source_newer_than_dist_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = fake_repo(Path(tmp), source_mtime=1000.0, dist_mtime=2000.0)
            set_tree_mtime(repo / "src", 3000.0)
            with self.assertRaisesRegex(ProofFailure, "stale build: source input.*npm run build"):
                proof_staging.validate_build(
                    repo,
                    source_inputs=("src/main", "package.json"),
                    css_markers=(".proof-marker",),
                    js_markers=("proof-js-marker",),
                    label="Proof",
                    fail=raising_fail,
                )

    def test_missing_marker_fails_with_missing_list(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = fake_repo(Path(tmp))
            with self.assertRaisesRegex(ProofFailure, r"missing Proof markers \['\.missing'\]"):
                proof_staging.verify_dist_markers(
                    repo / "dist",
                    (".proof-marker", ".missing"),
                    ("proof-js-marker",),
                    label="Proof",
                    fail=raising_fail,
                )
            with self.assertRaisesRegex(
                ProofFailure, r"missing Proof DOM markers \['missing-js'\]"
            ):
                proof_staging.verify_dist_markers(
                    repo / "dist",
                    (".proof-marker",),
                    ("proof-js-marker", "missing-js"),
                    label="Proof",
                    fail=raising_fail,
                )

    def test_missing_index_reference_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = fake_repo(Path(tmp))
            (repo / "dist" / "renderer" / "assets" / "app.js").unlink()
            with self.assertRaisesRegex(ProofFailure, "missing referenced asset"):
                proof_staging.validate_build(
                    repo,
                    source_inputs=("src/main", "package.json"),
                    css_markers=(".proof-marker",),
                    js_markers=("proof-js-marker",),
                    label="Proof",
                    fail=raising_fail,
                )


class DistHashAndProvenanceTests(unittest.TestCase):
    def test_staged_dist_hashes_must_match(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = fake_repo(root / "repo") / "dist"
            staged = root / "staged" / "dist"
            shutil.copytree(source, staged)
            message = proof_staging.verify_staged_dist(source, staged, fail=raising_fail)
            self.assertIn("files match source hashes", message)

            (staged / "renderer" / "assets" / "app.js").write_text("changed\n", encoding="utf-8")
            with self.assertRaisesRegex(ProofFailure, "changed=\\['renderer/assets/app.js'\\]"):
                proof_staging.verify_staged_dist(source, staged, fail=raising_fail)

            shutil.rmtree(staged)
            shutil.copytree(source, staged)
            write_file(staged / "extra.txt", "extra\n")
            with self.assertRaisesRegex(ProofFailure, "extra=\\['extra.txt'\\]"):
                proof_staging.verify_staged_dist(source, staged, fail=raising_fail)

    def test_build_provenance_and_build_info_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = fake_repo(root / "repo")
            source_inputs = ("src/main", "package.json")
            provenance = proof_staging.build_provenance(
                repo, source_inputs=source_inputs, fail=raising_fail
            )
            self.assertEqual(provenance["repo"], str(repo))
            paths = [entry["path"] for entry in provenance["dist_files"]]
            self.assertEqual(
                paths,
                [
                    "renderer/assets/app.css",
                    "renderer/assets/app.js",
                    "renderer/index.html",
                ],
            )
            app_js = next(
                entry
                for entry in provenance["dist_files"]
                if entry["path"] == "renderer/assets/app.js"
            )
            self.assertEqual(
                app_js["sha256"],
                proof_staging.sha256_file(repo / "dist" / "renderer" / "assets" / "app.js"),
            )
            self.assertEqual(provenance["newest_source"]["path"], "src/main/main.ts")
            self.assertIn("newest_dist", provenance)
            self.assertIn("git", provenance)

            app_dir = root / "staged"
            provenance["staged_dist_matches_source"] = True
            info_path = proof_staging.write_build_info(app_dir, provenance)
            self.assertEqual(info_path, app_dir / "build-info.json")
            loaded = json.loads(info_path.read_text(encoding="utf-8"))
            self.assertEqual(loaded["repo"], str(repo))
            self.assertTrue(loaded["staged_dist_matches_source"])
            self.assertEqual(len(loaded["dist_files"]), 3)

    def test_git_provenance_reports_unavailable_outside_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            provenance = proof_staging.git_provenance(Path(tmp))
            if provenance["available"]:
                self.fail("temporary directory unexpectedly inside a git repository")
            self.assertIn("error", provenance)


class StateAndEnvironmentTests(unittest.TestCase):
    def seeded_state(self) -> dict:
        return {
            "window": {"width": 1280, "height": 746},
            "catalog": {
                "version": 4,
                "projects": [{"id": "p_demo"}],
                "sessions": [
                    {"id": "s1", "projectId": "p_demo"},
                    {"id": "s2", "projectId": "p_demo"},
                ],
                "selectedProjectId": "p_demo",
                "focusedSessionId": "s1",
            },
        }

    def test_state_markers_pass_for_expected_fixture_state(self) -> None:
        proof_staging.verify_state_markers(
            self.seeded_state(),
            project_id="p_demo",
            session_ids=("s1", "s2"),
            focused_session_id="s1",
            fail=raising_fail,
        )

    def test_state_markers_fail_on_missing_or_mismatched_entries(self) -> None:
        with self.assertRaisesRegex(ProofFailure, "missing seeded session 'missing'"):
            proof_staging.verify_state_markers(
                self.seeded_state(),
                project_id="p_demo",
                session_ids=("s1", "missing"),
                fail=raising_fail,
            )
        with self.assertRaisesRegex(ProofFailure, "focusedSessionId is not 's2'"):
            proof_staging.verify_state_markers(
                self.seeded_state(),
                project_id="p_demo",
                session_ids=("s1", "s2"),
                focused_session_id="s2",
                fail=raising_fail,
            )
        state = self.seeded_state()
        del state["window"]
        with self.assertRaisesRegex(ProofFailure, "missing the window seed"):
            proof_staging.verify_state_markers(
                state, project_id="p_demo", session_ids=("s1",), fail=raising_fail
            )
        state = self.seeded_state()
        state["catalog"]["sessions"][0]["projectId"] = "other"
        with self.assertRaisesRegex(ProofFailure, "not assigned to project 'p_demo'"):
            proof_staging.verify_state_markers(
                state, project_id="p_demo", session_ids=("s1",), fail=raising_fail
            )

    def test_project_directory_and_branch_derive_from_worktree_with_overrides(self) -> None:
        worktree = Path("/work/pocockpit/.worktrees/demo-fixture")
        self.assertEqual(proof_staging.resolve_project_directory(worktree), str(worktree))
        self.assertEqual(
            proof_staging.resolve_project_directory(
                worktree, environ={"POCOCKPIT_PROOF_PROJECT_DIRECTORY": "/custom/dir"}
            ),
            "/custom/dir",
        )
        self.assertEqual(
            proof_staging.resolve_project_branch(
                worktree, environ={}, detect_branch=lambda _repo: "feat/detected"
            ),
            "feat/detected",
        )
        self.assertEqual(
            proof_staging.resolve_project_branch(
                worktree, environ={}, detect_branch=lambda _repo: None
            ),
            "feat/demo-fixture",
        )
        self.assertEqual(
            proof_staging.resolve_project_branch(
                Path("/work/pocockpit"), environ={}, detect_branch=lambda _repo: None
            ),
            "master",
        )
        self.assertEqual(
            proof_staging.resolve_project_branch(
                worktree,
                environ={"POCOCKPIT_PROOF_PROJECT_BRANCH": "fix/override"},
                detect_branch=lambda _repo: "feat/detected",
            ),
            "fix/override",
        )

    def test_window_seed_defaults_to_documented_size_and_honors_overrides(self) -> None:
        self.assertEqual(
            proof_staging.resolve_window_seed(environ={}),
            {"width": 1280, "height": 746},
        )
        self.assertEqual(
            proof_staging.resolve_window_seed(
                environ={"POCOCKPIT_PROOF_WINDOW": "1400x900"}
            ),
            {"width": 1400, "height": 900},
        )
        self.assertEqual(
            proof_staging.resolve_window_seed(
                environ={"POCOCKPIT_PROOF_DESKTOP_SIZE": "1600x900"}
            ),
            {"width": 1600, "height": 846},
        )
        with self.assertRaisesRegex(ValueError, "invalid size"):
            proof_staging.resolve_window_seed(
                environ={"POCOCKPIT_PROOF_WINDOW": "wide"}
            )

    def test_user_data_dir_honors_xdg_config_home(self) -> None:
        self.assertEqual(
            proof_staging.resolve_user_data_dir(
                environ={"XDG_CONFIG_HOME": "/tmp/config-home"}
            ),
            Path("/tmp/config-home/pocockpit"),
        )
        self.assertEqual(
            proof_staging.resolve_user_data_dir(
                environ={"HOME": "/home/sandbox"}
            ),
            Path("/home/sandbox/.config/pocockpit"),
        )


class PngSanityTests(unittest.TestCase):
    def test_gradient_frame_passes_while_solid_frames_fail(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            width = height = 16
            gradient = [
                (index % 256, (index * 7) % 256, (index * 13) % 256)
                for index in range(width * height)
            ]
            gradient_path = root / "gradient.png"
            write_png(gradient_path, width, height, gradient)
            stats = proof_staging.verify_png_sanity(gradient_path, fail=raising_fail)
            self.assertEqual(stats["width"], width)
            self.assertEqual(stats["height"], height)
            self.assertGreaterEqual(stats["colors"], 8)

            solid_path = root / "solid.png"
            write_png(solid_path, width, height, [(10, 20, 30)] * (width * height))
            with self.assertRaisesRegex(ProofFailure, "distinct colors"):
                proof_staging.verify_png_sanity(solid_path, fail=raising_fail)

            black_path = root / "black.png"
            write_png(black_path, width, height, [(0, 0, 0)] * (width * height))
            with self.assertRaisesRegex(ProofFailure, "all-black"):
                proof_staging.verify_png_sanity(black_path, fail=raising_fail)

            not_png = root / "not.png"
            not_png.write_bytes(b"not a png")
            with self.assertRaisesRegex(ProofFailure, "is not a PNG"):
                proof_staging.verify_png_sanity(not_png, fail=raising_fail)


class StagingFlowTests(unittest.TestCase):
    def test_stage_fixture_copies_dist_writes_wrapper_state_and_build_info(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = fake_repo(root / "repo")
            fixture_dir = root / "fixture"
            write_file(fixture_dir / "mock_llm.py", "print('mock')\n")
            node_modules = root / "node_modules"
            electron = write_file(
                node_modules / "electron" / "dist" / "electron", "#!/bin/sh\n"
            )
            electron.chmod(0o755)
            app_dir = root / "app"
            agent_dir = root / "agent"
            state_dir = root / "state"
            user_data = root / "user-data"

            def stage_agent() -> None:
                write_file(agent_dir / "settings.json", "{}\n")

            def write_state() -> None:
                state = {
                    "window": {"width": 1280, "height": 746},
                    "catalog": {
                        "projects": [{"id": "p_demo"}],
                        "sessions": [{"id": "s1", "projectId": "p_demo"}],
                        "selectedProjectId": "p_demo",
                        "focusedSessionId": "s1",
                    },
                }
                proof_staging.verify_state_markers(
                    state,
                    project_id="p_demo",
                    session_ids=("s1",),
                    focused_session_id="s1",
                    fail=raising_fail,
                )
                write_file(user_data / "state.json", json.dumps(state) + "\n")

            staged = proof_staging.stage_fixture(
                repo=repo,
                fixture_dir=fixture_dir,
                app_dir=app_dir,
                agent_dir=agent_dir,
                state_dir=state_dir,
                user_data=user_data,
                source_inputs=("src/main", "package.json"),
                css_markers=(".proof-marker",),
                js_markers=("proof-js-marker",),
                label="Proof",
                stage_agent=stage_agent,
                write_state=write_state,
                node_modules_candidates=(node_modules,),
                reset_state=True,
                fail=raising_fail,
            )
            self.assertEqual(staged["node_modules"], node_modules)
            self.assertTrue((app_dir / "node_modules").is_symlink())
            self.assertTrue((app_dir / "mock_llm.py").is_file())
            self.assertTrue((agent_dir / "settings.json").is_file())
            self.assertTrue((user_data / "state.json").is_file())
            self.assertTrue(state_dir.is_dir())
            wrapper = (app_dir / "run-app.sh").read_text(encoding="utf-8")
            self.assertIn("--force-renderer-accessibility", wrapper)
            build_info = json.loads(
                (app_dir / "build-info.json").read_text(encoding="utf-8")
            )
            self.assertTrue(build_info["staged_dist_matches_source"])
            self.assertEqual(build_info["newest_source"]["path"], "src/main/main.ts")


class FixtureSelfCheckTests(unittest.TestCase):
    def test_stage_proof_fixtures_compile_import_and_use_shared_module(self) -> None:
        for script in FIXTURE_SCRIPTS:
            source = script.read_text(encoding="utf-8")
            compile(source, str(script), "exec")
            self.assertNotIn("slate-lagos-otter", source)
            module_name = f"proof_fixture_{script.parent.name.replace('-', '_')}"
            spec = importlib.util.spec_from_file_location(module_name, script)
            self.assertIsNotNone(spec)
            loader = spec.loader
            self.assertIsNotNone(loader)
            module = importlib.util.module_from_spec(spec)
            sys.modules[module_name] = module
            try:
                loader.exec_module(module)
            finally:
                sys.modules.pop(module_name, None)
            self.assertEqual(module.REPO, REPO_ROOT)
            self.assertIsInstance(module.APP_DIR, Path)
            if hasattr(module, "WINDOW_SEED"):
                self.assertGreater(module.WINDOW_SEED["width"], 0)
                self.assertGreater(module.WINDOW_SEED["height"], 0)
            self.assertIsInstance(module.PROOF_LABEL, str)
            for duplicated in (
                "fail",
                "iso_utc",
                "sha256_file",
                "dist_paths",
                "newest_source",
                "newest_dist",
                "verify_index_references",
                "verify_dist_markers",
                "validate_build",
                "dist_hashes",
                "verify_staged_dist",
                "git_provenance",
                "build_provenance",
                "write_executable",
                "resolve_node_modules",
                "stage_app",
                "stage_wrapper",
                "reset_runtime",
            ):
                self.assertFalse(
                    hasattr(module, duplicated),
                    f"{script} should import {duplicated} from proof_staging",
                )
        self.assertEqual(
            [path.parent.name for path in FIXTURE_SCRIPTS],
            ["retro-ui", "conversation-ui", "questionnaire-ui"],
        )


if __name__ == "__main__":
    unittest.main()
