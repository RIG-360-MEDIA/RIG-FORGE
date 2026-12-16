from forge_ingest import meaning_chunks as M
from forge_ingest import meaning_dedupe as D
from forge_ingest.layout import TEXT, Block


def _chunks(doc, state, authority, text="9.1 Scope. These regulations apply to all buildings in the state area."):
    meta = M.Meta(doc, doc + ".pdf", state, authority, "SP 73 model regulations")
    r = M.chunk_blocks([Block(TEXT, 3, text)], meta)
    return [(vars(c) | {"clause_path": c.clause_path}, D.Member(c.chunk_id, doc, state, authority, c.page, c.anchors)) for c in r.chunks]


def test_normalisation_ignores_case_space_hyphenation():
    assert D.norm_text("Build-\ning  Height") == D.norm_text("building height")


def test_identical_text_in_one_document_collapses_overlap_once():
    items = _chunks("d1", "Kerala", "BIS") + _chunks("d1", "Kerala", "BIS")
    can, rows = D.dedupe(items)
    assert len(can) == 1 and len(can[0].members) == 2 and len(rows) == 1


def test_bis_state_copies_collapse_but_every_state_still_reaches_it():
    states = ["Kerala", "Ladakh", "Daman and Diu", "Goa"]
    items = [x for i, s in enumerate(states) for x in _chunks(f"bis{i}", s, "BIS")]
    can, rows = D.dedupe(items)
    assert len(can) == 1
    c = can[0]
    assert c.states == sorted(states) and c.label == "model_text"
    assert {a["documentId"] for a in c.also_in} == {f"bis{i}" for i in range(4)}
    assert c.reachable(state="Ladakh") and c.reachable(document_id="bis2") and not c.reachable(state="Assam")


def test_ladakh_only_has_the_bis_copy_and_still_retrieves_it():
    items = _chunks("bisL", "Ladakh", "BIS") + _chunks("mdda", "Uttarakhand", "MDDA")
    can, _ = D.dedupe(items)
    assert len(can) == 1 and can[0].reachable(state="Ladakh") and can[0].reachable(state="Uttarakhand")
    assert can[0].label == ""  # mixed authorities: not labelled model text


def test_same_text_under_a_different_clause_is_not_merged():
    a = _chunks("d1", "X", "A", "1.1 Scope. Plots shall have a front setback of three metres.")
    b = _chunks("d1", "X", "A", "2.1 Scope. Plots shall have a front setback of three metres.")
    can, _ = D.dedupe(a + b)
    assert len(can) == 2


def test_different_numbers_never_merge():
    a = _chunks("d1", "X", "A", "4.3 FAR. The FAR shall be 1.5 for plots up to 500 sqm.")
    b = _chunks("d2", "Y", "B", "4.3 FAR. The FAR shall be 1.75 for plots up to 500 sqm.")
    can, _ = D.dedupe(a + b)
    assert len(can) == 2


def test_near_duplicates_are_reported_not_merged():
    base = "9.1 Scope. " + "These regulations apply to all buildings in the state area and every plot. " * 4
    a = _chunks("d1", "X", "A", base)
    b = _chunks("d2", "Y", "B", base.replace("every plot", "every p1ot"))
    can, _ = D.dedupe(a + b)
    assert len(can) == 2 and D.near_duplicate_candidates(can)
