"""One file at a time in a process of its own. A file that takes too long or too much memory takes only that process with it."""

from __future__ import annotations

import json
import multiprocessing as mp
import signal
import time
from dataclasses import replace
from multiprocessing.connection import Connection

from .limits import Limits, cap_own_memory, go_gently, memory_of
from .readers import Read, from_plain, read_file, to_plain

READY, START = b"ready", 180  # seconds; a busy computer may need long to start a process
FILES_EACH = 300  # then a fresh process, so small leaks never add up


def _serve(line: Connection, limits: Limits) -> None:
    """The child: bytes in, plain JSON out. It never writes a file and never opens a connection."""
    signal.signal(signal.SIGINT, signal.SIG_IGN)  # Ctrl-C is for the parent, which lets the file in hand finish
    go_gently()
    from . import read_other, read_pdf, read_sheets, read_word  # noqa: F401  all at once, so that no file pays for it with its own time

    cap_own_memory(limits.memory)
    line.send_bytes(READY)
    while True:
        try:
            kind, data = line.recv_bytes().decode(), line.recv_bytes()
        except (EOFError, OSError):
            return
        try:
            answer = json.dumps(to_plain(_read(kind, data, limits)))
        except MemoryError:
            answer = json.dumps(to_plain(Read("too_big", problems=("the file needs too much memory",))))
        del data
        line.send_bytes(answer.encode())


def _read(kind: str, data: bytes, limits: Limits) -> Read:
    family, _, ending = kind.partition(":")
    if not ending:
        return read_file(family, data, limits)
    from .archives import read_container

    return read_container(ending, data, limits)


class Reader:
    """Belongs to one thread. Makes its process when it is needed and again after it was ended."""

    def __init__(self, limits: Limits, *, target=_serve) -> None:
        self.limits, self.target = limits, target
        self._child: mp.process.BaseProcess | None = None
        self._line: Connection | None = None
        self._done = 0

    def read(self, kind: str, data: bytes) -> Read:
        answer = self.ask(kind, data)
        return answer if isinstance(answer, Read) else from_plain(json.loads(answer))

    def ask(self, kind: str, data: bytes) -> bytes | Read:
        """What the child wrote, or why there is nothing."""
        self._ready()
        try:
            self._line.send_bytes(kind.encode())
            self._line.send_bytes(data)
            answer = self._wait()
        except (BrokenPipeError, EOFError, OSError):
            answer = Read("damaged", problems=("the reader broke down on this file",))
        if isinstance(answer, Read):
            self.close()
            return answer
        self._done += 1
        if self._done >= FILES_EACH:
            self.close()
        return answer

    def _wait(self) -> bytes | Read:
        until = time.monotonic() + self.limits.seconds * 1.25 + 5  # the child stops by itself a little earlier and keeps what it has
        while not self._line.poll(0.2):
            if not self._child.is_alive():
                return Read("damaged", problems=("the reader broke down on this file",))
            if time.monotonic() > until:
                return Read("too_slow", problems=("the file takes too long",))
            if memory_of(self._child.pid) > self.limits.memory:
                return Read("too_big", problems=("the file needs too much memory",))
        return self._line.recv_bytes()

    def _ready(self) -> None:
        if self._child is not None and self._child.is_alive():
            return
        self.close()
        own, theirs = mp.get_context("spawn").Pipe()
        self._child = mp.get_context("spawn").Process(target=self.target, args=(theirs, replace(self.limits)), daemon=True)
        self._child.start()
        theirs.close()
        self._line, self._done = own, 0
        try:
            if own.poll(START) and own.recv_bytes() == READY:
                return
        except (EOFError, OSError):
            pass
        self.close()
        raise RuntimeError("the reading process does not start")

    def close(self) -> None:
        if self._line is not None:
            self._line.close()
        if self._child is not None:
            self._child.kill()
            self._child.join(10)
        self._child = self._line = None
