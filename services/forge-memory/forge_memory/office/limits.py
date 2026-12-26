"""How much a file may cost, and how the reading half stays out of the way on a busy computer. Works on Linux and on Windows."""

from __future__ import annotations

import contextlib
import ctypes
import json
import os
import shutil
import sys
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

WINDOWS = sys.platform == "win32"
MB = 1024 * 1024


@dataclass(frozen=True)
class Limits:
    """For one file. A file over a limit is known by its name only."""

    bytes: int = 300 * MB
    seconds: int = 120
    memory: int = 2000 * MB
    pages: int = 3000
    unpacked: int = 500 * MB  # office files are zip files; this is what they may grow to
    parts: int = 20_000
    rows: int = 5000  # of one table or sheet
    page_chars: int = 200_000
    file_chars: int = 4_000_000


def go_gently() -> None:
    """Everything else on this computer comes first."""
    if WINDOWS:
        kernel = ctypes.windll.kernel32
        kernel.SetPriorityClass(ctypes.c_void_p(kernel.GetCurrentProcess()), 0x4000)  # below normal
    else:
        os.nice(max(0, 15 - os.nice(0)))


def cap_own_memory(limit: int) -> None:
    """A hard end for a file that grows faster than anybody can look. On Windows only the watcher in child.py helps."""
    if not WINDOWS:
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (limit + 500 * MB, limit + 500 * MB))


class _WindowsMemory(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong), *((name, ctypes.c_ulonglong) for name in ("total", "free", "a", "b", "c", "d", "e"))]


class _WindowsProcess(ctypes.Structure):
    _fields_ = [("cb", ctypes.c_ulong), ("faults", ctypes.c_ulong), *((name, ctypes.c_size_t) for name in ("peak", "now", "a", "b", "c", "d", "e", "f"))]


def free_memory() -> int:
    if WINDOWS:
        seen = _WindowsMemory(length=ctypes.sizeof(_WindowsMemory))
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(seen))
        return int(seen.free)
    return _kilobytes(Path("/proc/meminfo"), "MemAvailable:")


def memory_of(process: int) -> int:
    """What a process holds now; 0 when it is gone."""
    if not WINDOWS:
        try:
            return _kilobytes(Path(f"/proc/{process}/status"), "VmRSS:")
        except OSError:
            return 0
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = ctypes.c_void_p
    handle = kernel.OpenProcess(0x1000 | 0x0010, False, process)
    if not handle:
        return 0
    try:
        seen = _WindowsProcess(cb=ctypes.sizeof(_WindowsProcess))
        ask = ctypes.WinDLL("psapi").GetProcessMemoryInfo
        ask.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
        return int(seen.now) if ask(handle, ctypes.byref(seen), seen.cb) else 0
    finally:
        kernel.CloseHandle(ctypes.c_void_p(handle))


def _kilobytes(file: Path, name: str) -> int:
    for line in file.read_text().splitlines():
        if line.startswith(name):
            return int(line.split()[1]) * 1024
    return 0


class Pause:
    """Waits while the computer is short of memory or disk. Says so once, and once again when it goes on."""

    def __init__(self, folder: Path, least_memory: int, least_disk: int, tell: Callable[[str], None] = print,
                 memory: Callable[[], int] = free_memory, disk: Callable[[Path], int] = lambda folder: shutil.disk_usage(folder).free, step: float = 5) -> None:
        self.folder, self.least_memory, self.least_disk, self.tell = folder, least_memory, least_disk, tell
        self.memory, self.disk, self.step = memory, disk, step
        self.waiting, self._lock = False, threading.Lock()

    def short_of(self) -> str:
        if self.memory() < self.least_memory:
            return "memory"
        return "disk space" if self.disk(self.folder) < self.least_disk else ""

    def wait(self, stop: threading.Event) -> None:
        while not stop.is_set():
            short = self.short_of()
            self._say(short)
            if not short:
                return
            stop.wait(self.step)

    def _say(self, short: str) -> None:
        with self._lock:
            if bool(short) != self.waiting:
                self.waiting = bool(short)
                self.tell(f"waiting: this computer is short of {short}" if short else "going on")


# The connector keeps every file on the main disk while it sends it, and the live search shares that disk.
SERVED_AT_ONCE = 1536 << 20  # of our files, over all programs of ours together
ALONE = 300 << 20  # a file larger than this is asked for with nothing beside it
LEAST_FREE = 16 << 30
BOOK = "/dev/shm/forge-served.json"


def may_ask(asked: dict[str, int], size: int, free: int) -> bool:
    """`asked` is what our programs are being sent right now."""
    if free - size - sum(asked.values()) < LEAST_FREE:
        return False
    if not asked:
        return True
    return size <= ALONE and max(asked.values()) <= ALONE and sum(asked.values()) + size <= SERVED_AT_ONCE


@contextlib.contextmanager
def room(size: int, book: str = BOOK, free: Callable[[], int] = lambda: shutil.disk_usage("/").free, step: float = 2) -> Iterator[None]:
    """Waits until a file of this size may be asked for. Without Linux's file locks (a test on Windows) there is nothing to guard."""
    try:
        import fcntl
    except ImportError:
        yield
        return
    mine = f"{os.getpid()}:{threading.get_ident()}"

    def alive(key: str) -> bool:
        try:
            os.kill(int(key.split(":")[0]), 0)
        except (OSError, ValueError):
            return False
        return True

    def change(update: Callable[[dict], bool]) -> bool:
        with os.fdopen(os.open(book, os.O_RDWR | os.O_CREAT, 0o600), "r+", encoding="utf8") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            try:
                asked = json.load(handle)
            except ValueError:
                asked = {}
            asked = {key: held for key, held in asked.items() if alive(key)}
            done = update(asked)
            handle.seek(0)
            handle.truncate()
            json.dump(asked, handle)
        return done

    def take(asked: dict) -> bool:
        if not may_ask(asked, size, free()):
            return False
        asked[mine] = size
        return True

    while not change(take):
        time.sleep(step)
    try:
        yield
    finally:
        change(lambda asked: asked.pop(mine, None) is not None)
