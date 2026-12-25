"""Which rule counts on which day: changes of changes, withdrawn rules, court stops, later starts. Forty cases, every place and rule made up."""

from __future__ import annotations

import itertools

import pytest

from forge_memory.db import admin
from forge_memory.read.events import checked, load
from forge_memory.read.links import write
from test_links import Linked
from test_paper_cards import part

COUNT = itertools.count(1)
EVENT = {"kind": "withdrawn", "words": "withdrawn by a made up order", "source": "made up paper, page 1"}

# papers: name -> (role, family, day, more). events: (paper, kind, day, clauses). asked: (day, paper, code)
OLD, NEW = ("main", "Old Rules", "2018-01-01", {}), ("main", "Old Rules", "2025-01-01", {})
UNIFIED = ("main", "Unified Rules", "2025-01-01", {"replaces": [{"family": "Old Rules", "page": 1, "words": "in supersession"}]})
CHANGE = ("change", "Old Rules", "2020-01-01", {})
CASES = [
    # a newer rule replaces, from its own day on
    ("newer edition counts", {"a": OLD, "b": NEW}, [], [("2026-01-01", "a", "replaced"), ("2026-01-01", "b", "latest")]),
    ("before the newer edition the old one counts", {"a": OLD, "b": NEW}, [], [("2024-01-01", "a", "latest"), ("2024-01-01", "b", "not_started")]),
    ("a rule with another name replaces it", {"a": OLD, "b": UNIFIED}, [], [("2026-01-01", "a", "replaced"), ("2026-01-01", "b", "latest")]),
    # withdrawn: the older one counts again
    ("withdrawn edition", {"a": OLD, "b": NEW}, [("b", "withdrawn", "2026-04-27", None)], [("2026-05-01", "b", "withdrawn"), ("2026-05-01", "a", "latest")]),
    ("before the withdrawal nothing changes", {"a": OLD, "b": NEW}, [("b", "withdrawn", "2026-04-27", None)], [("2026-04-26", "b", "latest"), ("2026-04-26", "a", "replaced")]),
    ("on the day of the withdrawal it is gone", {"a": OLD, "b": NEW}, [("b", "withdrawn", "2026-04-27", None)], [("2026-04-27", "b", "withdrawn"), ("2026-04-27", "a", "latest")]),
    ("withdrawn rule with another name", {"a": OLD, "b": UNIFIED}, [("b", "withdrawn", "2026-04-27", None)], [("2026-05-01", "b", "withdrawn"), ("2026-05-01", "a", "latest")]),
    ("two older rules count again", {"a": OLD, "c": ("main", "Village Rules", "2019-01-01", {}),
                                     "b": ("main", "Unified Rules", "2025-01-01", {"replaces": [{"family": f, "page": 1, "words": "repeal"} for f in ("Old Rules", "Village Rules")]})},
     [("b", "withdrawn", "2026-04-27", None)], [("2026-05-01", "a", "latest"), ("2026-05-01", "c", "latest")]),
    ("changes of the older rule count again too", {"a": OLD, "c": CHANGE, "b": NEW}, [("b", "withdrawn", "2026-04-27", None)], [("2026-01-01", "c", "replaced"), ("2026-05-01", "c", "change")]),
    ("a change of the withdrawn rule goes with it", {"a": OLD, "b": NEW, "c": ("change", "Old Rules", "2025-06-01", {})}, [("b", "withdrawn", "2026-04-27", None)],
     [("2026-01-01", "c", "change"), ("2026-05-01", "c", "withdrawn")]),
    ("a change made after the withdrawal belongs to the older rule", {"a": OLD, "b": NEW, "c": ("change", "Old Rules", "2026-06-01", {})},
     [("b", "withdrawn", "2026-04-27", None)], [("2026-07-01", "a", "latest"), ("2026-07-01", "c", "change")]),
    ("a withdrawn change", {"a": OLD, "c": CHANGE}, [("c", "withdrawn", "2021-01-01", None)], [("2020-06-01", "c", "change"), ("2021-06-01", "c", "withdrawn"), ("2021-06-01", "a", "latest")]),
    ("a withdrawn full text brings back the text before it", {"a": OLD, "f": ("consolidated", "Old Rules", "2022-01-01", {"text_date": "2022-01-01"})}, [("f", "withdrawn", "2023-01-01", None)],
     [("2022-06-01", "a", "older_text"), ("2023-06-01", "a", "latest"), ("2023-06-01", "f", "withdrawn")]),
    ("a change worked into a withdrawn full text counts by itself again", {"a": OLD, "c": CHANGE, "f": ("consolidated", "Old Rules", "2022-01-01", {"text_date": "2022-01-01"})},
     [("f", "withdrawn", "2023-01-01", None)], [("2022-06-01", "c", "worked_in"), ("2023-06-01", "c", "change")]),
    ("three editions, the newest withdrawn: the middle one counts", {"z": ("main", "Old Rules", "2010-01-01", {}), "a": OLD, "b": NEW}, [("b", "withdrawn", "2026-04-27", None)],
     [("2026-05-01", "a", "latest"), ("2026-05-01", "z", "replaced")]),
    ("both newer ones withdrawn", {"z": ("main", "Old Rules", "2010-01-01", {}), "a": OLD, "b": NEW}, [("b", "withdrawn", "2026-04-27", None), ("a", "withdrawn", "2026-04-27", None)],
     [("2026-05-01", "z", "latest")]),
    ("withdrawn before it ever started", {"a": OLD, "b": ("main", "Old Rules", "2025-01-01", {"starts": "2025-06-01"})}, [("b", "withdrawn", "2025-03-01", None)],
     [("2025-04-01", "a", "latest"), ("2025-07-01", "a", "latest"), ("2025-07-01", "b", "withdrawn")]),
    ("a draft stays a draft after a withdrawal", {"a": OLD, "b": ("main", "Old Rules", "2025-01-01", {"stage": "draft"})}, [("b", "withdrawn", "2025-03-01", None)],
     [("2025-04-01", "b", "draft"), ("2025-04-01", "a", "latest")]),
    # a note of the collectors names the withdrawn rule
    ("a note about a withdrawn rule is over", {"a": ("main", "Old Rules", "2018-01-01", {"notes": [{"kind": "replaced", "words": "Unified Rules, 2025"}]}), "b": ("main", "Unified Rules", "2025-01-01", {})},
     [("b", "withdrawn", "2026-04-27", None)], [("2026-01-01", "a", "replaced"), ("2026-05-01", "a", "latest")]),
    ("a note about another year stays", {"a": ("main", "Old Rules", "2018-01-01", {"notes": [{"kind": "replaced", "words": "Unified Rules, 2027"}]}), "b": ("main", "Unified Rules", "2025-01-01", {})},
     [("b", "withdrawn", "2026-04-27", None)], [("2026-05-01", "a", "replaced")]),
    ("a doubt about a withdrawn rule is over", {"a": ("main", "Old Rules", "2018-01-01", {"notes": [{"kind": "maybe_replaced", "words": "Unified Rules, 2025"}]}), "b": ("main", "Unified Rules", "2025-01-01", {})},
     [("b", "withdrawn", "2026-04-27", None)], [("2026-01-01", "a", "not_sure"), ("2026-05-01", "a", "latest")]),
    # a court stops the whole paper: what counts then is open
    ("a stopped rule is not used", {"b": NEW}, [("b", "stopped", "2026-02-01", None)], [("2026-01-01", "b", "latest"), ("2026-03-01", "b", "stopped")]),
    ("the rule before a stopped one is open, not current", {"a": OLD, "b": NEW}, [("b", "stopped", "2026-02-01", None)], [("2026-03-01", "a", "not_sure"), ("2026-03-01", "b", "stopped")]),
    ("the same when it has another name", {"a": OLD, "b": UNIFIED}, [("b", "stopped", "2026-02-01", None)], [("2026-03-01", "a", "not_sure")]),
    ("the stop is lifted", {"a": OLD, "b": NEW}, [("b", "stopped", "2026-02-01", None), ("b", "stop_over", "2026-05-01", None)], [("2026-03-01", "b", "stopped"), ("2026-06-01", "b", "latest"), ("2026-06-01", "a", "replaced")]),
    ("stopped a second time", {"b": NEW}, [("b", "stopped", "2026-02-01", None), ("b", "stop_over", "2026-05-01", None), ("b", "stopped", "2026-07-01", None)], [("2026-06-01", "b", "latest"), ("2026-08-01", "b", "stopped")]),
    ("stopped, then withdrawn: now the older rule counts", {"a": OLD, "b": NEW}, [("b", "stopped", "2026-02-01", None), ("b", "withdrawn", "2026-05-01", None)], [("2026-03-01", "a", "not_sure"), ("2026-06-01", "a", "latest")]),
    ("a stopped change leaves the rule in use", {"a": OLD, "c": CHANGE}, [("c", "stopped", "2021-01-01", None)], [("2021-06-01", "a", "latest"), ("2021-06-01", "c", "stopped")]),
    ("one stopped clause leaves the paper in use", {"b": NEW}, [("b", "stopped", "2026-02-01", ["12"])], [("2026-03-01", "b", "latest")]),
    # starts
    ("a start on a later day", {"a": OLD, "b": NEW}, [("b", "starts", "2025-09-01", None)], [("2025-06-01", "a", "latest"), ("2025-06-01", "b", "not_started"), ("2025-10-01", "a", "replaced"), ("2025-10-01", "b", "latest")]),
    ("a change that starts later", {"a": OLD, "c": CHANGE}, [("c", "starts", "2020-07-01", None)], [("2020-03-01", "c", "not_started"), ("2020-08-01", "c", "change")]),
    ("a start before the printed day", {"b": NEW}, [("b", "starts", "2024-06-01", None)], [("2024-07-01", "b", "latest")]),
    ("a later start and then a withdrawal", {"a": OLD, "b": NEW}, [("b", "starts", "2025-09-01", None), ("b", "withdrawn", "2026-04-27", None)],
     [("2025-06-01", "a", "latest"), ("2026-01-01", "a", "replaced"), ("2026-05-01", "a", "latest")]),
    ("a rule with another name that starts later", {"a": OLD, "b": UNIFIED}, [("b", "starts", "2025-09-01", None)], [("2025-06-01", "a", "latest"), ("2025-10-01", "a", "replaced")]),
]


@pytest.fixture(scope="module")
def lib(settings, library) -> Linked:
    return Linked(settings, library)


@pytest.mark.parametrize(("papers", "events", "asked"), [case[1:] for case in CASES], ids=[case[0] for case in CASES])
def test_which_paper_counts(lib, papers, events, asked):
    place = lib.place(f"Event city {next(COUNT)}")
    made = {name: lib.add(place, family, role, day, **more) for name, (role, family, day, more) in papers.items()}
    load(lib.settings, lib.database, [{**EVENT, "id": made[name], "kind": kind, "on_day": day, "clauses": clauses or []} for name, kind, day, clauses in events], "test")
    assert [(day, name, lib.standing(made[name], day=day)[0]) for day, name, _ in asked] == asked


@pytest.fixture(scope="module")
def chain(lib, settings):
    """Rule 12 was changed in 2020, that change was changed in 2023, and a court stopped the last one for rule 13."""
    place, family = lib.place("Chain city"), "Chain Rules"
    main, m = lib.written(("clause", "12", "", "12. Setback 3 m."), ("clause", "13", "", "13. Height 15 m."), ("table", None, "", "Table 4: Parking\n| a | 1 |"))
    one, a = lib.written(("clause", None, "", "In rule 12, \"4 m\" shall be substituted."), ("clause", None, "", "Rule 13 shall be omitted."), ("clause", None, "", "Table 4 shall be omitted."))
    two, b = lib.written(("clause", None, "", "In rule 12, \"5 m\" shall be substituted."), ("clause", None, "", "In rule 13, \"18 m\" shall be substituted."))
    for paper, role, day, pages in ((main, "main", "2017-01-01", 3), (one, "change", "2020-01-01", 3), (two, "change", "2023-01-01", 2)):
        lib.sort(paper, part(place, family, role, day, pages))
    write(settings, lib.database, [main, one, two])
    load(settings, lib.database, [{**EVENT, "id": two, "kind": "stopped", "on_day": "2024-01-01", "clauses": ["13"]}], "test")
    return {"m": m, "a": a, "b": b, "papers": (main, one, two), "place": place}


def code(lib, place, piece, day):
    with lib.login("chat") as con:
        row = con.execute("SELECT code, words FROM open_rules(%s, %s, %s, %s)", (lib.seal(), [piece], place, day)).fetchone()
    return row


def test_a_rule_brings_both_changes_and_the_first_change_brings_the_second(lib, chain):
    assert lib.changes(chain["m"][0]) == {(chain["m"][0], chain["a"][0]), (chain["m"][0], chain["b"][0])}
    assert lib.changes(chain["a"][0]) == {(chain["a"][0], chain["b"][0])}


def test_before_the_second_change_only_the_first(lib, chain):
    assert lib.changes(chain["m"][0], day="2022-01-01") == {(chain["m"][0], chain["a"][0])}


def test_a_table_brings_its_own_change(lib, chain):
    got = {change for _, change in lib.changes(chain["m"][2])}
    assert chain["a"][2] in got and chain["a"][0] not in got, "it stands under rule 13, so the change of rule 13 may come too, that of rule 12 never"


def test_a_clause_that_a_court_stopped_is_marked_and_the_rest_counts(lib, chain):
    assert code(lib, chain["place"], chain["b"][1], "2024-06-01")[0] == "stopped" and "stopped by a court" in code(lib, chain["place"], chain["b"][1], "2024-06-01")[1]
    assert code(lib, chain["place"], chain["b"][0], "2024-06-01")[0] == "change"
    assert "a court stopped 13" in code(lib, chain["place"], chain["b"][0], "2024-06-01")[1], "the reader of the rest is told"
    assert code(lib, chain["place"], chain["b"][1], "2023-06-01")[0] == "change", "before the stop it counted"


def test_the_stop_of_one_clause_ends(lib, chain, settings):
    two = chain["papers"][2]
    stop = {**EVENT, "id": two, "kind": "stopped", "on_day": "2024-01-01", "clauses": ["13"]}
    load(settings, lib.database, [stop, {**stop, "kind": "stop_over", "on_day": "2025-01-01"}], "test")
    try:
        assert code(lib, chain["place"], chain["b"][1], "2025-06-01")[0] == "change"
    finally:
        load(settings, lib.database, [stop], "test")


def test_when_the_changed_rule_is_withdrawn_its_changes_bring_nothing(lib, chain, settings):
    load(settings, lib.database, [{**EVENT, "id": chain["papers"][0], "on_day": "2025-03-01"}], "test")
    try:
        assert lib.changes(chain["a"][0], day="2025-06-01") == set() and lib.standing(chain["papers"][1], day="2025-06-01")[0] == "withdrawn"
    finally:
        load(settings, lib.database, [{**EVENT, "id": chain["papers"][0], "kind": "starts", "on_day": "2017-01-01"}], "test")


@pytest.mark.parametrize("wrong", [{"kind": "gone"}, {"on_day": "27.4.2026"}, {"words": ""}, {"source": ""}, {"clauses": ["12"]}, {"id": "ab"}])
def test_a_list_with_a_mistake_is_refused(wrong):
    with pytest.raises(ValueError):
        checked({**EVENT, "id": "ab12cd34ef", "on_day": "2026-04-27", **wrong})


def test_events_are_kept_when_dropped(lib, chain):
    with admin(lib.settings, lib.database) as con:
        assert con.execute("SELECT count(*) FILTER (WHERE dropped), count(*) FILTER (WHERE NOT dropped) FROM paper_event WHERE hash = %s", (chain["papers"][2],)).fetchone()[0] >= 1
