"""Words on an attached picture: a made-up picture is read, anything else is refused."""

from __future__ import annotations

import base64
import io
import os
import shutil

import pytest

pytest.importorskip("fastapi")
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from forge_memory.door.words import words_of  # noqa: E402


def sent(image: Image.Image, form: str = "PNG") -> str:
    out = io.BytesIO()
    image.save(out, form)
    return base64.b64encode(out.getvalue()).decode()


def test_what_is_not_a_picture_is_refused():
    assert words_of("not base64!") is None
    assert words_of(base64.b64encode(b"%PDF-1.4 no picture").decode()) is None
    assert words_of(sent(Image.new("L", (20, 20), 255), "GIF")) is None


@pytest.mark.skipif(not (os.environ.get("FORGE_TESSERACT") or shutil.which("tesseract")), reason="no reader of pictures here")
def test_the_words_of_a_picture_are_read():
    image = Image.new("L", (900, 200), 255)
    ImageDraw.Draw(image).text((30, 60), "PLOT AREA 450 SQM", fill=0, font=ImageFont.load_default(size=64))
    assert "450" in words_of(sent(image))


def test_only_two_pictures_are_read_at_once_and_each_has_a_time_limit(monkeypatch):
    from forge_memory.door import words
    from forge_memory.door.rooms import Busy

    seen = {}

    def read(image, **more):
        seen.update(more)
        return "words"

    monkeypatch.setattr("pytesseract.image_to_string", read)
    assert words.words_of(sent(Image.new("L", (20, 20), 255))) == "words"
    assert 0 < seen["timeout"] <= 60
    monkeypatch.setattr(words, "WAIT", 0.01)
    with words.TURNS, words.TURNS, pytest.raises(Busy):
        words.words_of(sent(Image.new("L", (20, 20), 255)))
