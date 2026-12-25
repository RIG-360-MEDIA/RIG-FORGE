"""Hindi words stay whole in every step that compares words: before, a Hindi sentence did not even look like itself."""

from dataclasses import replace

import pytest

pytest.importorskip("rapidfuzz")
pytest.importorskip("psycopg")

from forge_memory.answer.careful import likeness
from forge_memory.answer.check import _figures, check
from forge_memory.answer.fits import ranges_in
from forge_memory.read.letters import whole_words
from test_answer import hit

LINE = "भवन मानचित्र की अनुज्ञा अवधि, स्वीकृति जारी किये जाने की दिनांक से सात वर्ष देय होगी।"


def test_a_hindi_word_is_not_broken_at_its_vowel_signs():
    assert whole_words("सात वर्ष तक") == ["सात", "वर्ष", "तक"]
    assert "मानचित्र" in whole_words(LINE, 4) and "की" not in whole_words(LINE, 4)
    assert whole_words("The front Setback", 4) == ["front", "setback"]


def test_a_hindi_rule_looks_like_itself():
    assert likeness(LINE, LINE) == 1.0 and likeness(LINE, "सड़क की चौड़ाई न्यूनतम बारह मीटर") < 0.3


@pytest.mark.parametrize(("words", "figure"), [("सात वर्ष", "7"), ("दो मंजिल", "2"), ("एक वर्ष", "1"), ("पाँच मीटर", "5"), ("seven years", "7")])
def test_a_figure_in_words_counts_in_both_languages(words, figure):
    assert figure in _figures(words)


def test_an_answer_with_a_hindi_number_word_is_not_thrown_out():
    good, wrong = check([{"source": 1, "words": LINE, "text": "The plan stays valid for 7 years."}], [hit(1, LINE)], "How long is the plan valid?")
    assert len(good) == 1 and not wrong


@pytest.mark.parametrize("unit", ["Hect.", "Hectare", "hectares", "ha"])
def test_a_plot_in_hectares_finds_its_row(unit):
    table = ("| Sl. | Plot size | Front | FAR |\n|---|---|---|---|\n"
             f"| 3 | More than 0.10 {unit} and upto 0.20 {unit} | 6.00 | 1.50 |\n| 4 | More than 0.20 {unit} and upto 0.50 {unit} | 9.00 | 1.25 |")
    row = f"| 4 | More than 0.20 {unit} and upto 0.50 {unit} | 9.00 | 1.25 |"
    good, wrong = check([{"source": 1, "words": row, "text": "The FAR is 1.25."}], [hit(1, table, kind="table")], "FAR for an industrial plot of 0.3 hectare?")
    assert len(good) == 1, wrong
    good, wrong = check([{"source": 1, "words": row, "text": "The FAR is 1.25."}], [hit(1, table, kind="table")], "FAR for an industrial plot of 1500 sq m?")
    assert not good
    assert ranges_in("More than 0.20 hectare and upto 0.50 hectare") == ranges_in("More than 0.20 Hect. and upto 0.50 Hect.")


def test_a_hindi_number_word_without_a_unit_asks_for_no_proof():
    assert _figures("एक भवन के दो तरफ सड़क") == set()
    good, wrong = check([{"source": 1, "words": "The road stands on both sides, front gap 3 m.", "text": "दो तरफ सड़क होने पर आगे 3 मीटर।"}], [hit(1, "The road stands on both sides, front gap 3 m.")], "?")
    assert len(good) == 1, wrong


def test_a_number_of_the_table_in_its_heading_proves_nothing_but_a_measure_does():
    table = replace(hit(1, "| Rear | Side |\n|---|---|\n| 2.0 | 1.5 |", kind="table"), heading="Table-13 Setbacks for buildings up to 12 m high")
    for text, holds in (("Leave 13 m at the rear.", 0), ("Leave 2.0 m at the rear, up to a height of 12 m.", 1)):
        assert len(check([{"source": 1, "words": "| 2.0 | 1.5 |", "text": text}], [table], "Rear gap?")[0]) == holds, text
