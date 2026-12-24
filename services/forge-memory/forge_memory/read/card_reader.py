"""One process that holds the figure reader on the graphics card, for all readers of this computer. It gives the same answer as the reader on the processor, many times faster.

FORGE_OCR_DEVICE=cuda python -m forge_memory.read.card_reader --port 55475
Private to this computer. When it is away or the card is full, each reader does the page itself: nothing is lost, it only takes longer.
"""

from __future__ import annotations

import argparse
import http.client
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .numbers import Line, PictureReader

MOST = 400_000_000  # bytes of one picture
PATIENCE, SLOW = 240, 3


def to_plain(lines: list[Line]) -> list:
    return [[line.text, line.box, line.words, line.score] for line in lines]


def from_plain(rows: list) -> list[Line]:
    return [Line(text, tuple(box), tuple((word, tuple(place)) for word, place in words), score) for text, box, words, score in rows]


def ask(address: str, pixels: Any) -> list[Line] | None:
    """The lines of the picture, or None when the shared reader can not do it."""
    high, wide = pixels.shape[:2]
    line = http.client.HTTPConnection(address.removeprefix("http://"), timeout=PATIENCE)
    try:
        line.request("POST", f"/{high}/{wide}", pixels.tobytes())
        answer = line.getresponse()
        data = answer.read()
        return from_plain(json.loads(data)) if answer.status == 200 else None
    except (OSError, http.client.HTTPException, ValueError):
        return None
    finally:
        line.close()


def serve(port: int, engines: int) -> ThreadingHTTPServer:
    import numpy

    free: list[PictureReader] = [PictureReader() for _ in range(engines)]
    for reader in free:
        reader._shared = ""
    turn, lock = threading.Semaphore(engines), threading.Lock()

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
                with turn:
                    with lock:
                        reader = free.pop()
                    try:
                        start = time.monotonic()
                        body, status = json.dumps(to_plain(reader.here(pixels))).encode(), 200
                        if time.monotonic() - start > SLOW:
                            print(f"slow: {high} x {wide} dots, {time.monotonic() - start:.1f}s", flush=True)
                    finally:
                        with lock:
                            free.append(reader)
            except Exception as problem:  # noqa: BLE001  the one who asks reads the page itself
                body, status = type(problem).__name__.encode(), 500
                print(f"not read: {type(problem).__name__}", flush=True)
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer(("127.0.0.1", port), Door)


def main() -> int:
    parser = argparse.ArgumentParser(prog="card_reader", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=55475)
    parser.add_argument("--engines", type=int, default=2)
    args = parser.parse_args()
    server = serve(args.port, args.engines)
    print("ready", flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
