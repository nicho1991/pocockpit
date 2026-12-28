# Sandbox video recording — extending the Sandbox tool set

Research date: this machine, Pocockpit repo `/home/nicholas/workspace/pocockpit` (read-only inspection).
Sources: repo source files (cited by path + lines), host `which`/`--version`, and `podman run --rm localhost/kde-sandbox:43` probes (no persistent container state).
**Verified live** = command output quoted below. **Read from source only** = cited file+lines. **Unverified** items are flagged in §6.

## 1. The existing sandbox seam, end to end (screenshot)

| Layer | Where | What it does |
|---|---|---|
| Tool names | `src/shared/sandbox-agent.ts:21-35` | `sandbox_status` + 10 action tools in `SANDBOX_ACTION_TOOL_NAMES`; `SANDBOX_TOOL_NAMES` length 11 |
| Mounts / timeouts | `src/shared/sandbox-agent.ts:37-39`, `41-47` | `/work`, `/out`, `.cache/kde-sandbox`; `screenshot: 30_000` ms |
| Outbox host dir | `src/shared/sandbox-agent.ts:82-85` | `${HOME}/.cache/kde-sandbox/<name>/out` unless the Sandbox row carries `outbox` |
| Arg builders | `src/shared/sandbox-agent.ts:398-475` | `sandboxRunHarnessArgs`, `sandboxLaunchHarnessArgs`, `sandboxScreenshotHarnessArgs` (445-473) |
| Filename + containment rules | `src/shared/sandbox-agent.ts:303-336` (`validateScreenshotFilename` forces `.png`), `353-357` (`sandboxOutboxContains`) | plain name only, no `/`, `\`, `..` |
| Tool definitions | `src/main/sandbox-extension.ts:305-530`; params `101-142`; `screenshotTool` `366-435` | typebox schemas, `executionMode: 'sequential'`, live snapshot re-read per call |
| Fail-closed + Outbox guard | `src/main/sandbox-extension.ts:144-155`, `239-282`, `404-424` | realpath-based `screenshotStaysInOutbox`, error `Screenshot did not write inside the Sandbox Outbox.` |
| Result to agent | `src/main/sandbox-extension.ts:427-433` | text `action: sandbox_screenshot\nsandbox: <name>\nhost path: <path>`; `details.hostPath` |
| Registration | `src/main/sandbox-extension.ts:540-596` (`563-565` `pi.registerTool`, `566-568` `<sandbox>` section), `src/main/pi-runtime.ts:112-127` | tools + prompt section per Session worker |
| Harness spawn | `src/main/sandbox-harness.ts:14-80` | `spawn(harnessPath, args)`, env scrubbed of `KDE_SANDBOX_NAME`, kill after timeout |
| Harness `screenshot` | `tools/kde-sandbox/kde-harness:820-885` | `podman exec … python3 -m kde_sandbox.sandbox_ctl screenshot` (`766-788`), expects PNG magic, writes atomically (`806-817`), prints host path |
| Capture inside container | `tools/kde-sandbox/kde_sandbox/sandbox_ctl.py:195-252` | D-Bus `org.kde.KWin` `/org/kde/KWin/ScreenShot2` → `CaptureWorkspace({}, unixfd)`; `QImage::Format_RGB32`, width/height/**stride**, pure-stdlib PNG encode; `cmd_screenshot` `254-262` |
| Nested display | `tools/kde-sandbox/kde_sandbox/nested_bootstrap.py:230-330` | **headless sway** (`WLR_BACKENDS=headless`, `output HEADLESS-1 <WxH>`) → **nested `kwin_wayland --wayland-display <outer> --xwayland --no-lockscreen --width --height --socket wayland-kwin`** → Plasma shell. `KWIN_SCREENSHOT_NO_PERMISSION_CHECKS=1` set at `282-289` |
| Outbox mount | `tools/kde-sandbox/kde-harness:435` | `-v <outbox>:/out:z`; `screenshot` default target `screenshot-<N>.png` (`866-881`) |
| Docs | `docs/agents/kde-sandbox.md:160-178` (`screenshot`), `344-350` (artifact copying), `docs/agents/pi-runtime-seams.md:28-45` | "two space" contract |

Consequences for video: there is **no X11 server of our own** (only Xwayland), **no `ffmpeg` in the harness path today**, and the only proven capture primitive is KWin `ScreenShot2` — one frame per D-Bus call, returning **raw BGRA pixels plus stride**, not just a PNG.

## 2. The artifact pipeline and what video needs

- Kinds are a closed set: `src/shared/artifact.ts:3-5` `ARTIFACT_KINDS = ['link','image','file']`; `buildRef` `79-120` (link → http(s); image/file → absolute or Project-root-relative POSIX path); `isArtifactRef` `189-197`; `parseArtifact` `199-212`; `upsertArtifact` `214-220` (dedupe on `ref`).
- Tool: `src/main/artifact-extension.ts:11-78` (`PRESENT_ARTIFACT_TOOL_NAME`, params `23-37`, description `48-50`, execute `54-73` → `publish(artifact)`); `ARTIFACT_HARNESS_NOTE` `13-14` appended to the system prompt at `src/main/pi-runtime.ts:127`.
- Publish → store → renderer: `pi-runtime.ts:116-118` `onEvent({type:'artifact'})` → `src/main/session-manager.ts:317` `attachments.publishArtifact` → `src/main/attachment-store.ts:70` + `src/shared/attachment-store.ts:111-120` (persisted in app state as JSON, **path only, no blobs**). Bridge `src/main/artifact-bridge.ts:30-35` (push), `47-65` (open: `link` → `openExternal`, anything else → `existsSync` + `openPath`).
- Card rendering: `src/renderer/renderer.ts:721-746` — glyph + title + `ref` + description, **no thumbnail, no inline preview**; glyph map `674-687`; CSS classes `.artifact-glyph-{link,image,file}` `src/renderer/style.css:966-976`. Click → `openArtifact` → OS handler.

Implications:

1. **A `.webm` already works today** as `present_artifact` `kind: "file"` with an absolute path — no code change, no MIME check, no thumbnail, no size limit exists anywhere in the pipeline (searched `src/**`: only string paths are stored).
2. A `video` kind is only worth adding for a nicer card glyph/icon plus (optionally) an inline `<video>` preview; that touches `ARTIFACT_KINDS` + `artifactIcon`/`ARTIFACT_ICON_SHAPES` (renderer.ts:674-687) + `style.css:966-976` + tests `tests/artifact.test.ts:13-22`, `tests/artifact-extension.test.ts:79-110`, `tests/renderer-artifacts.test.ts`.
3. `openPath` plays the video in the user's default player, so **inline playback is not required** for a first cut.

## 3. Capture options for the nested desktop (verified inventory)

Host: Fedora 43 KDE, `XDG_SESSION_TYPE=wayland`, `WAYLAND_DISPLAY=wayland-0`.

```
ffmpeg /usr/bin/ffmpeg (7.1.5, has x11grab, kmsgrab, lavfi; NO pipewire/screencast input)
ffprobe, gst-launch-1.0 (1.26.11; pipewiresrc/pipewiresink, ximagesrc), spectacle, import  → present
grim, wf-recorder, byzanz, peek, xwd, scrot, kooha, wl-screenrec, Xvfb, xvfb-run, recordmydesktop → MISSING
```

Inside `localhost/kde-sandbox:43` (`podman run --rm --network=none … command -v`):

```
/usr/sbin/ffmpeg  /usr/sbin/ffprobe  /usr/sbin/gst-launch-1.0  /usr/sbin/spectacle (6.7.6)  /usr/sbin/grim (1.5.0)
/usr/sbin/kwin_wayland  /usr/sbin/sway  python3 (dbus + gi import OK)   scrot/xwd MISSING
ffmpeg: rpm -qf → ffmpeg-free-7.1.5-1.fc43 ; devices: x11grab, kmsgrab, lavfi (no pipewire)
encoders: libvpx-vp9/libvpx/libaom-av1/gif/mpeg4/libxvid ; NO libx264 ; libopenh264 present but
  `-c:v libopenh264` failed ("Unable to create encoder") with default params
filters: palettegen / paletteuse present
```

Encodes verified inside the image (no host involvement):

```
libvpx-vp9 → t.webm rc=0 size=6521            (testsrc 320x200@5, 1s)
mpeg4     → t2.mp4 rc=0 size=12272
libopenh264 → rc=171 (fails with defaults)
head -c 2560000 /dev/zero | ffmpeg -f rawvideo -pix_fmt bgra -s 320x200 -r 10 -i - \
  -c:v libvpx-vp9 -b:v 400k out.webm  → rc=0 size=1139 ; ffprobe: stream,vp9,320,200
```

Assessment per mechanism:

- **`ffmpeg -f x11grab`**: only an Xwayland display exists (`nested_bootstrap.py:270-330`, socket `/tmp/.X11-unix/X<n>`), which composites X11 clients only — Wayland windows (Plasma shell, Konsole/Wayland apps) are not in it. Not a faithful recorder. **Not recommended.**
- **`grim` / `wf-recorder`**: wlroots-only capture protocols; nested KWin is not wlroots. `grim` is in the image only because it shares one dnf line (`tools/kde-sandbox/Containerfile:19`). `wf-recorder` is absent everywhere. **Not usable.**
- **KWin `ScreenCast` + PipeWire (`spectacle --record`, `kooha`)**: would need xdg-desktop-portal-kde consent + a PipeWire client; `KWIN_SCREENSHOT_NO_PERMISSION_CHECKS=1` (`nested_bootstrap.py:282-289`) bypasses only the *screenshot* check. Nothing in the repo drives portals. **Unverified, high risk.**
- **Frame sampling through the existing `ScreenShot2` primitive** (recommended): `capture_workspace_png()` already returns `width/height/stride` + raw RGB32 (= BGRA) bytes (`sandbox_ctl.py:195-241`). Loop `CaptureWorkspace` inside **one** in-container Python process and pipe raw frames to `ffmpeg -f rawvideo -pix_fmt bgra -s WxH -r FPS -i -` (pipeline above verified). Looping inside the container avoids one `podman exec` (~strictly the dominant cost) per frame.
- **Stop deterministically**: a frame budget (`frames = duration × fps`) inside the loop, then close ffmpeg stdin; no signal choreography needed, and the harness timeout (`duration + 15 s`) is a backstop. Same shape as the existing per-tool timeouts (`src/shared/sandbox-agent.ts:41-47`).
- **Codec/container**: VP9/VP8 WebM is decodable by Electron/Chromium; MPEG-4 Part 2 MP4 (the only MP4 codec available in `ffmpeg-free`) is **not**. So default to `-c:v libvpx-vp9 -b:v ~800k` `.webm`. If H.264 is required later, transcode with the **host** ffmpeg (7.1.5 has `--enable-libx264`), or add `ffmpeg-free`'s `libx264`-free alternative — do not assume it is in the image.
- **Post-hoc GIF / contact sheet**: needed because `docs/agents/proof-and-review.md` requires proof a reviewer can open from the PR, and GitHub PR bodies cannot embed WebM. `palettegen`+`paletteuse` (verified present) or `-vf tile=` gives a GIF/contact sheet without new packages. Options: (a) document `ffmpeg` on the host for the derived GIF, (b) add `--gif` to the recorder. Recommend (a) initially — a derived GIF is a *proof* asset, not a Sandbox artifact.

## 4. Where the agent-facing direction should live

- Stable prompt text is exactly one string: `SANDBOX_PROMPT_SECTION` `src/shared/sandbox-agent.ts:12-18`, injected at `src/main/sandbox-extension.ts:566-568`, pinned byte-identical by `tests/sandbox-agent.test.ts:37-43` + `95-107` and `tests/sandbox-extension.test.ts:179`. Any new sentence must be added in both the constant and `EXPECTED_PROMPT`.
- Tool-level steering: `description`/`promptSnippet` at `src/main/sandbox-extension.ts:367-372` (screenshot) and the new tool's own pair. This is the "when to prefer video" home for the *invocation* rule; the prompt section carries the general rule ("prefer `sandbox_record` over many `sandbox_screenshot` calls when proving multi-step GUI behaviour").
- `ARTIFACT_HARNESS_NOTE` (`src/main/artifact-extension.ts:13-14`) already tells the agent to publish "a prototype URL, an image, or a report or other file" — extend the wording to name a screen recording.
- Docs: `docs/agents/kde-sandbox.md:160-178` (new `record` section), `344-350` (Outbox artifacts + `present_artifact`), `docs/agents/pi-runtime-seams.md:28-45` (says "ten action tools" — update), `docs/agents/verification.md:32,36` ("a screenshot or short GIF" — add video), `.github/PULL_REQUEST_TEMPLATE.md:12-16` (`## Screenshot / GIF`), and `/home/nicholas/workspace/docs/agents/proof-and-review.md` §Proof standard / §PR evidence (a video is not embeddable; the GIF or a linked asset is what a human can audit).
- Skills are the wrong home: only `~/.agents/skills/pr/SKILL.md` and `ea/SKILL.md` mention screenshots at all.

## 5. Concrete proposal: `sandbox_record`

**Names.** `sandbox_record` (label `Sandbox record`), inserted into `SANDBOX_ACTION_TOOL_NAMES` right after `sandbox_screenshot` (`src/shared/sandbox-agent.ts:22-34`). Both tests assert the exact array and length 11 → 12 (`tests/sandbox-agent.test.ts:112-127`, `tests/sandbox-extension.test.ts:149-153`; add `sandbox_record: { duration: 2 }` to `ACTION_PARAMS` at `tests/sandbox-extension.test.ts:136-147`).

**Parameters** (`RECORD_PARAMETERS`, pattern of `SCREENSHOT_PARAMETERS` at `src/main/sandbox-extension.ts:111-117`):

```ts
filename?: string   // plain name in the Outbox, no directories; defaults to record-<N>.webm
duration?: number   // whole seconds, 1..15, default 5
fps?:      number   // 2..15, default 8
```

**Harness contract** — mirror `cmd_screenshot` (`kde-harness:820-885`) and `USAGE` (`55-70`) / handler map (`1392-1406`):

```
kde-harness record --name <slug> [--duration N] [--fps N] [path]
```

In-container `sandbox_ctl.py cmd_record`: verify `shutil.which("ffmpeg")`, loop `CaptureWorkspace` for `duration×fps` frames, pipe raw BGRA to ffmpeg encoding VP9 WebM, write **directly into `/out`** (bind-mounted at `kde-harness:435`), print the container path; the harness resolves `/out` from the container mounts (as at `866-876`) and prints the **host** path. This deviates from `screenshot`'s bytes-over-stdout in one respect (video stays in the Outbox), which is the documented artifact route (`docs/agents/kde-sandbox.md:344`) and avoids buffering megabytes through `podman exec`.

**Agent extension side** — new `sandboxRecordHarnessArgs` beside `sandbox-agent.ts:445-473`, reusing `SCREENSHOT_FILENAME_PATTERN` (`303`) with a `.webm` suffix (so `validateScreenshotFilename`'s forced `.png` at `334` should be generalised rather than duplicated), new `SANDBOX_HARNESS_TIMEOUTS_MS.record` (`41-47`, suggest `45_000` + harness-level `duration + 15`), and the same containment check (`sandbox-extension.ts:275-278`, `404-424`) with `.webm` in place of `.png`.

**Output shape** (same shape as `sandbox-extension.ts:427-433`):

```
action: sandbox_record
sandbox: <name>
host path: /home/<user>/.cache/kde-sandbox/<name>/out/<file>.webm
duration: 5s fps: 8
```

plus `details.hostPath`. **Do not auto-publish**: `createSandboxTools` has no publisher (`sandbox-extension.ts:305`), and threading one through `createSandboxExtension` → `pi-runtime.ts:119-122` would couple the sandbox extension to the artifact extension. Keep `present_artifact` as the single publish path and word the tool description like the screenshot one ("returns the host path for present_artifact", `sandbox-extension.ts:370`).

**Failure modes** and handling:

| Case | Handling |
|---|---|
| Sandbox not usable | existing `failClosedResult` (`sandbox-extension.ts:144-155`) |
| `duration`/`fps` out of range | rejected in the args builder *before* spawning the harness |
| no `ffmpeg` in image | recorder exits nonzero with a clear message; also declare the package in `tools/kde-sandbox/Containerfile:19` (`ffmpeg-free`) so the image is reproducible (today it is inherited from the Kinoite base and `rpm -q ffmpeg` fails) |
| No `libx264` | encode VP9 WebM; never pass `-c:v libx264` inside the container |
| KWin exited / D-Bus error | surface `capture failed: …` + the existing stop/start hint pattern (`kde-harness:854-860`) |
| harness timeout | `timedOut` path in `harnessActionResult` (`sandbox-extension.ts:193-236`) |
| achieved fps < requested | open risk — pin down in a live run (see §6) |

**Minimal file set**

1. `tools/kde-sandbox/kde_sandbox/sandbox_ctl.py` — `cmd_record` + dispatch (`396-405`).
2. `tools/kde-sandbox/kde-harness` — `cmd_record`, `USAGE`, handler map.
3. `tools/kde-sandbox/Containerfile` — add `ffmpeg-free` to the dnf line.
4. `src/shared/sandbox-agent.ts` — tool name, timeout, prompt sentence, args builder, filename rule.
5. `src/main/sandbox-extension.ts` — params, tool definition, registration.
6. Tests: `tests/sandbox-agent.test.ts`, `tests/sandbox-extension.test.ts` (extend the screenshot cases at `289-410`), `tests/sandbox-extension.test.ts:179` prompt literal if the section changes.
7. Docs: `docs/agents/kde-sandbox.md`, `docs/agents/pi-runtime-seams.md`, `docs/agents/verification.md`, `.github/PULL_REQUEST_TEMPLATE.md`.

Note `npm run check:unused-exports` (`package.json` scripts) — any new export must be consumed by production or test code.

## 6. Not verified / open

- **ScreenShot2 loop throughput** (frames/sec, and total wall time for a 10 s clip) — requires starting a live KDE Sandbox; this pass was read-only and started no container.
- Whether KWin's `ScreenCast`/portal path can work headless — not attempted.
- Raw-frame timing drift: whether the loop needs `-use_wallclock_as_timestamps` or duplicated frames to keep real-time pacing.
- Inline `<video>` playback in the renderer — no inline preview exists today (`renderer.ts:721-746`), so playback is via `openPath` (`artifact-bridge.ts:59-65`) and remains untested.
- `libopenh264` failure with defaults was observed; a working parameter set was not searched (VP9 WebM makes it unnecessary).

## Architecture summary

Session worker → `pi-runtime.ts` extensionFactories → `createArtifactExtension` (publish callback → `onEvent({type:'artifact'})` → `session-manager` → `attachment-store` → renderer Artifacts tab) and `createSandboxExtension` (tools + `<sandbox>` prompt section). Each `sandbox_*` tool re-reads the live snapshot, builds argv via a pure builder in `src/shared/sandbox-agent.ts`, spawns `kde-harness` (`src/main/sandbox-harness.ts`), which `podman exec`s `python3 -m kde_sandbox.sandbox_ctl` **inside** the container against the nested KWin D-Bus `ScreenShot2`. Bytes/PNG return over stdout, get written to the host Outbox, and the absolute path is returned as text + `details.hostPath` for a later `present_artifact`.

## Start here

`src/shared/sandbox-agent.ts:445-473` + `src/main/sandbox-extension.ts:366-435` — the exact template a new `sandbox_record` tool copies (validation → argv → harness → Outbox containment → result text); `tools/kde-sandbox/kde_sandbox/sandbox_ctl.py:195-252` is the capture primitive the recorder must reuse.
