"""Host-side runtime directory guardrails for the KDE Sandbox Harness."""

from __future__ import annotations

import errno
import shutil
from pathlib import Path

MIN_RUNTIME_FREE_BYTES = 64 * 1024 * 1024


def format_bytes(value: int) -> str:
    if value >= 1024 * 1024:
        return f"{value / (1024 * 1024):.1f} MiB"
    if value >= 1024:
        return f"{value / 1024:.1f} KiB"
    return f"{value} B"


def disk_free_bytes(path: Path) -> int | None:
    probe = path
    while not probe.exists():
        parent = probe.parent
        if parent == probe:
            return None
        probe = parent
    try:
        return shutil.disk_usage(probe).free
    except OSError:
        return None


def runtime_space_error(
    runtime_dir: Path,
    free_bytes: int | None,
    *,
    minimum: int = MIN_RUNTIME_FREE_BYTES,
) -> str | None:
    if free_bytes is None or free_bytes >= minimum:
        return None
    runtime_base = runtime_dir.parent
    return (
        f"$XDG_RUNTIME_DIR ({runtime_base}) has only {format_bytes(free_bytes)} free; "
        f"the Sandbox runtime state needs at least {format_bytes(minimum)}. "
        "Free space before starting a Sandbox: check 'df -h "
        f"{runtime_base}' and 'du -sh {runtime_dir}/*', remove leftover runtime files, "
        "or stop stale Sandboxes with 'kde-harness stop --name <slug>'."
    )


def is_no_space_error(exc: BaseException) -> bool:
    return isinstance(exc, OSError) and exc.errno == errno.ENOSPC


def runtime_full_message(runtime_dir: Path) -> str:
    runtime_base = runtime_dir.parent
    return (
        f"$XDG_RUNTIME_DIR ({runtime_base}) is full (No space left on device) while "
        f"preparing the Sandbox runtime state under {runtime_dir}. "
        "Free space before starting a Sandbox: check 'df -h "
        f"{runtime_base}' and 'du -sh {runtime_dir}/*', remove leftover runtime files, "
        "or stop stale Sandboxes with 'kde-harness stop --name <slug>'."
    )
