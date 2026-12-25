"""The engine's side of app facts: signed requests, only answers the app signed, and an app question answered without any library."""

from __future__ import annotations

import hashlib
import hmac
import json

import httpx
import pytest

from forge_memory.door.app import Door, Question, Reader
from forge_memory.door.appfacts import PATH, AppFacts, NoFacts
from forge_memory.door.pick_model import pick_with
from forge_memory.door.project_list import for_the_library
from forge_memory.door.rooms import FirmRoom, Plan
from forge_memory.door.sign import AT, ONCE, SIGN, Gate
from forge_memory.read.ask import NoAnswer

KEY = "key-of-firm-one-for-tests"
NOW = 1_780_000_000
FACT = {"from": "tasks", "title": "2 late tasks.", "total": 2, "rows": [{"text": "Fix the roof", "link": "/dashboard/projects/p1"}], "at": "2026-06-10T06:00:00.000Z"}


def app(data=FACT, *, key=KEY, status=200, sent=None):
    """A made-up app: checks the signature as the app does, and signs its answer."""
    gate = Gate(lambda firm: KEY if firm == "one" else None, now=lambda: NOW)

    def post(url, body, headers):
        firm = gate.check(headers, PATH, body)
        if sent is not None:
            sent.append((url, json.loads(body)))
        content = json.dumps({"success": True, "data": data, "error": None}).encode()
        text = "\n".join(["answer", firm, str(NOW), headers[ONCE], hashlib.sha256(content).hexdigest()])
        return httpx.Response(status, content=content, headers={AT: str(NOW), SIGN: hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest()})

    return AppFacts("https://app.test/", lambda firm: KEY, post, now=lambda: NOW)


def test_the_request_is_signed_and_the_grant_goes_back_as_it_came():
    sent = []
    assert app(sent=sent).ask("one", 3, {"late": True}, "slip.sign") == FACT
    assert sent == [("https://app.test" + PATH, {"ask": 3, "args": {"late": True}, "grant": "slip.sign"})]


@pytest.mark.parametrize("made", [app(key="somebody-else-s-key-0000"), app(status=403), app(data="text")])
def test_an_answer_that_is_not_the_apps_is_not_used(made):
    with pytest.raises(NoFacts):
        made.ask("one", 3, {}, "slip.sign")


def door(made):
    room = FirmRoom("one", "forge_firm_one", "build", False)
    return Door(None, Plan("forge_law", "build", {"one": room}), None, None, app=made)


def asked(question, **more):
    return Question(readers=[Reader(user="u1")], question=question, grant="slip.sign", **more)


def test_an_app_question_is_answered_from_the_app_alone():
    sent = []
    reply = door(app(sent=sent))._answer("one", asked("How many tasks are late?"))  # no database and no model are there at all
    assert reply["status"] == "answered" and reply["facts"] == [FACT] and reply["parts"] == []
    assert sent[0][1]["args"] == {"text": "How many tasks are late?", "unknown": [], "mine": False, "late": True}


def test_an_app_that_is_away_is_said_and_never_read_as_none():
    reply = door(app(status=500))._answer("one", asked("How many tasks are late?"))
    assert "could not reach" in reply["text"] and reply["facts"] == []


def test_the_app_alone_question_without_a_fact_goes_back_to_the_app():
    assert door(app())._answer("one", asked("hello there", app_only=True))["status"] == "no_model"


def test_the_project_list_for_the_library():
    cards = [{"id": "p.1", "name": "Lake Villa", "code": "", "client": "", "siteAddress": "Dehradun", "town": "Dehradun", "users": ["a", "b"]},
             {"id": "p2", "name": "Nobody's", "code": "", "client": "X", "siteAddress": "", "town": "", "users": []}]
    assert for_the_library(cards) == {"version": 1, "projects": [{"ref": "app:p_1", "name": "Lake Villa", "codes": [], "also_called": [], "client": None,
                                                                   "address": "Dehradun", "town": "Dehradun", "plot": None, "who": ["user:a", "user:b"]}]}


class Says:
    def __init__(self, said):
        self.name, self.said, self.asked = "made-up", said, []

    def ask(self, system, question, form, *, longest=1500):
        self.asked.append(question)
        if isinstance(self.said, Exception):
            raise self.said
        return self.said


def one(number, **more):
    return {"number": number, "status": "", "priority": "", "late": False, "due": "", "done": "", "working": "", "mine": False, "project": "", "person": "", **more}


def test_the_models_choice_is_checked_word_by_word():
    model = Says({"asks": [one(3, status="DONE", priority="SECRET", working="yes", project="Lake Villa", person="Admin")], "about_rules": False})
    ask = pick_with(model, "what got done in Lake Villa").asks[0]
    # A value that is no value, a filter of another question and a name nobody wrote are all dropped.
    assert ask.args == {"text": "what got done in Lake Villa", "unknown": ["lake", "villa"], "mine": False, "status": "DONE"}


@pytest.mark.parametrize("said", [NoAnswer("away"), {"nonsense": 1}])
def test_without_a_usable_model_the_rules_decide(said):
    assert pick_with(Says(said), "How many tasks are late?").asks[0].args["late"] is True


def test_the_model_is_not_asked_for_other_business():
    model = Says({"asks": [], "about_rules": False})
    assert not pick_with(model, "What is the setback for a 200 sq m plot?").asks
    assert not pick_with(model, "create a task for Ravi").asks
    assert model.asked == []


def test_a_filter_the_question_does_not_have_is_never_dropped_in_silence():
    model = Says({"asks": [one(4, status="OPEN")], "about_rules": False})
    assert not pick_with(model, "critical open tickets").asks
    assert not pick_with(None, "critical open tickets").asks


def test_own_calendar_and_mail_are_two_fixed_questions():
    assert [(a.number, a.args.get("due")) for a in pick_with(None, "meetings tomorrow?").asks] == [(8, "tomorrow")]
    assert [(a.number, a.args.get("status")) for a in pick_with(None, "any unread emails").asks] == [(9, "UNREAD")]
    model = Says({"asks": [{**one(9, status="UNREAD"), "person": "Asha"}], "about_rules": False})
    ask = pick_with(model, "unread mail from Asha").asks[0]
    assert (ask.number, ask.args["unknown"]) == (9, ["asha"])
    assert not pick_with(None, "send a mail to the client").asks


def test_unexplained_words_make_the_answer_say_what_was_understood():
    from forge_memory.door.facts import HERE, understood

    assert understood(pick_with(None, "how many tasks are late")) == HERE
    model = Says({"asks": [one(3, status="OPEN", mine=True)], "about_rules": False})
    said = understood(pick_with(model, "meri assignment kis project pe hai"))
    assert said.startswith("I understood this as a question about tasks (open, yours).")
