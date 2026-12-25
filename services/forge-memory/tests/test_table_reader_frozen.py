"""The rules that read tables are frozen: each change means reading every table again and a new exam.

Exam of this version, 25 December 2026, tables written down by hand from the page pictures by readers who did not know our answer:
- 141 tables it was built with: 104 called good, none with a wrong figure or a lost row
- 100 tables it had never seen: 59 called good, none with a wrong figure (15 "differs", 24 "picture only", 2 no table)

To change the rules: change them, pass the exam again with 100 tables never used before, write the result here, then put the new mark."""

from forge_memory.read.look.store import way

FROZEN = "look-3769af2177ad"


def test_the_table_reader_is_the_one_that_passed_its_exam():
    assert way() == FROZEN, "the rules changed since the exam; see the top of this file"
