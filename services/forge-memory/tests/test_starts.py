"""Start days inside made-up papers."""

from datetime import date

import pytest

from forge_memory.read.starts import starts_on

ISSUED = date(2012, 5, 20)


@pytest.mark.parametrize(("text", "day"), [
    ("(2) They shall come into force with effect from 1st June, 2012.", date(2012, 6, 1)), ("It shall be deemed to have come into force on the 2 nd day of April, 2012.", date(2012, 4, 2)),
    ("This notification shall come into force on 15.06.2012", date(2012, 6, 15)), ("These rules shall come into force from June 5, 2012.", date(2012, 6, 5)),
    ("It shall come into force at once.", None), ("It shall come into force on such date as the Government may appoint.", None), ("It shall come into force on 20.05.2012.", None),
    ("They shall come into force on 32.06.2012.", None), ("It shall come into force on 1st May 1988.", None), ("The scheme of 2011 shall end on 1st June, 2012.", None),
    ("It shall come into force on 1st June, 2012. It shall come into force on 1st July, 2012.", None)])
def test_starts_on(text, day):
    got = starts_on([text], ISSUED)
    assert (got and got[0]) == day


def test_a_paper_without_a_day_gives_nothing():
    assert starts_on(["They shall come into force on 1st June, 2012."], None) is None
