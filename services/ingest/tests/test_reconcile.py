"""Converter-OCR reconciliation and digit reconciliation (plan ST3.03.02-03)."""
from forge_ingest import reconcile

CONVERTED = ("भवन की अधिकतम ऊंचाई 15 मीटर होगी\n"
             "सामने का सेटबैक 3 मीटर तथा पीछे का सेटबैक 1.5 मीटर होगा\n"
             "भूखंड का न्यूनतम क्षेत्रफल 150 वर्ग मीटर होगा")


def test_agreeing_reads_keep_the_converter_text_and_pass():
    ocr = CONVERTED.replace("होगी", "हागी")  # one OCR slip in a word
    r = reconcile.reconcile_convert(CONVERTED, ocr)
    assert not r.review, r.reasons
    assert r.text == CONVERTED
    assert r.digit_conflicts == ()
    assert r.disagreement_share == 0.0


def test_garbled_converter_line_is_replaced_by_ocr_words():
    bad = CONVERTED.split("\n")
    bad[0] = "Hkou dh vf/kdre mQapkbZ 15 ehVj gksxh"  # a line the converter left in Kruti keystrokes
    r = reconcile.reconcile_convert("\n".join(bad), CONVERTED)
    assert r.lines[0].source == "ocr"
    assert r.text.split("\n")[0] == CONVERTED.split("\n")[0]
    assert r.disagreement_share > 0
    assert not r.digit_conflicts


def test_converter_digit_error_goes_to_review_unless_a_second_read_agrees():
    conv = CONVERTED.replace("1.5 मीटर", "4.5 मीटर")  # converter digit error
    r = reconcile.reconcile_convert(conv, CONVERTED)
    assert r.review
    assert "4.5" in r.digit_conflicts or "1.5" in r.digit_conflicts
    # a second OCR read agreeing with the first: the OCR digit is taken
    r2 = reconcile.reconcile_convert(conv, CONVERTED, second_read=CONVERTED)
    assert not r2.review, r2.reasons
    assert "1.5 मीटर" in r2.text and "4.5" not in r2.text


def test_fluent_text_with_a_wrong_digit_is_flagged():
    layer = "Minimum plot area 1500 sqm; FAR 1.8; front setback 6 m"
    ocr = "Minimum plot area t500 sqm; FAR 1.8; front setback 6 m"
    d = reconcile.reconcile_digits(layer, ocr)
    assert d.review
    assert d.conflicts >= 1


def test_digits_agree_on_same_figures_in_other_forms():
    d = reconcile.reconcile_digits("FAR 1.80 on 1,500 sqm", "FAR 1.8 on १५०० sqm")
    assert not d.review
    assert d.conflicts == 0


def test_table_cell_digit_disagreement_goes_to_review():
    a = [["Plot area", "FAR"], ["501-1000", "1.8"], ["1001-2000", "2.0"]]
    b = [["Plot area", "FAR"], ["501-1000", "1.8"], ["1001-2000", "2.5"]]
    r = reconcile.reconcile_table_cells(a, b)
    assert r.review
    assert r.cells == ((2, 1, "2.0", "2.5"),)
    ok = reconcile.reconcile_table_cells(a, [row[:] for row in a])
    assert not ok.review and ok.cells == ()


def test_word_distance():
    assert reconcile.word_distance("a b c", "a b c") == 0.0
    assert reconcile.word_distance("a b c", "a x c") == 1 / 3
    assert reconcile.word_distance("", "a") == 1.0
