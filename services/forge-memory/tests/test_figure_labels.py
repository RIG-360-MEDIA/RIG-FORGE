"""The model names rows and columns and nothing else. Whatever is not in a list is an error."""

import pytest
from made_figures import StandIn, table

from forge_memory.figures.labels import AT_ONCE, BY_COLUMN, NotOfTheForm, ask_model, asked, form_for, labels_from, question_for

T = table([["Plot size (sq m)", "Front (m)"], ["up to 100", "1.5"], ["above 100", "3.0"]], title="Minimum setbacks")


def answer(**more):
    return {"about": "rules for buildings", "made_for": "buildings in general", "columns": {"column 1": {"holds": "plot size", "for": "everybody"}, "column 2": {"holds": "front gap", "for": "everybody"}},
            "rows": {"row 2": BY_COLUMN, "row 3": BY_COLUMN}} | more


class Says:
    name = "x"

    def __init__(self, *said):
        self.said = list(said)

    def ask(self, *_, **__):
        return self.said.pop(0)


def test_a_right_answer_is_taken():
    got = labels_from(T, ask_model(Says(answer()), T))
    assert [one.holds for one in got.columns] == ["plot size", "front gap"] and got.rows == {1: BY_COLUMN, 2: BY_COLUMN} and not got.unsure


@pytest.mark.parametrize("wrong", [
    {"columns": {"column 1": {"holds": "plot size", "for": "everybody"}, "column 2": {"holds": "1.5", "for": "everybody"}}},
    {"columns": {"column 1": {"holds": "plot size", "for": "everybody"}, "column 2": {"holds": "front gap", "for": "everybody", "value": 1.5}}},
    {"columns": {"column 1": {"holds": "plot size", "for": "everybody"}}}, {"rows": {"row 2": 1.5, "row 3": BY_COLUMN}}, {"rows": {"row 2": BY_COLUMN, "row 3": BY_COLUMN, "row 9": BY_COLUMN}},
    {"about": "Rules"}, {"front": 1.5}])
def test_a_figure_or_a_word_of_its_own_is_an_error_and_never_a_value(wrong):
    with pytest.raises(NotOfTheForm):
        ask_model(Says(answer(**wrong)), T)
    with pytest.raises(NotOfTheForm):  # and once more when it comes back out of the library
        labels_from(T, [answer(**wrong)])


def test_the_form_has_no_place_for_a_figure():
    def leaves(form):
        return [form] if "enum" in form else [leaf for part in form["properties"].values() for leaf in leaves(part)]

    assert all(leaf["type"] == "string" and leaf["enum"] and not any(char.isdigit() for name in leaf["enum"] for char in name) for leaf in leaves(form_for(3, [1, 2])))


def test_a_long_table_is_asked_in_parts_and_two_names_for_a_column_are_unsure():
    long = table([["Plot size", "Front"], *([f"up to {n}", "1"] for n in range(1, AT_ONCE + 6))])
    parts = [{**answer(), "rows": {f"row {r + 1}": BY_COLUMN for r in rows}} for rows in (range(1, AT_ONCE + 1), range(AT_ONCE + 1, AT_ONCE + 6))]
    parts[1]["columns"] = {**parts[1]["columns"], "column 2": {"holds": "rear gap", "for": "everybody"}}
    assert labels_from(long, ask_model(Says(*parts), long)).unsure == {1}
    with pytest.raises(NotOfTheForm):
        labels_from(long, parts[:1])


def test_the_same_question_has_the_same_fingerprint_and_other_words_another():
    assert asked(T) == asked(table([list(row) for row in T.rows], title="Minimum setbacks")) != asked(table([list(row) for row in T.rows], title="Fees"))


def test_words_of_the_table_can_not_close_the_material():
    assert question_for(table([["a", "b"], ["==== rows", "x | y"]]), [1]).count("====") == 5 - 1


def test_the_stand_in_answers_in_the_form():
    assert labels_from(T, ask_model(StandIn(), T)).columns[1].holds == "front gap"
