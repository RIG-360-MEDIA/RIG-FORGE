"""A model's answer is believed only where the file shows the words. All names are made up."""

from __future__ import annotations

import json

from forge_memory.office.card_rules import Field, FileFacts, card_of
from forge_memory.office.cards_ai import accept, ask_file, ask_folder, wanted

WORDS = "Proposal for Mr Arun Malik\nGROUND FLOOR PLAN\nScale 1:100\nDated 3rd May 2024\nTender set"
FILE = FileFacts("plan.pdf", ("Jobs", "Malik House", "docs"), "pdf", ((1, WORDS),))


def reply(**fields) -> str:
    return json.dumps({k: {"value": v, "quote": q, "certainty": 0.9} for k, (v, q) in fields.items()})


def take(**fields) -> dict:
    data = json.loads(reply(**fields))
    return {f.field: f for f in accept(data, list(fields), f"Jobs / Malik House / docs / plan.pdf\n{WORDS}")}


def test_a_value_needs_a_quote_that_stands_in_the_file():
    got = take(client=("Arun Malik", "Proposal for Mr Arun Malik"), town=("Shimla", "site at Shimla"), made_by=("Arun", "Scale 1:100"),
               scale=("1:100", "Scale 1:100"), date_on_paper=("2024-05-03", "Dated 3rd May 2024"), use=("residential", "Malik House"),
               stage=("tender", "Tender set"), floor=("ground floor", "GROUND FLOOR PLAN"), subject=("electrical", "GROUND FLOOR PLAN"),
               doc_type=("drawing", "GROUND FLOOR PLAN"))
    assert set(got) == {"client", "scale", "date_on_paper", "use", "stage", "floor", "doc_type"}
    assert all(f.source == "ai guess" and f.sure < 0.8 for f in got.values())


def test_a_wrong_day_or_a_caption_is_dropped():
    assert take(date_on_paper=("2024-06-03", "Dated 3rd May 2024")) == {}
    assert accept(json.loads(reply(client=("SIGNATURE OF OWNER", "SIGNATURE OF OWNER"))), ["client"], "SIGNATURE OF OWNER") == []
    assert accept({"client": {"value": "x"}}, ["client"], "x") == []


def test_only_what_is_missing_is_asked_and_the_folder_answers_for_its_files():
    seen = []

    def model(messages):
        seen.append(messages[1]["content"])
        return reply(client=("Malik", "Malik House"))

    folder = ask_folder(model, ("Jobs", "Malik House"), [FILE]).fields
    assert [f.field for f in folder] == ["client"] and folder[0].value == "Malik"
    card = [*card_of(FILE), Field("client", "Mr Arun Malik", "words inside", 0.6)]
    ask_file(model, FILE, card, folder)
    assert "- scale" not in seen[-1] and "- town" in seen[-1] and "- client:" in seen[-1]  # the file names another form of the client
    ask_file(model, FILE, [], folder)
    assert "- client:" not in seen[-1]
    assert "sheet_title" not in wanted(FileFacts("note.docx", ("x",), "word"), [])


def test_files_of_other_kinds_are_told_in_one_entry_of_their_folder():
    from forge_memory.office.listing import Entry
    from forge_memory.office.names import lines, places_of_folders
    from forge_memory.office.rules import Rules

    rules = Rules(("group:staff",), {("one", ("work", "closed")): ()})
    files = [Entry("one", path, 10, 1_700_000_000) for path in
             ("/work/a/door family.rfa", "/work/a/plan.bak", "/work/a/aadhaar.json", "/work/closed/x.rfa", "/work/a/node_modules/y.json")]
    ready, _ = lines(files, rules, 1_800_000_000)
    told = [words for line, words in ready if line.entry.name == "Other files in this folder"]
    assert len(told) == 1 and "door family.rfa" in told[0] and "plan.bak" in told[0] and "aadhaar" not in told[0] and "y.json" not in told[0]
    assert "one/work/a/Other files in this folder" in set(places_of_folders(files))


def test_a_model_that_stops_answering_is_not_asked_again():
    import pytest

    from forge_memory.office.cards_ai_run import ModelGone, model_at

    ask = model_at("http://127.0.0.1:9/v1", "m", wait=1)
    with pytest.raises(ModelGone):
        ask([])
    with pytest.raises(ModelGone):
        ask([])
