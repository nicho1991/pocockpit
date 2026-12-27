# Nested sway + KWin with virtual input helpers

We need real GUI rendering, real pointer/keyboard input, and screen capture inside rootless Podman without sudo or the host session. The Nested Desktop is therefore headless sway hosting a nested KWin, with persistent virtual-keyboard and virtual-pointer Input Helpers sending evdev keycodes into KWin and frames captured through KWin's `ScreenShot2` interface.

## Considered Options

- **AT-SPI semantic drive**: works in the stock image, but is semantic only — no coordinate clicks, no raw shortcuts, no event filters; unusable for arbitrary desktop apps.
- **KRdp / RDP**: server, auth, and virtual monitor verified, but frame delivery and input injection unproven.
- **`ydotool` / uinput**: blocked rootless because `/dev/uinput` is root-only; enabling would require host changes and widen host input attack surface.
- **X11 / `xdotool`**: unavailable — Fedora 43 KDE ships no X11 session.
- **`wtype` / `wlrctl`**: mismatch with KWin's own XKB layout and one-shot devices lose events before KWin binds them; replaced by the persistent Input Helpers.

## Consequences

- KWin requires `--cap-add=sys_nice` and `/dev/dri/renderD128`, and commands must not pass `--privileged`, host Wayland/D-Bus sockets, or `/dev/uinput`.
- Input is limited to the US evdev layout and plain ASCII/control-keys; higher-level semantic access stays a documented AT-SPI fallback.
- There is no logind, systemd user session, or xdg-desktop-portal inside the Sandbox; tests needing those require a VM.
