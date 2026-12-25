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
    assert got(card, "sheet_number") == ("A-101", "title block", False)
    assert got(card, "sheet_title") == ("GROUND FLOOR PLAN", "title block", False)
    assert got(card, "scale") == ("1:100", "title block", True)
    assert got(card, "revision")[0] == "R2"
    assert got(card, "date_on_paper") == ("2024-05-03", "title block", False)
    assert got(card, "floor")[0] == "ground floor"
    assert got(card, "subject")[0] == "floor plan"
    assert got(card, "client")[::2] == ("Mr Asha Verma", False)
    assert got(card, "plot_number")[0] == "45"
    assert got(card, "town")[0] == "Gurugram" and got(card, "state")[0] == "Haryana"
    assert got(card, "made_by")[0] == "RK"
    assert got(card, "plot_area")[0] == "500 sq.m" and got(card, "built_area")[0] == "820 sq.m" and got(card, "built_area")[2] is False
    assert got(card, "height")[0] == "12.5 m" and got(card, "use")[0] == "residential"
    assert got(card, "stage") == ("working drawing", "folder", False)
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
    assert "Project: Lake villa" in line and "scale 1:100" in line and "A-101" not in line and "newest" in line and len(line) <= 300
    assert "Asha" not in line


def test_a_field_keeps_one_value_and_the_surest():
    card = card_of(facts("plan R1.dwg", text="REV NO: R4", dated=date(2024, 1, 1)))
    assert [f.value for f in card if f.field == "revision"] == ["R4"]


def test_a_caption_of_the_title_block_is_never_a_value():
    for text in ("CLIENT : SIGNATURE OF OWNER", "CLIENT :\nPROJECT NO", "TITLE : REFERENCE", "DRAWING TITLE :\nSIGNATURE", "OWNER : ARCHITECT"):
        assert not [f for f in card_of(facts("sheet.dwg", "Jobs/x", text)) if f.field in ("client", "sheet_title")], text


def test_a_title_in_the_file_name_is_taken():
    card = card_of(facts("A-102 first floor electrical layout R1.pdf", "Jobs/x", kind="pdf"))
    assert got(card, "sheet_title") == ("first floor electrical layout", "name", False)
    assert got(card, "doc_type")[0] == "drawing" and got(card, "floor")[0] == "first floor"


def test_a_client_in_a_folder_with_a_title_of_address_is_a_guess():
    card = card_of(facts("note.pdf", "Jobs/Mr Arun Malik - Shimla/misc", kind="pdf"))
    assert got(card, "client") == ("Mr Arun Malik", "folder", False)


def test_the_use_is_a_fact_only_where_it_is_plainly_said():
    assert got(card_of(facts("a.pdf", "Jobs/x", "near the commercial market", "pdf")), "use")[2] is False
    assert got(card_of(facts("a.pdf", "Jobs/Verma Residence/x", kind="pdf")), "use") == ("residential", "folder", False)


def test_a_footing_plan_is_structural_and_two_floors_are_both_kept():
    assert got(card_of(facts("ground & first floor plan.dwg", "Jobs/x")), "floor")[0] == "ground floor, first floor"
    assert got(card_of(facts("footing plan.dwg", "Jobs/x")), "subject")[0] == "structural"
    assert got(card_of(facts("ground floor and first floor plan.dwg", "Jobs/x")), "floor")[0] == "ground floor, first floor"
    assert not [f for f in card_of(facts("action plan.pdf", "Jobs/x", kind="pdf")) if f.field == "subject"]


def test_the_program_version_and_what_an_archive_holds():
    card = card_of(facts("tower.dwg", text="Drawing (AutoCAD): tower.dwg\nAutoCAD format 2018"))
    assert got(card, "program") == ("AutoCAD, file format of 2018", "program", True)
    listing = "Inside the archive: set/plan.dwg | 1200 | 2024-01-02\nInside the archive: set/notes.pdf | 40 | -"
    assert got(card_of(facts("set.zip", text=listing, kind="archive")), "files_inside") == ("at least 2 (dwg 1, pdf 1)", "inside a zip", True)
