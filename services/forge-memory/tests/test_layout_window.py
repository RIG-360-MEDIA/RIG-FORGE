"""A page must not lose its tables because the shared graphics card had no room for a moment."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

paper = pytest.importorskip("forge_memory.read.paper")


@pytest.fixture
def tried(monkeypatch):
    calls = []

    def convert(file, first, last, threads):
        calls.append(first)
        if len(calls) == 1:
            raise MemoryError("no room")
        return "laid out"

    monkeypatch.setattr(paper.layout, "convert_pdf_window", convert)
    monkeypatch.setattr(paper, "PAUSE", 0)
    monkeypatch.setattr(paper, "_give_back", lambda: calls.append("gave back"))
    return calls


def test_on_the_card_a_window_is_tried_twice(monkeypatch, tried):
    monkeypatch.setenv("FORGE_LAYOUT_DEVICE", "cuda")
    assert paper._window("a.pdf", 1, 12, 2) == "laid out" and tried == [1, "gave back", 1, "gave back"]


def test_on_the_processor_a_fault_is_a_fault(monkeypatch, tried):
    monkeypatch.setenv("FORGE_LAYOUT_DEVICE", "cpu")
    with pytest.raises(MemoryError):
        paper._window("a.pdf", 1, 12, 2)
