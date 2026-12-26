"""A folder that the app has shut for somebody stays shut in every search, whoever else asks along."""

from __future__ import annotations

import pytest

from forge_memory.search.shut import Shut, is_shut, shut_for_any

HR = Shut("DRIVE1", "/Office/HR")


@pytest.mark.parametrize("place, shut", [
    ("DRIVE1/Office/HR/pay.pdf", True), ("drive1/office/hr/2026/pay.pdf", True), ("DRIVE1//Office//HR/pay.pdf", True), ("DRIVE1/Office/HR", True),
    ("DRIVE1/Office/HRD/plan.pdf", False), ("DRIVE2/Office/HR/pay.pdf", False), ("DRIVE1/Work/HR/pay.pdf", False), ("/srv/papers/HR/a.pdf", False),
    ("", True), (None, True),
])
def test_only_the_folder_itself_and_what_is_in_it(place, shut):
    assert is_shut(place, [HR]) is shut


def test_a_folder_on_every_server_and_a_whole_server():
    assert is_shut("DRIVE2/Office/HR/pay.pdf", [Shut(None, "\\Office\\HR\\")])
    assert is_shut("DRIVE2/a.pdf", [Shut("DRIVE2", "/")]) and not is_shut("DRIVE1/a.pdf", [Shut("DRIVE2", "/")])


def test_nothing_said_opens_nothing_and_an_empty_list_everything():
    assert is_shut("DRIVE1/Work/a.pdf", None) and not is_shut("DRIVE1/Work/a.pdf", []) and not is_shut(None, [])


def test_in_a_group_the_strictest_counts():
    assert shut_for_any([[HR], []]) == (HR,) and shut_for_any([[HR], None]) is None and shut_for_any([[], []]) == ()
