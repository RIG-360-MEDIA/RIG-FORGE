"""The reader of cut-out tables: what is asked, what is written down, and what is made of it."""

import json

import pytest

from forge_memory.read.look.cut import part_of
from forge_memory.read.look.eyes import CUT_OFF, frames, kept, read, seen_in, share

A, B = (50.0, 400.0, 550.0, 700.0), (50.0, 100.0, 550.0, 300.0)
JOBS = [{"file": "a.pdf", "spots": [[1, list(A)], [2, list(B)]]}, {"file": "a.pdf", "spots": [[1, list(A)]]}, {"file": "b.pdf", "spots": [[7, list(B)]]}]


def test_each_frame_is_asked_once_and_answered_ones_are_left_out():
    assert frames(JOBS, []) == [("a.pdf", 1, A), ("a.pdf", 2, B), ("b.pdf", 7, B)]
    said = [{"file": "a.pdf", "page": 1, "box": list(A), "said": "<fcel>1<nl>"}, {"file": "a.pdf", "page": 2, "box": list(B), "err": "OutOfMemoryError"},
            {"file": "b.pdf", "page": 7, "box": list(B), "err": CUT_OFF}]
    assert frames(JOBS, said) == [("a.pdf", 2, B)]


def test_tables_with_as_much_text_are_asked_together_when_several_are_asked_at_once():
    jobs = [{"file": name, "body": "x" * long, "spots": [[1, list(A)]]} for name, long in (("a", 900), ("b", 10), ("c", 800), ("d", 20))]
    assert [one[0] for one in frames(jobs, [], 2)] == ["b", "d", "c", "a"] and [one[0] for one in frames(jobs, [])] == ["a", "b", "c", "d"]


def test_a_stored_frame_is_measured_from_below_and_a_picture_from_above():
    assert share((60, 80, 300, 600), 600, 800) == pytest.approx((0.1, 0.25, 0.5, 0.9))


def test_the_cut_out_part_has_a_little_around_it_and_stays_on_the_page():
    from PIL import Image

    whole = Image.new("RGB", (1000, 1000))
    assert part_of(whole, (0.1, 0.2, 0.5, 0.6)).size == (424, 424)
    assert part_of(whole, (0.0, 0.0, 1.0, 1.0)).size == (1000, 1000)


class Eyes:
    def said(self, pictures):
        if "full" in pictures:
            raise RuntimeError("the card is full")
        return ["" if picture == "endless" else f"<fcel>{picture}<nl>" for picture in pictures]


def test_every_table_gets_one_line_and_a_failure_is_written_down():
    shown = [({"page": n}, picture) for n, picture in enumerate(("one", "endless", "full", "four", "five"))]
    got = list(read(Eyes(), iter(shown), at_once=2))
    assert [one["page"] for one in got] == [0, 1, 2, 3, 4]
    assert got[0]["said"] == "<fcel>one<nl>" and got[1]["err"] == CUT_OFF and "full" in got[2]["err"] and "full" in got[3]["err"] and got[4]["said"]


def test_only_the_answer_for_this_very_frame_is_used(tmp_path):
    path = tmp_path / "answers.jsonl"
    path.write_text("\n".join(json.dumps(one) for one in (
        {"file": "a.pdf", "page": 1, "box": list(A), "said": "<fcel>Plot<fcel>1.5<nl></s>"}, {"file": "a.pdf", "page": 1, "box": list(B), "said": "no table"},
        {"file": "a.pdf", "page": 1, "box": [1, 2, 3, 4], "err": CUT_OFF})) + '\n{"file": "a.p', "utf-8")
    said = kept(path)["a.pdf", 1]
    assert len(said) == 2
    assert seen_in(said, A, 1)[0].rows == (("Plot", "1.5"),)
    assert seen_in(said, B, 1) == [] and seen_in(said, (1, 2, 3, 4), 1) == []
