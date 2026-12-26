"""One process that holds the figure reader on the graphics card, for all readers of this computer. It gives the same answer as the reader on the processor, many times faster.

FORGE_OCR_DEVICE=cuda python -m forge_memory.read.card_reader --at /run/user/1000/forge-ocr/a
It listens at a file in a folder that only this user can open, not at a port: nobody else can ask it, and nobody can stand in for it. When it is away or the card is full, each reader does the page itself: nothing is lost, it only takes longer.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import queue
import socket
import socketserver
import sys
import threading
import time
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any

from .numbers import Line, PictureReader

MOST = 400_000_000  # bytes of one picture
PATIENCE = 900  # seconds; reading the page alone on the processor takes much longer when the computer is full
TELL = 60


def to_plain(lines: list[Line]) -> list:
    return [[line.text, line.box, line.words, line.score] for line in lines]


def from_plain(rows: list) -> list[Line]:
    return [Line(text, tuple(box), tuple((word, tuple(place)) for word, place in words), score) for text, box, words, score in rows]


def ask(address: str, pixels: Any) -> list[Line] | None:
    """The lines of the picture, or None when the shared reader can not do it."""
    high, wide = pixels.shape[:2]
    line = _Line("reader", timeout=PATIENCE)
    line.at = address
    try:
        line.request("POST", f"/{high}/{wide}", pixels.tobytes())
        answer = line.getresponse()
        data = answer.read()
        return from_plain(json.loads(data)) if answer.status == 200 else None
    except (OSError, http.client.HTTPException, ValueError):
        return None
    finally:
        line.close()


class _Line(http.client.HTTPConnection):
    at = ""

    def connect(self) -> None:
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.at)


class Desk:
    """Pages are read in the order they come in. A lock would let some wait for minutes while others go past them."""

    def __init__(self, engines: int) -> None:
        self.waiting: queue.Queue[tuple[Any, Future]] = queue.Queue()
        self.done, self.took, self.since = 0, 0.0, time.monotonic()
        self.lock = threading.Lock()
        for _ in range(engines):
            threading.Thread(target=self._work, daemon=True).start()

    def read(self, pixels: Any) -> list[Line]:
        answer: Future = Future()
        self.waiting.put((pixels, answer))
        return answer.result()

    def _work(self) -> None:
        reader = PictureReader()
        reader._shared = ""
        while True:
            pixels, answer = self.waiting.get()
            start = time.monotonic()
            try:
                answer.set_result(reader.here(pixels))
            except Exception as problem:  # noqa: BLE001  the one who asked reads the page itself
                answer.set_exception(problem)
            self._tell(time.monotonic() - start)

    def _tell(self, took: float) -> None:
        with self.lock:
            self.done, self.took = self.done + 1, self.took + took
            if (gone := time.monotonic() - self.since) < TELL:
                return
            print(f"{self.done} pictures in {gone:.0f}s, {self.took / self.done:.2f}s each, {self.waiting.qsize()} waiting", flush=True)
            self.done, self.took, self.since = 0, 0.0, time.monotonic()


def _private(at: Path) -> Path:
    """The folder belongs to this user and is closed to all others. What an earlier reader left there is cleared."""
    at.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    folder = at.parent.stat()
    if folder.st_uid != os.getuid() or folder.st_mode & 0o077:
        raise PermissionError(f"{at.parent} is open to others")
    at.unlink(missing_ok=True)
    return at


def serve(at: Path, engines: int) -> socketserver.ThreadingUnixStreamServer:
    import numpy

    desk = Desk(engines)

    class Door(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            pass

        def do_POST(self) -> None:
            try:
                high, wide = (int(part) for part in self.path.strip("/").split("/"))
                size = int(self.headers.get("Content-Length") or 0)
                if size != high * wide * 3 or not 0 < size <= MOST:
                    raise ValueError(self.path)
                pixels = numpy.frombuffer(self.rfile.read(size), dtype=numpy.uint8).reshape(high, wide, 3)
                body, status = json.dumps(to_plain(desk.read(pixels))).encode(), 200
            except Exception as problem:  # noqa: BLE001  the one who asks reads the page itself
                body, status = type(problem).__name__.encode(), 500
                print(f"not read: {type(problem).__name__}", flush=True)
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = socketserver.ThreadingUnixStreamServer(str(_private(at)), Door)
    server.daemon_threads = True
    server.request_queue_size = 64
    return server


def main() -> int:
    parser = argparse.ArgumentParser(prog="card_reader", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--at", type=Path, required=True)
    parser.add_argument("--engines", type=int, default=2)
    args = parser.parse_args()
    server = serve(args.at, args.engines)
    print("ready", flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
