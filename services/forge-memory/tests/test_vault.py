"""Papers of the collector's folder: each file once, looked up in one go, and a paper that is only a photo becomes a page."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from forge_memory.read.vault import files_of, papers  # noqa: E402


def _vault(folder: Path) -> Path:
    for place, name in (("open", "a" * 64 + ".pdf"), ("in-house-only", "b" * 64 + ".pdf"), ("open", "c" * 64 + ".jpg")):
        (folder / "files" / place).mkdir(parents=True, exist_ok=True)
        (folder / "files" / place / name).write_bytes(b"x")
    rows = [{"state": "Northland", "sha256": letter * 64, "title": letter} for letter in "aabcd"] + [{"state": "Southland", "sha256": "a" * 64}]
    (folder / "papers.jsonl").write_text("\n".join(map(json.dumps, rows)), "utf8")
    return folder


def test_every_file_once_and_the_missing_one_is_left_out(tmp_path):
    vault = _vault(tmp_path)
    got = list(papers(vault, "Northland"))
    assert [one.title for one in got] == ["a", "b", "c"] and [one.in_house for one in got] == [False, True, False]
    assert list(papers(vault, "Northland", held=files_of([vault]))) == got


def test_a_photo_of_a_paper_becomes_a_page_of_paper_size(tmp_path):
    pytest.importorskip("psycopg")
    Image = pytest.importorskip("PIL.Image")
    pdfium = pytest.importorskip("pypdfium2")
    run = pytest.importorskip("forge_memory.read.run")
    Image.new("RGB", (1200, 1700), "white").save(tmp_path / "p.jpg")
    pages = pdfium.PdfDocument(run.as_pdf(tmp_path / "p.jpg", tmp_path))
    assert len(pages) == 1 and 800 < pages[0].get_height() < 880
