"""Hindi letters that came apart in the file: words from the picture, figures from the file. Made-up words."""

from __future__ import annotations

import pytest

pytest.importorskip("forge_ingest")

from forge_memory.read import scrambled  # noqa: E402
from forge_memory.read.scrambled import better, with_typed  # noqa: E402

GOOD = "भूखण्ड का क्षेत्रफल दो सौ वर्ग मीटर तक होने पर आगे की खुली जगह तीन मीटर होगी और पीछे की दो मीटर होगी " * 3
LOOSE = "भ ू खण्र्ड का क्षेत्रफल भ ू तल पर साम द ु ानयक सवव ु वधा का उपयोग न्य ू नतम सडक मागग चौडाई अन ु सार होगी " * 3


def test_only_a_paper_with_loose_signs_is_read_from_its_picture():
    assert scrambled.pages_of({0: GOOD, 1: "The front setback shall be 3 m." * 9}) == set()
    assert scrambled.pages_of({0: GOOD, 1: LOOSE, 2: "भ ू तल"}) == {1}, "a page with a few letters says nothing"


def test_the_words_come_from_the_picture_and_the_figures_from_the_file():
    assert with_typed("225 व.मी. से अधिक तथा 500 व.मी. तक", "225 व.मी. सेअधधक तथा 500 व.मी. तक") == "225 व.मी. से अधिक तथा 500 व.मी. तक"
    assert with_typed("225 व.मी. से अधिक तथा 5OO व.मी. तक 12 मी.", "225 व.मी. सेअधधक तथा 500 व.मी. तक 12 मी.") == "225 व.मी. से अधिक तथा 500 व.मी. तक 12 मी."
    assert with_typed("सड़क की चौड़ाई 2 मीटर होगी", "सडक की चौडाई 12 मीटर होगी") == "सड़क की चौड़ाई 12 मीटर होगी"
    assert with_typed("0.0 भूतल+2", "10 . 0 भ ू तल+2") == "10.0 भूतल+2"


def test_a_figure_the_picture_reader_left_out_stands_at_its_place():
    read = "अनुसूची के क्रम संख्या 4 में वर्णित अन्य गतिविधियां जिनका क्षेत्रफल वर्ग मीटर तक है"
    typed = "अनस ु िी ू के क्रम संख्या 4 मेंवखणषत अन्य गनतववधधयां जिनका क्षेत्रफल 500 वर्ग मीटर तक है"
    assert with_typed(read, typed) == "अनुसूची के क्रम संख्या 4 में वर्णित अन्य गतिविधियां जिनका क्षेत्रफल 500 वर्ग मीटर तक है"


def test_a_cell_without_hindi_is_what_the_file_says():
    assert with_typed("15", "1 . 5") == "1.5" and with_typed("30", "3.0") == "3.0" and with_typed("", "भ ू तल") == "भ ू तल"


def test_the_lines_of_a_table_are_no_letters():
    assert with_typed("l167a से अधिक तथा 1000 aah. तक [15.0", "167 सेअधधक तथा 1000 व.मी. तक 15.0") == "167 से अधिक तथा 1000 व.मी. तक 15.0"


def test_a_letter_that_looked_like_a_figure_is_never_a_sure_one():
    assert with_typed("(4) चिकित्सा भवन", "(iv) धिककत्सा भवन") == "(iv) चिकित्सा भवन"
    assert with_typed("4 चिकित्सा का भवन", "धिककत्सा का भवन") == "4 (unclear) चिकित्सा का भवन"


def test_the_picture_is_taken_only_when_it_gives_more_real_words():
    typed = "भवन ननमाषण के मापदण्र्ड अधधकतम न्यन ू तम ववद्यालय सलमनत ललए हेत ु भवन का उपयोग होगा"
    clean = "भवन निर्माण के मापदण्ड अधिकतम न्यूनतम विद्यालय समिति लिए हेतु भवन का उपयोग होगा"
    assert better(clean, typed) and not better(typed, clean) and not better("भवन निर्माण", typed)
