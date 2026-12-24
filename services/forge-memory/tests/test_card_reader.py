"""The shared figure reader gives the same lines as the one here, and a reader goes on alone when it is away."""

from __future__ import annotations

import threading

import pytest

pytest.importorskip("numpy")
from PIL import Image  # noqa: E402

from forge_memory.read import card_reader  # noqa: E402
from forge_memory.read.numbers import Line, PictureReader  # noqa: E402

LINES = [Line("Front 1.5 m", (0.1, 0.2, 0.3, 0.4), (("Front", (0.1, 0.2, 0.2, 0.4)), ("1.5", (0.2, 0.2, 0.25, 0.4))), 0.97)]


@pytest.fixture
def shared(monkeypatch):
    seen = []

    def here(self, pixels):
        seen.append(pixels.shape)
        if pixels.shape[0] == 13:
            raise RuntimeError("the card is full")
        return LINES

    monkeypatch.setattr(PictureReader, "here", here)
    server = card_reader.serve(0, 1)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("FORGE_OCR_URL", f"http://127.0.0.1:{server.server_port}")
    yield seen
    server.shutdown()


def test_the_same_lines_come_back(shared):
    assert PictureReader().lines(Image.new("RGB", (30, 20))) == LINES and shared == [(20, 30, 3)]


def test_when_it_can_not_the_page_is_read_here(shared, monkeypatch):
    with pytest.raises(RuntimeError):  # asked for once there and once here
        PictureReader().lines(Image.new("RGB", (30, 13)))
    assert len(shared) == 2
    monkeypatch.setenv("FORGE_OCR_URL", "http://127.0.0.1:9")
    assert PictureReader().lines(Image.new("RGB", (30, 20))) == LINES
