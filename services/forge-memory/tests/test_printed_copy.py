"""A web page or a Word file is read from the print we made of it, and only from the print of that very file."""

from __future__ import annotations

import pytest

pytest.importorskip("docling")

from forge_memory.read.run import printed_copy  # noqa: E402


def test_the_print_of_this_very_file_is_used(tmp_path, monkeypatch):
    monkeypatch.setenv("FORGE_PRINTED_DIR", str(tmp_path))
    (tmp_path / f"{'a' * 64}.pdf").write_bytes(b"%PDF-1.4")
    assert printed_copy("a" * 64) == tmp_path / f"{'a' * 64}.pdf"
    assert printed_copy("b" * 64) is None


def test_without_a_folder_there_is_no_print(monkeypatch):
    monkeypatch.delenv("FORGE_PRINTED_DIR", raising=False)
    assert printed_copy("a" * 64) is None
