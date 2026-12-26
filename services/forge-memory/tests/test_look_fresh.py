"""The words of a page do not depend on what was read before."""

import pypdfium2
import pytest

from forge_memory.read.look.fresh import fresh_words
from forge_memory.read.look.sources import PageWords
from forge_memory.read.look.words import Word


def test_a_page_is_read_in_a_process_of_its_own(tmp_path):
    path = tmp_path / "empty.pdf"
    doc = pypdfium2.PdfDocument.new()
    doc.new_page(200, 200)
    doc.save(path)
    assert fresh_words(str(path), 1) == []


def test_a_file_that_can_not_be_read_is_told_and_not_taken_for_an_empty_page(tmp_path):
    with pytest.raises(ValueError, match="page 3"):
        fresh_words(str(tmp_path / "none.pdf"), 3)


def test_the_words_of_a_page_are_read_once_and_kept(tmp_path, monkeypatch):
    from forge_memory.read.look import sources

    asked = []
    words = [Word(f"w{n}", (0.1, 0.1, 0.2, 0.2)) for n in range(9)]
    monkeypatch.setattr(sources, "fresh_words", lambda file, page, typed: asked.append((file, page, typed)) or words)
    for _ in range(2):
        assert PageWords("a.pdf", 4, lambda: None, tmp_path, None).typed_words() == words
    assert asked == [("a.pdf", 4, True)]
