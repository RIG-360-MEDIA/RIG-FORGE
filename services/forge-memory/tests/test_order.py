"""The order of what the searches found: counted together, moved by the second reader, and never lost when that one is away."""

from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from forge_memory.search.order import READ, SecondReader, by_wording, counted, moved_up, window
from test_answer import hit


def test_a_passage_high_in_one_wording_is_not_lost_behind_the_tail_of_another():
    first, english = (list(range(100, 160)), list(range(200, 260))), ([7, 8], [7, 9])
    assert 7 in by_wording([first, english])[:2], "the best of every wording stands at the top"
    assert counted([[1, 2, 3], [3, 1, 2]])[0] == 1 and counted([[5, 5, 6]]) == [5, 6] and counted([]) == []


class Backwards:
    def order(self, question, texts):
        self.seen = question, list(texts)
        return list(reversed(range(len(texts))))


class Away:
    def order(self, question, texts):
        return None


def test_the_second_reader_moves_only_the_first_passages_and_loses_none():
    ids = list(range(1, READ + 11)); known = {n: hit(n, f"rule {n}") for n in ids}
    reader = Backwards()
    got = moved_up(ids, known, "front gap", reader)
    assert sorted(got) == ids and got[READ:] == ids[READ:] and len(reader.seen[1]) == READ
    assert moved_up(ids, known, "front gap", Away()) is None


def test_of_a_long_table_the_part_that_speaks_of_the_question_is_read_with_its_titles():
    rows = "".join(f"| row {n} | {n} m |\n" for n in range(400))
    table = hit(1, f"| Use | Width of the ramp |\n|---|---|\n{rows}| school ramp | 9 m |\n", kind="table", heading="Table 5 Ramps")
    got = window(table, "How wide is a school ramp?")
    assert got.startswith("Table 5 Ramps\n| Use | Width of the ramp |") and "school ramp | 9 m" in got and len(got) < 2000
    assert window(hit(2, "short", heading="H"), "x") == "H\nshort"


@pytest.fixture
def server():
    class Reply(BaseHTTPRequestHandler):
        def do_POST(self):
            asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if asked["query"] == "slow":
                time.sleep(1)
            rows = [{"index": n, "relevance_score": len(text)} for n, text in enumerate(asked["documents"])][: 1 if asked["query"] == "half" else None]
            body = b"no json" if asked["query"] == "broken" else json.dumps({"results": rows}).encode()
            try:
                self.send_response(500 if asked["query"] == "error" else 200); self.end_headers(); self.wfile.write(body)
            except OSError:
                pass  # the asker did not wait

        def log_message(self, *_):
            pass

    one = HTTPServer(("127.0.0.1", 0), Reply)
    threading.Thread(target=one.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{one.server_port}"
    one.shutdown()


def test_the_second_reader_puts_the_best_first(server):
    assert SecondReader(server).order("front gap", ["a", "abc", "ab"]) == [1, 2, 0] and SecondReader(server).order("x", []) == []


@pytest.mark.parametrize("question", ["slow", "half", "broken", "error"])
def test_when_it_does_not_answer_the_search_goes_on(server, question):
    assert SecondReader(server, wait=0.2).order(question, ["a", "b"]) is None


def test_it_is_off_without_its_setting_and_never_on_another_computer(monkeypatch):
    monkeypatch.delenv("FORGE_SECOND_READER_URL", raising=False)
    assert SecondReader.from_env() is None
    monkeypatch.setenv("FORGE_SECOND_READER_URL", "http://127.0.0.1:9")
    assert SecondReader.from_env().order("x", ["a"]) is None, "nobody listens there"
    with pytest.raises(ValueError, match="this computer"):
        SecondReader("http://reader.example.com:80")
