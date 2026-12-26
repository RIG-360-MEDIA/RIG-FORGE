"""Two right answers were thrown away: a long sentence that did not fit into the form, and a small sum that the model did itself."""

from test_answer import hit

from forge_memory.answer.check import LONGEST, check

TREES = "A plot having area of 100 square meters or more shall be planted with trees after the completion of construction of building. The number of trees planted shall be one tree for every 100 square meters of individual plot."
YARD = ("(b) in sub-rule (3), for the first proviso the following shall be substituted, namely:- \"Provided that, in case there is deficiency as per provisions of these Rules, in minimum width of mandatory open space/yard "
        "stipulated as per rule 26 of these rules, after completion of the construction, other than the distance stipulated as per rule 23 (section 383A of the Kerala Municipality Act, 1994 (20 of 1994)) and subrule (6) of rule 81 "
        "of these rules, the Secretary may allow a tolerance up to 5% of the minimum mandatory open space/yard or twenty five centimetres, whichever is less, for the building constructed:\"\n(c) after sub-rule (5), 10% shall be read.")


def test_an_own_sum_is_dropped_and_the_rule_stays():
    raw = [{"source": 1, "words": TREES, "text": "100 square meter ya usse bade plot par har 100 square meter ke liye 1 ped lagana hoga. Isliye 300 square meter ke plot par 3 ped lagane padenge."}]
    good, wrong = check(raw, [hit(1, TREES)], "300 sqm ka plot hai, kitne ped?")
    assert not wrong and good[0].text == "100 square meter ya usse bade plot par har 100 square meter ke liye 1 ped lagana hoga."


def test_another_sentence_without_proof_is_asked_for_first_and_dropped_only_then():
    raw = [{"source": 1, "words": TREES, "text": "One tree for every 100 square meters. Hedges must be 7 m long."}]
    assert check(raw, [hit(1, TREES)], "how many trees?")[1]
    good, wrong = check(raw, [hit(1, TREES)], "how many trees?", last=True)
    assert not wrong and good[0].text == "One tree for every 100 square meters."


def test_a_point_with_nothing_but_unproven_figures_is_never_kept():
    raw = [{"source": 1, "words": TREES, "text": "So you need 7 trees."}, {"source": 1, "words": TREES, "text": "You need 7 trees for every 100 square meters."}]
    good, wrong = check(raw, [hit(1, TREES)], "how many trees?", last=True)
    assert not good and len(wrong) == 2


def test_a_sentence_cut_by_the_form_is_read_to_its_end_on_the_page():
    start = YARD.index("Provided that")
    raw = [{"source": 1, "words": YARD[start:start + LONGEST], "text": "The Secretary may allow up to 5% or 25 cm, whichever is less."}]
    good, wrong = check(raw, [hit(1, YARD)], "how much may the Secretary condone?")
    assert not wrong and "5% of the minimum" in good[0].words and "10%" not in good[0].words


def test_a_short_quote_is_not_made_longer():
    raw = [{"source": 1, "words": "Provided that, in case there is deficiency as per provisions of these Rules", "text": "The Secretary may allow up to 5%."}]
    assert check(raw, [hit(1, YARD)], "how much?", last=True)[1]


def test_two_cases_with_the_same_figure_need_no_question_back():
    from forge_memory.answer.cases import really_differ
    from forge_memory.answer.check import Part

    def points(*texts):
        return [Part(text, f"row {n}", hit(n + 1, text)) for n, text in enumerate(texts)]

    assert not really_differ(points("Up to 300 sq m the cover is 70 %.", "Above 300 sq m the cover is 70 %."))
    assert really_differ(points("Up to 300 sq m the cover is 70 %.", "Above 300 sq m the cover is 65 %."))
    assert really_differ(points("Up to 300 sq m: front 3 m, rear 2 m.", "Above 300 sq m: front 2 m, rear 3 m."))
    assert really_differ(points("Allowed in a village.", "Not allowed in a town."))
