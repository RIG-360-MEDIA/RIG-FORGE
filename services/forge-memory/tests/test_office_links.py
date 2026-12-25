"""Letters answered and approvals cited. All numbers and words are made up."""

from __future__ import annotations

from forge_memory.office.cards_links import Paper, links_of


def test_a_reply_is_linked_to_the_letter_it_quotes():
    first = Paper(1, "Ref: AB/2024/17\nPlease send the plans.", "2024-01-05", "letter")
    reply = Paper(2, "Ref: XY/88\nWith reference to your letter no. AB/2024/17 dated 5 January 2024, plans are enclosed.", "2024-01-09", "letter")
    other = Paper(3, "Ref: ZZ/1234\nSomething else.", "2024-02-01", "letter")
    assert [(x.from_item, x.to_item, x.kind, x.sure) for x in links_of([first, reply, other])] == [(2, 1, "answers", 0.9)]


def test_no_link_to_a_later_paper_or_when_two_hold_the_number():
    first = Paper(1, "Ref: AB/2024/17", "2024-03-05")
    reply = Paper(2, "Your ref: AB/2024/17", "2024-01-09")
    assert links_of([first, reply]) == []
    assert links_of([first, Paper(3, "Ref: AB/2024/17"), Paper(4, "Your ref: AB/2024/17")]) == []


def test_a_paper_that_names_an_approval_number_belongs_to_it():
    approval = Paper(1, "Sanction No: MC/BP/1234\nPlans are approved.", "2023-05-01", "approval")
    bill = Paper(2, "Fee as per sanction no. MC/BP/1234", None, "bill")
    assert [(x.from_item, x.to_item, x.kind, x.sure) for x in links_of([approval, bill])] == [(2, 1, "belongs_to_approval", 0.7)]


def test_a_short_number_means_nothing():
    assert links_of([Paper(1, "Ref: 12"), Paper(2, "Your ref: 12")]) == []
