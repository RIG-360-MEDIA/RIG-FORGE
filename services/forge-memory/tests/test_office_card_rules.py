"""What a program can find about an office file. All names, clients and places are made up."""

from __future__ import annotations

from datetime import date

from forge_memory.office.card_rules import GUESS, FileFacts, card_of, line_of


def facts(name: str, folders: str = "Jobs/Lake villa/Working drawings", text: str = "", kind: str = "drawing", **more) -> FileFacts:
    return FileFacts(name=name, folders=tuple(folders.split("/")), kind=kind, pages=((1, text),) if text else (), **more)


def got(card, field: str) -> tuple[str, str, bool]:
    one = next(f for f in card if f.field == field)
    return one.value, one.source, one.sure >= GUESS


TITLE_BLOCK = ("CLIENT : Mr Asha Verma\nPROJECT : Lake villa at Plot No. 45, Sector 7, Gurugram, Haryana\n"
               "DRAWING TITLE : GROUND FLOOR PLAN\nDRG NO : A-101\nSCALE 1:100\nDATE: 03/05/2024\nREV NO: R2\nDRAWN BY : RK\n"
               "PLOT AREA : 500 sq.m\nBUILT UP AREA = 820 sq.m\nHEIGHT : 12.5 m\nRESIDENTIAL")


def test_a_title_block_gives_the_drawing_details():
    card = card_of(facts("A-101 ground floor plan R2.dwg", text=TITLE_BLOCK))
    assert got(card, "sheet_number") == ("A-101", "title block", True)
    assert got(card, "sheet_title") == ("GROUND FLOOR PLAN", "title block", True)
    assert got(card, "scale") == ("1:100", "title block", True)
    assert got(card, "revision")[0] == "R2"
    assert got(card, "date_on_paper") == ("2024-05-03", "title block", True)
    assert got(card, "floor")[0] == "ground floor"
    assert got(card, "subject")[0] == "floor plan"
    assert got(card, "client")[0] == "Mr Asha Verma"
    assert got(card, "plot_number")[0] == "45"
    assert got(card, "town")[0] == "Gurugram" and got(card, "state")[0] == "Haryana"
    assert got(card, "made_by")[0] == "RK"
    assert got(card, "plot_area")[0] == "500 sq.m" and got(card, "built_area")[0] == "820 sq.m"
    assert got(card, "height")[0] == "12.5 m" and got(card, "use")[0] == "residential"
    assert got(card, "stage") == ("working drawing", "folder", True)
    assert got(card, "doc_type")[0] == "drawing"


def test_words_of_a_drawing_that_lie_apart_are_only_a_guess():
    card = card_of(facts("sheet.dwg", text="Words in it (rooms):\nDRAWING TITLE; FIRST FLOOR PLAN; SCALE; 1:50"))
    assert got(card, "sheet_title") == ("FIRST FLOOR PLAN", "title block", False)


def test_a_letter_head_and_its_links():
    text = "Ref: AV/2024/17\nDate: 12 January 2024\nTo,\nThe Commissioner, Municipal Corporation\nSubject: approval of plans\nDear Sir, under the building bye-laws ...\nYours faithfully"
    card = card_of(facts("letter.docx", "Jobs/Lake villa/Letters", text, "word"))
    assert got(card, "doc_type") == ("letter", "letter head", True)
    assert got(card, "date_on_paper")[0] == "2024-01-12"
    assert got(card, "sent_to")[0].startswith("The Commissioner")
    assert got(card, "reference")[0] == "AV/2024/17"
    assert got(card, "authority")[0].lower() == "municipal corporation"
    assert got(card, "uses_bylaw")[0].lower() == "building bye-laws"


def test_names_alone_give_revision_date_stage_and_type():
    card = card_of(facts("BOQ civil works rev 3 12-03-2024.xlsx", "Jobs/Hill tower/Tender", kind="excel"))
    assert got(card, "revision")[0] == "R3"
    assert got(card, "date_on_paper") == ("2024-03-12", "name", False)
    assert got(card, "stage")[0] == "tender"
    assert got(card, "doc_type")[0] == "cost sheet"
    assert [f.field for f in card if f.field == "client"] == []


def test_nothing_is_made_up_from_an_empty_name():
    card = card_of(facts("IMG_2231.jpg", "Jobs/stuff", kind="picture"))
    assert {f.field for f in card} <= {"doc_type"}


def test_guesses_never_go_into_the_line_of_a_passage():
    card = card_of(facts("sheet.dwg", text="DRAWING TITLE; FIRST FLOOR PLAN; SCALE; 1:50"))
    assert "FIRST FLOOR PLAN" not in line_of(card, project="Lake villa", newest=True)
    line = line_of(card_of(facts("A-101.dwg", text=TITLE_BLOCK)), project="Lake villa", newest=True)
    assert "Project: Lake villa" in line and "sheet A-101" in line and "newest" in line and len(line) <= 300
    assert "Asha" not in line


def test_a_field_keeps_one_value_and_the_surest():
    card = card_of(facts("plan R1.dwg", text="REV NO: R4", dated=date(2024, 1, 1)))
    assert [f.value for f in card if f.field == "revision"] == ["R4"]
