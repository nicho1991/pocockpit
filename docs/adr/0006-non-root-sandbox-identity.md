# Run sandbox apps as non-root uid 1000

Sandbox processes run as a non-root uid 1000 user added to the derived image, launched with `--userns=keep-id` and a fixed home/XDG tree, rather than as container root. Rootless Podman's default container root would map bind-mount writes to the host user, but Electron/Chromium-based desktop apps (Desktop Timer, Pocockpit) refuse to run as root without disabling their sandbox; non-root uid 1000 keeps them working and still lands bind-mount writes as host uid 1000. Verified: `--cap-add=sys_nice` reaches the file-capped `kwin_wayland` via the ambient set, `/dev/dri/renderD128` opens, ScreenShot2 capture and input injection work, and host mount files are owned by uid 1000.

## Considered Options

- **Container root (uid 0-in-userns)**: the original spike recipe; works for KWrite and file ownership, but forces `--no-sandbox` for Electron/Chromium and misrepresents a normal desktop user.
- **Rootless `--userns=keep-id` without an image user**: numeric uid 1000 works, but the image has no passwd entry, so `HOME` resolves to `/`; a real image user with fixed home is required.

## Consequences

- The derived image owns a uid 1000 user and fixed home; `run`, `launch`, compositors, and Input Helpers all execute as that user.
- If a future constraint makes non-root infeasible, the documented fallback is container root with an explicit Electron `--no-sandbox` caveat.
