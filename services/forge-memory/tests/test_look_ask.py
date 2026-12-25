"""Which pages are asked, how large they are drawn, and what is written down."""

import io
import json

from forge_memory.read.look.ask import AGAIN, DPI, LAST, ask, to_ask

JOBS = [{"file": "a.pdf", "a": 1}, {"file": "a.pdf", "a": 2}, {"file": "a.pdf", "a": 2}, {"file": "b.pdf", "a": 1}, {"file": "b.pdf", "a": 3}]
CUT = "ValueError the answer was cut off (length)"


def test_answered_pages_are_left_out_and_cut_off_ones_are_asked_once_more_at_another_size():
    said = [{"file": "a.pdf", "page": 1, "said": "NO TABLE"}, {"file": "a.pdf", "page": 2, "err": CUT, "dpi": DPI},
            {"file": "b.pdf", "page": 1, "err": CUT, "dpi": DPI}, {"file": "b.pdf", "page": 1, "err": CUT, "dpi": AGAIN}]
    assert list(to_ask(JOBS, said)) == [("a.pdf", 2, AGAIN), ("b.pdf", 1, LAST), ("b.pdf", 3, DPI)]


def test_a_page_the_server_did_not_answer_is_asked_again_at_the_same_size():
    assert ("a.pdf", 1, DPI) in to_ask(JOBS, [{"file": "a.pdf", "page": 1, "err": "TimeoutError", "dpi": DPI}])


class Reader:
    name, model, effort = "eyes", "m", "low"

    def said(self, sheet):
        if sheet.page == 2:
            raise ValueError("the answer was cut off (length)")
        return f"page {sheet.page}", {"completion_tokens": 3}


def test_every_page_gets_one_line_and_a_failure_is_written_down():
    out = io.StringIO()
    count = ask(Reader(), [json.dumps({"file": "a.pdf", "page": n, "dpi": DPI, "pic": "eA=="}) for n in (1, 2, 3)], out, at_once=2)
    lines = {d["page"]: d for d in map(json.loads, out.getvalue().splitlines())}
    assert lines[1]["said"] == "page 1" and "cut off" in lines[2]["err"] and "pic" not in lines[3] and lines[3]["prompt"].startswith("ask1-")
    assert count == {"asked": 3, "failed": 1}
