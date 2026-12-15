from forge_ingest import triage
from forge_ingest.pdf import PageData, Span
from forge_ingest.vendor import krutidev

ENGLISH = ("The minimum front setback for a residential plot of area above 150 sqm and up to 300 sqm shall be "
           "3 metres and the rear setback shall be 1.5 metres as given in the table below for all buildings.")
HINDI = "भवन की अधिकतम ऊंचाई सड़क की चौड़ाई के अनुसार होगी तथा भूखंड के क्षेत्रफल के आधार पर सेटबैक निर्धारित किए जाएंगे और यह नियम लागू होगा।"
KRUTI = "600 rd 7-5 lsV cSd dk fu/kkZj.k fd;k tk;sxk rFkk Hkou dh mQapkbZ lM+d dh pkSM+kbZ ds vuqlkj gksxh vkSj ;g fu;e ykxw gksxk"
# Broken Unicode: vowel signs typed before consonants
BROKEN = "\u093f कतन \u0947 \u093e भवन \u093f नयम \u0940 कत \u0941 \u0940 सड़क \u093f लए \u0942 \u093f नम \u093e ण \u0947 \u093f कया \u093f जस \u0947 \u093e \u093f द \u093f नयम \u093f वकास \u0947 \u093f हत"


def _page(text, font="Arial", image_coverage=0.0, invisible=False):
    spans = [Span(w, font, i * 30.0, 700, i * 30.0 + 25, 712, invisible) for i, w in enumerate(text.split())]
    return PageData(0, 595, 842, text, spans, image_coverage)


def route(page, kfonts=frozenset(), noise_rules=False):
    return triage.decide(triage.page_metrics(page, set(kfonts)), noise_rules=noise_rules)[0]


def test_clean_english_is_kept():
    assert route(_page(ENGLISH)) == triage.KEEP


def test_clean_hindi_is_kept():
    assert route(_page(HINDI, "Mangal")) == triage.KEEP


def test_kruti_font_name_routes_to_convert():
    assert route(_page(KRUTI, "KrutiDev010")) == triage.CONVERT


def test_kruti_by_words_routes_to_convert():
    assert route(_page(KRUTI, "F3"), {"F3"}) == triage.CONVERT


def test_unknown_garbage_goes_to_ocr_not_keep():
    assert route(_page(KRUTI, "F3")) == triage.OCR


def test_broken_unicode_goes_to_ocr():
    assert route(_page(BROKEN, "Mangal")) == triage.OCR


def test_scan_without_text_goes_to_ocr_and_blank_page_is_empty():
    assert route(_page("", image_coverage=0.95)) == triage.OCR
    assert route(_page("")) == triage.EMPTY


def test_scan_with_invisible_layer_is_reocrd():
    assert route(_page(ENGLISH, image_coverage=0.9, invisible=True)) == triage.OCR


def test_converted_kruti_passes_recheck():
    ok, why = triage.converted_ok(krutidev.to_unicode(KRUTI))
    assert ok, why
    bad, _ = triage.converted_ok(KRUTI)
    assert not bad


def test_legacy_font_names():
    for name in ("KrutiDev010", "Kruti Dev 010", "DevLys010", "Chanakya", "Walkman-Chanakya905", "Shree-Dev-0714"):
        assert triage.LEGACY_FONT.search(name), name
    for name in ("Arial", "Mangal", "TimesNewRomanPSMT", "NotoSansDevanagari"):
        assert not triage.LEGACY_FONT.search(name), name


def test_clean_title():
    assert triage.clean_title("vkokl foHkkx", "MDDA Compiled.pdf") == "आवास विभाग"
    assert triage.clean_title("Uttarakhand Building Bye-laws", "x.pdf") == "Uttarakhand Building Bye-laws"
    assert triage.clean_title("", "MDDA Compiled.pdf") == "MDDA Compiled"
    assert triage.clean_title("lsV cSd ;k Xx", "a b.pdf") in ("a b", "सेट बैक या ग्ग")


def test_ocr_language_choice():
    from forge_ingest import pipeline
    from forge_ingest.config import Settings

    s = Settings()
    en = [_page(ENGLISH)]
    assert pipeline.ocr_lang_for(s, ["en"], en) == "eng"
    assert pipeline.ocr_lang_for(s, ["en", "hi"], en) == s.ocr_lang
    assert pipeline.ocr_lang_for(s, ["en"], [_page(HINDI, "Mangal")]) == s.ocr_lang
    assert pipeline.ocr_lang_for(s, ["en"], [_page(KRUTI, "KrutiDev010")]) == s.ocr_lang


def test_ocr_symbol_soup_dropped_language_and_number_rows_kept():
    text = ("Fe 25 §S Bs\n= =o = Go oo i= ® cr oc =\nThe minimum width of a staircase shall be 1.0 m\n"
            "150 300 4.5 1.5\nue O2 SO ar OF wW2 32 5H GO EF\nभवन की ऊंचाई\nPlot area up to 150 | 1 | 0 | 0")
    kept, dropped = triage.language_lines(text)
    assert dropped == 3
    assert kept.split("\n") == ["The minimum width of a staircase shall be 1.0 m", "150 300 4.5 1.5", "भवन की ऊंचाई",
                                "Plot area up to 150 | 1 | 0 | 0"]


def test_broken_unicode_title_falls_back_to_file_name():
    assert triage.clean_title("मानकìकृत \u093fवकास एवंभवनिनमाªण", "SP-73-2023.pdf") == "SP-73-2023"


def test_space_before_vowel_sign_removed_after_conversion():
    from forge_ingest import convert

    assert convert._tidy("हेत \u0941 अपेक्षाए \u0902 के लिए") == "हेतु अपेक्षाएं के लिए"


# 9 Dec 2026: NBC 2016 VOL1/VOL 2 text layers are a font cipher ("GB !JURGLI_GHIJK*JY*NPTIOK")
# that passed as "keep" (dictionary hits 0.15-0.3, some all-caps garbage even 0.8+).
NBC_CIPHER = ("GB !JURGLI_GHIJK*JY*NPTIOK*XUIPY*IK*QJKTMLHGHIJK ZIHS*HSP*JZKPU] XB +IHP*TMUWP^*GKN*TJIL*IKWPTHIOGHIJK] "
              "QB -UP\GUGHIJK* JY* GLHPUKGHIWP* QJKQP\H* NPTIOKT: SIOSLIOSHIKO*XJHS*H !22).\"#\"<\"=#(Z\ !22).\";+?)\"#\"<\"=#(Z\\")


def test_font_cipher_text_layer_goes_to_ocr():
    page = _page(NBC_CIPHER)
    m = triage.page_metrics(page, set())
    assert m.noise_share >= triage.NOISE_SHARE_MAX
    assert route(page, noise_rules=True) == triage.OCR


def test_clean_table_page_with_some_symbols_is_kept():
    table = ENGLISH + " Sl No. (1) Type of Building (2) Fire Extinguisher (3) R R 10 m and above but not exceeding 15 m [Note 2] 50% / 1.5 m"
    assert route(_page(table), noise_rules=True) == triage.KEEP


def test_latin_page_with_few_dictionary_words_goes_to_ocr():
    junk = " ".join(["Qwvx Zrrp Kjtt Plmn Brrq Vcxz Hjkq Wvtz Nmbx Lkjh Gfds Poiu the of and shall be for with building plot"] * 3)
    assert route(_page(junk), noise_rules=True) == triage.OCR


# RT-B-03: the noise and Latin-dictionary rules change production routing, so
# they are behind FORGE_TRIAGE_NOISE_RULES (default off) until measured on
# OCR-GT and held-out pages. Off: decide() routes exactly as v1 did.
JUNK_LATIN = " ".join(["Qwvx Zrrp Kjtt Plmn Brrq Vcxz Hjkq Wvtz Nmbx Lkjh Gfds Poiu the of and shall be for with building plot"] * 3)


def _v1_reason(text):
    return triage.decide(triage.page_metrics(_page(text), set()))[1]


def test_noise_rules_are_off_by_default(monkeypatch):
    monkeypatch.delenv("FORGE_TRIAGE_NOISE_RULES", raising=False)
    for text in (NBC_CIPHER, JUNK_LATIN):
        why = _v1_reason(text)
        assert "stray symbols" not in why and "Latin text layer" not in why, why


def test_noise_rules_follow_the_flag(monkeypatch):
    monkeypatch.setenv("FORGE_TRIAGE_NOISE_RULES", "1")
    assert triage.decide(triage.page_metrics(_page(NBC_CIPHER), set()))[0] == triage.OCR
    monkeypatch.setenv("FORGE_TRIAGE_NOISE_RULES", "0")
    assert "stray symbols" not in _v1_reason(NBC_CIPHER)


def test_a_flag_value_outside_the_grammar_is_refused(monkeypatch):
    import pytest
    monkeypatch.setenv("FORGE_TRIAGE_NOISE_RULES", "yes")
    with pytest.raises(ValueError):
        _v1_reason(ENGLISH)
