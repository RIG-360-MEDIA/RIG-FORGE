"""LLM proposals for fields the rules leave empty (plan P2 ST2.03.02): a
proposal is stored only with a verbatim span found in the text and a value
from the closed list; confidence is kept between 0.5 and 0.9."""
from forge_ingest import metadata as M

PAGES = ["Building Bye-laws\nIssued by the Housing Department, Government of Uttarakhand\nIn force from the date of publication."]


def model(replies):
    calls = []

    def call(doc_id, pages, fields):
        calls.append((doc_id, tuple(fields)))
        return replies
    return call, calls


def test_proposal_without_matching_span_is_dropped():
    call, _ = model([
        {"field": "jurisdictionState", "value": "Uttarakhand", "quote": "Government of Uttarakhand", "page": 1, "confidence": 0.95},
        {"field": "authority", "value": "Housing Department", "quote": "Issued by the Housing Dept.", "page": 1},   # not verbatim
        {"field": "instrumentKind", "value": "statute", "quote": "Building Bye-laws", "page": 1},                  # not in the closed list
        {"field": "jurisdictionCity", "value": "Dehradun", "quote": "", "page": 1},                               # no quote
        {"field": "status", "value": "notified", "quote": "In force from the date of publication.", "page": 3},   # no such page
    ])
    out = M.propose_llm("doc-1", PAGES, ["jurisdictionState", "authority", "instrumentKind", "jurisdictionCity", "status"], call)
    assert [(p["field"], p["value"]) for p in out] == [("jurisdictionState", "Uttarakhand")]
    p = out[0]
    assert p["source"] == "llm" and p["confidence"] == 0.9 and p["reviewStatus"] == "proposed"
    s = p["sourceSpan"]
    assert PAGES[0][s["start"]:s["end"]] == "Government of Uttarakhand"


def test_whitespace_differences_in_the_quote_still_match_the_page():
    call, _ = model([{"field": "authority", "value": "Housing Department", "quote": "Issued by  the Housing\nDepartment", "page": 1, "confidence": 0.2}])
    out = M.propose_llm("doc-1", PAGES, ["authority"], call)
    assert len(out) == 1 and out[0]["confidence"] == 0.5
    s = out[0]["sourceSpan"]
    assert PAGES[0][s["start"]:s["end"]] == "Issued by the Housing Department"


def test_only_missing_fields_are_asked_and_rule_fields_never_overwritten():
    call, calls = model([{"field": "jurisdictionState", "value": "Uttar Pradesh", "quote": "Building Bye-laws", "page": 1}])
    out = M.propose_llm("doc-1", PAGES, ["authority"], call)
    assert calls == [("doc-1", ("authority",))]
    assert out == []  # the model answered a field it was not asked: dropped


def test_model_failure_yields_nothing_not_an_exception():
    def boom(*a):
        raise TimeoutError("host down")
    assert M.propose_llm("doc-1", PAGES, ["authority"], boom) == []
