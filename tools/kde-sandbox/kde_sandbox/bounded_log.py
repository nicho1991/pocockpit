"""Bounded on-disk logs for the Sandbox Nested Desktop processes."""

from __future__ import annotations

import os
import select
import sys
import threading
from pathlib import Path
from typing import BinaryIO, Callable, Protocol

DEFAULT_MAX_BYTES = 2 * 1024 * 1024
DEFAULT_CHUNK_BYTES = 64 * 1024
DEFAULT_POLL_SECONDS = 0.2


def tail_bytes(data: bytes, limit: int) -> bytes:
    """Return at most limit newest bytes, starting on a whole line when possible."""
    if limit <= 0:
        return b""
    if len(data) <= limit:
        return data
    start = len(data) - limit
    if data[start - 1] == 0x0A:
        return data[start:]
    newline = data.find(b"\n", start)
    if newline != -1 and newline + 1 < len(data):
        return data[newline + 1 :]
    return data[start:]


class BoundedLogFile:
    """Log file capped at max_bytes that retains the newest tail.

    Rewrites happen through the writer's own handle from offset zero, so a
    rotation never leaves a sparse hole at the previous end-of-file offset.
    """

    def __init__(self, path: str | os.PathLike[str], max_bytes: int = DEFAULT_MAX_BYTES) -> None:
        if max_bytes <= 0:
            raise ValueError("max_bytes must be positive")
        self.path = Path(path)
        self.max_bytes = max_bytes
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = open(self.path, "w+b")
        self._size = 0

    def __enter__(self) -> "BoundedLogFile":
        return self

    def __exit__(self, *_exc_info) -> None:
        self.close()

    @property
    def size(self) -> int:
        return self._size

    def write(self, data: bytes) -> None:
        if not data:
            return
        if len(data) >= self.max_bytes:
            self._rewrite(tail_bytes(data, self.max_bytes))
            return
        if self._size + len(data) > self.max_bytes:
            keep = min(self.max_bytes // 2, self.max_bytes - len(data))
            retained = self._read_tail(keep)
            self._rewrite(tail_bytes(retained + data, self.max_bytes))
            return
        self._fh.seek(0, os.SEEK_END)
        self._fh.write(data)
        self._fh.flush()
        self._size += len(data)

    def flush(self) -> None:
        self._fh.flush()

    def close(self) -> None:
        if not self._fh.closed:
            self._fh.close()

    def _read_tail(self, limit: int) -> bytes:
        self._fh.flush()
        if limit <= 0 or self._size == 0:
            return b""
        start = max(0, self._size - limit)
        self._fh.seek(start)
        return self._fh.read(self._size - start)

    def _rewrite(self, content: bytes) -> None:
        self._fh.seek(0)
        self._fh.write(content)
        self._fh.truncate(len(content))
        self._fh.flush()
        self._size = len(content)


class LogSink(Protocol):
    path: Path

    def write(self, data: bytes) -> None: ...

    def close(self) -> None: ...


def _print_error(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


class BoundedLogDrainer:
    """Drain a process output pipe into a bounded log on a daemon thread."""

    def __init__(
        self,
        log: LogSink,
        *,
        chunk_bytes: int = DEFAULT_CHUNK_BYTES,
        poll_seconds: float = DEFAULT_POLL_SECONDS,
        on_error: Callable[[str], None] | None = None,
    ) -> None:
        if chunk_bytes <= 0:
            raise ValueError("chunk_bytes must be positive")
        if poll_seconds <= 0:
            raise ValueError("poll_seconds must be positive")
        self._log = log
        self._chunk_bytes = chunk_bytes
        self._poll_seconds = poll_seconds
        self._on_error = on_error or _print_error
        self._stream: BinaryIO | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._error: Exception | None = None
        self._log_closed = False

    @property
    def path(self) -> Path:
        return self._log.path

    @property
    def error(self) -> Exception | None:
        return self._error

    def start(self, stream: BinaryIO) -> "BoundedLogDrainer":
        if self._thread is not None:
            raise RuntimeError("drainer already started")
        self._stream = stream
        self._thread = threading.Thread(
            target=self._run, name=f"bounded-log-{self._log.path.name}", daemon=True
        )
        self._thread.start()
        return self

    def join(self, timeout: float | None = None) -> bool:
        if self._thread is None:
            return True
        self._thread.join(timeout)
        return not self._thread.is_alive()

    def stop(self, timeout: float | None = 5.0) -> bool:
        self._stop.set()
        return self.join(timeout)

    def _run(self) -> None:
        stream = self._stream
        assert stream is not None
        discarding = False
        try:
            fd = stream.fileno()
            while not self._stop.is_set():
                ready, _, _ = select.select([fd], [], [], self._poll_seconds)
                if not ready:
                    continue
                chunk = os.read(fd, self._chunk_bytes)
                if not chunk:
                    break
                if discarding:
                    continue
                try:
                    self._log.write(chunk)
                except Exception as exc:
                    self._record_error(exc, "discarding output so the process can keep running")
                    discarding = True
                    self._close_log()
        except Exception as exc:
            self._record_error(exc, "stopped draining")
        finally:
            self._close_log()
            try:
                stream.close()
            except Exception:
                pass

    def _record_error(self, exc: Exception, consequence: str) -> None:
        if self._error is not None:
            return
        self._error = exc
        message = f"nested-bootstrap: log drainer for {self.path} failed: {exc}; {consequence}"
        try:
            self._on_error(message)
        except Exception:
            pass

    def _close_log(self) -> None:
        if self._log_closed:
            return
        self._log_closed = True
        try:
            self._log.close()
        except Exception as exc:
            self._record_error(exc, "could not close the log file")
