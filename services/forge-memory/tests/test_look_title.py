"""The title of a table, and tables that are none."""

from test_look_proof import ROWS, page, seen

from forge_memory.read.look.decide import NO_TABLE, PICTURE_ONLY
from forge_memory.read.look.judge import judge
from forge_memory.read.look.running import running
from forge_memory.read.look.seen import Seen
from forge_memory.read.look.title import titled
from forge_memory.read.look.words import Word


def line(text, y, x=0.3):
    out = []
    for word in text.split():
        out.append(Word(word, (x, y, x + 0.01 * len(word), y + 0.012)))
        x += 0.01 * len(word) + 0.005
    return out


def test_the_number_and_the_name_of_a_table_on_two_lines_are_both_its_title():
    words = line("Rule 12 says so.", 0.10) + line("TABLE - 13", 0.15) + line("Least size of plots", 0.17)
    for said in ("TABLE - 13", "Least size of plots"):
        assert titled(seen(title=said), words, top=0.195).title == "TABLE - 13 Least size of plots"


def test_a_sentence_that_leads_to_the_table_is_no_title():
    got = titled(seen(title="(2) The open space shall be as below:"), [], top=0.2)
    assert got.title == "" and got.intro == "(2) The open space shall be as below:"
    assert titled(seen(title="(iii) For shops"), [], top=0.2).title == "(iii) For shops"


def test_a_table_named_far_above_does_not_give_its_name():
    words = line("TABLE - 12", 0.05) + line("Other name", 0.07)
    assert titled(seen(title="Fees"), words, top=0.3).title == "Fees"


def test_a_sentence_that_speaks_of_a_table_is_no_caption():
    words = line("Table 5 below shows what shall be left open", 0.17)
    assert titled(seen(title="Open space"), words, top=0.19).title == "Open space"


def test_a_heading_the_reader_left_out_is_filled_from_the_page():
    rows = (("", *ROWS[0][1:]), *ROWS[1:])
    got = judge(seen(rows), [page(*ROWS)])
    assert got.table.rows[0] == tuple(ROWS[0]) and got.proved


def test_definitions_and_contents_are_running_text_and_a_table_of_figures_is_not():
    text = "means the space above ground that is kept open and is not built on by the owner"
    assert running(Seen("a", 1, (("(i)", '"yard" ' + text), ("(ii)", '"court" ' + text), ("(iii)", '"plinth" ' + text)), 0))
    assert running(Seen("a", 1, (("1", "Title", "3"), ("2", "Plinth", "3"), ("3", "Rooms", "5"), ("4", "Stairs", "9")), 0))
    assert not running(seen())
    assert not running(Seen("a", 1, (("1", "Up to 100", "1.5"), ("2", "100 to 200", "2"), ("3", "200 to 300", "3"), ("4", "Above", "4")), 0))


def test_a_table_that_is_none_has_a_state_of_its_own():
    from forge_memory.read.look.decide import decide

    text = "means the space above ground that is kept open and is not built on by the owner"
    stored = judge(Seen("first reader", 1, (("(i)", text), ("(ii)", text + " or their heirs"), ("(iii)", text + " again")), 0), [[]])
    assert decide(None, stored, none=True).state == NO_TABLE
    assert decide(None, stored).state == PICTURE_ONLY
    assert decide(None, judge(seen(), [page(*ROWS)]), none=True).state != NO_TABLE
