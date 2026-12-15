"""Per-page triage (gap E2): keep the text layer, convert a legacy font, or OCR.

Signals per page (R02 2.2, R05 3.3): text layer present, script census,
rate of Devanagari words that start with a dependent vowel sign (impossible in
real text; 13% on the UP 2025 bylaws' broken layer), legacy font names in the
PDF (Kruti Dev, Chanakya, DevLys, Walkman, Shree...), dictionary-hit ratio,
image coverage, and an invisible (render mode 3) OCR layer over a scan.

Decision rule (R02 2.2): clean Unicode -> KEEP; a legacy font -> CONVERT and
re-check; broken Unicode, a foreign OCR layer or garbage -> OCR; nothing on
the page -> EMPTY. Unknown cases go to OCR, never silently to KEEP.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass

KEEP, CONVERT, OCR, EMPTY = "keep", "convert", "ocr", "empty"

LEGACY_FONT = re.compile(
    r"kruti|k0?10\b|chanakya|devlys|dev[-_ ]?lys|walkman|shree[-_ ]?(dev|lipi|guj|tam)|shreelipi|dvb[-_]?tt|dv[-_]?tt|"
    r"aps[-_]?dv|shusha|akruti|nudi|baraha|bamini|\btam[-_]|\btab[-_]|tscii|sutonny|bijoy|inpage",
    re.I,
)

_DEVA = re.compile(r"[\u0900-\u097f]")
_LATIN = re.compile(r"[A-Za-z]")
_TOKEN = re.compile(r"[A-Za-z\u0900-\u097f][A-Za-z\u0900-\u097f\u200c\u200d]*")

MIN_TEXT_CHARS = 20
SCAN_IMAGE_SHARE = 0.7
LEGACY_SHARE = 0.05
DEP_START_MAX = 0.05
DICT_HIT_MIN = 0.15
# A Latin-script page of real English hits the dictionary on 0.9+ of its words
# (27,000 kept pages, 9 Dec 2026: 99.7% at 0.5 or more). The NBC 2016 VOL1 /
# VOL 2 font cipher ("GB !JURGLI_GHIJK*JY*NPTIOK") scored 0.15-0.3 and was kept.
DICT_HIT_MIN_LATIN = 0.5
# Share of the page's characters that are symbols prose and tables rarely use
# (!"#$&'*+<=>?@[\]^`{}~). Clean bylaws (Maharashtra DCR, NEC 2023): under 5% on
# 99.5% of pages; the NBC cipher: 5% or more on 97%, including 53 pages whose
# all-caps garbage passed the dictionary test at 0.8+.
NOISE_SHARE_MAX = 0.06
# Both rules above are placeholders behind FORGE_TRIAGE_NOISE_RULES (default off)
# until measured on OCR-GT and held-out pages (red team RT-B-03).
_NOISE = re.compile("[" + re.escape("!\"#$&'*+<=>?@[]^`{}~" + chr(92)) + "]")
MIN_WORDS_FOR_DICT = 12

# Fallback dictionary when wordfreq is not installed: the commonest English and
# Hindi words plus building-bylaw vocabulary.
_FALLBACK_WORDS = frozenset(
    """the of and to in a is for be shall with by on as or at from that this are which an not any such its it have has
    been may all other than per under into within where each above below building plot area road width height floor
    setback front rear side ground coverage parking residential commercial industrial use permitted maximum minimum
    total sqm metre meter meters metres feet authority development plan rules regulations bye laws bylaws section
    clause table note schedule chapter government notification order dated state city municipal corporation fire
    safety open space far ratio storey storeys basement stilt group housing institutional mixed zone zonal master
    का के की में से है और या को हो न किया किसी होगा होंगे अथवा तथा द्वारा अनुसार पर भी एवं यह वह लिए नहीं गया
    भवन भूखंड क्षेत्र सड़क चौड़ाई ऊंचाई ऊँचाई तल सेटबैक आवासीय व्यावसायिक अनुमन्य अधिकतम न्यूनतम मीटर वर्ग प्राधिकरण विकास नियम
    उपविधि तालिका टिप्पणी अनुसूची अध्याय शासन अधिसूचना आदेश दिनांक""".split()
)

try:  # Proven word lists for English and Hindi (wordfreq, Apache-2.0 code).
    from wordfreq import zipf_frequency as _zipf  # type: ignore

    def _known(word: str) -> bool:
        w = word.lower()
        if w in _FALLBACK_WORDS:
            return True
        lang = "hi" if _DEVA.search(w) else "en"
        return _zipf(w, lang) >= 1.5

    DICTIONARY = "wordfreq"
except Exception:  # pragma: no cover - exercised only without wordfreq

    def _known(word: str) -> bool:
        return word.lower() in _FALLBACK_WORDS

    DICTIONARY = "builtin"


@dataclass(frozen=True)
class PageMetrics:
    chars: int
    letters: int
    deva_share: float
    dep_start_rate: float
    legacy_share: float
    kruti_share: float
    dict_hit: float
    words: int
    image_coverage: float
    invisible_share: float
    legacy_fonts: tuple
    noise_share: float = 0.0

    def as_dict(self) -> dict:
        return asdict(self)


def _case_ok(tok: str) -> bool:
    """Real words are lower, Title or UPPER case; Kruti Dev keystrokes are
    often mixed ("lsV", "cSd", "vkSj")."""
    if _DEVA.search(tok):
        return True
    return tok.islower() or tok.isupper() or (tok[0].isupper() and tok[1:].islower())


def text_stats(text: str) -> dict:
    nonsp = re.sub(r"\s", "", text or "")
    deva = len(_DEVA.findall(text or ""))
    latin = len(_LATIN.findall(text or ""))
    toks = _TOKEN.findall(text or "")
    deva_words = [t for t in toks if _DEVA.match(t)]
    dep = sum(1 for t in deva_words if unicodedata.category(t[0])[0] == "M" or t[0] == "\u094d")
    # Latin tokens need 3+ letters: two-letter Kruti keystrokes ("dk", "ds", "rd")
    # are often abbreviations in English word lists.
    dict_words = [t for t in toks if len(t) >= (2 if _DEVA.match(t) else 3)]
    hits = sum(1 for t in dict_words if _case_ok(t) and _known(t))
    return {
        "chars": len(nonsp),
        "letters": deva + latin,
        "deva_share": deva / max(1, deva + latin),
        "dep_start_rate": dep / max(1, len(deva_words)),
        "dict_hit": hits / max(1, len(dict_words)),
        "words": len(dict_words),
        "noise_share": len(_NOISE.findall(nonsp)) / max(1, len(nonsp)),
    }


def page_metrics(page, kruti_fonts: set) -> PageMetrics:
    """Signals for one pdf.PageData."""
    st = text_stats(page.text)
    span_chars = sum(len(s.text.strip()) for s in page.spans) or 1
    legacy = {s.font for s in page.spans if s.font and LEGACY_FONT.search(s.font)}
    legacy_chars = sum(len(s.text.strip()) for s in page.spans if s.font in legacy)
    kruti_chars = sum(len(s.text.strip()) for s in page.spans if s.font in kruti_fonts)
    invisible = sum(len(s.text.strip()) for s in page.spans if s.invisible)
    return PageMetrics(
        chars=st["chars"], letters=st["letters"], deva_share=round(st["deva_share"], 4),
        dep_start_rate=round(st["dep_start_rate"], 4), legacy_share=round(legacy_chars / span_chars, 4),
        kruti_share=round(kruti_chars / span_chars, 4), dict_hit=round(st["dict_hit"], 4), words=st["words"],
        noise_share=round(st["noise_share"], 4),
        image_coverage=round(page.image_coverage, 4), invisible_share=round(invisible / span_chars, 4),
        legacy_fonts=tuple(sorted(legacy)),
    )


def noise_rules_on() -> bool:
    """RT-B-03: the stray-symbol and Latin-dictionary rules (fitted on the 9 Dec
    corpus, no held-out set or OCR-GT yet) run only with FORGE_TRIAGE_NOISE_RULES.
    Their thresholds are placeholders until measured on OCR-GT."""
    from .config import flag

    return flag("FORGE_TRIAGE_NOISE_RULES")


def decide(m: PageMetrics, noise_rules: bool | None = None) -> tuple:
    """(route, reason) for one page."""
    if m.chars < MIN_TEXT_CHARS:
        if m.image_coverage >= 0.05:
            return OCR, "no text layer; page is an image"
        return EMPTY, "no text and no image"
    if m.image_coverage >= SCAN_IMAGE_SHARE and m.invisible_share >= 0.5:
        return OCR, "scan with a foreign invisible OCR layer"
    if m.legacy_share >= LEGACY_SHARE or m.kruti_share >= LEGACY_SHARE:
        return CONVERT, "legacy font: " + (", ".join(m.legacy_fonts[:3]) or "Kruti Dev by its words")
    if m.deva_share >= 0.2 and m.dep_start_rate > DEP_START_MAX:
        return OCR, f"broken Unicode Devanagari ({m.dep_start_rate:.0%} of words start with a vowel sign)"
    noise = noise_rules_on() if noise_rules is None else noise_rules
    if noise and m.noise_share >= NOISE_SHARE_MAX and m.chars >= 200:
        return OCR, f"text layer is a font cipher or noise ({m.noise_share:.0%} stray symbols)"
    if m.words >= MIN_WORDS_FOR_DICT and m.dict_hit < DICT_HIT_MIN:
        return OCR, f"text layer is not language ({m.dict_hit:.0%} dictionary hits)"
    if noise and m.words >= MIN_WORDS_FOR_DICT and m.deva_share < 0.2 and m.dict_hit < DICT_HIT_MIN_LATIN:
        return OCR, f"Latin text layer is not language ({m.dict_hit:.0%} dictionary hits)"
    return KEEP, "clean text layer"


def converted_ok(text: str) -> tuple:
    """After Kruti conversion: is the text now real Hindi/English?"""
    st = text_stats(text)
    if st["words"] < MIN_WORDS_FOR_DICT:
        return True, "short page; accepted"
    if st["deva_share"] >= 0.2 and st["dep_start_rate"] > DEP_START_MAX:
        return False, f"converted text still broken ({st['dep_start_rate']:.0%} vowel-sign starts)"
    if st["dict_hit"] < DICT_HIT_MIN:
        return False, f"converted text not language ({st['dict_hit']:.0%} dictionary hits)"
    return True, "converted text checks out"


def clean_title(title: str, file_name: str) -> str:
    """A registry title proposed from a Kruti Dev text layer reads "vkokl
    foHkkx" (= आवास विभाग): convert it when that makes it Hindi, else fall back
    to the file name. Used in the chunk prefix."""
    from .vendor import krutidev

    stem = (file_name or "").rsplit(".", 1)[0]
    t = " ".join((title or "").split())
    if not t:
        return stem
    st = text_stats(t)
    if st["letters"] == 0:
        return stem
    # Broken Unicode from a bad ToUnicode map ("मानकìकृत \u093fवकास"): Latin-1 letters
    # inside Devanagari, or words starting with a vowel sign.
    if _DEVA.search(t) and (re.search(r"[\u00c0-\u00ff]", t) or st["dep_start_rate"] > DEP_START_MAX):
        return stem
    if st["deva_share"] >= 0.5 and st["dep_start_rate"] <= DEP_START_MAX:
        return t
    if st["dict_hit"] >= 0.5:
        return t
    conv = krutidev.to_unicode(t)
    c = text_stats(conv)
    if c["deva_share"] >= 0.5 and c["dep_start_rate"] <= DEP_START_MAX and c["dict_hit"] >= 0.3:
        return conv
    return stem


def language_lines(text: str) -> tuple:
    """OCR text with the lines that are not language removed: drawings and
    photos OCR into symbol soup ("Fe 25 §S Bs = =o = Go oo"). A line stays if
    it is mostly digits (a scanned table row), or its letters and digits are
    at least half of it and, with 2+ word tokens, 25%+ are dictionary words.
    Returns (text, lines dropped)."""
    out, dropped = [], 0
    for line in (text or "").split("\n"):
        nonsp = re.sub(r"\s", "", line)
        if not nonsp:
            out.append(line)
            continue
        digits = sum(ch.isdigit() for ch in nonsp)
        alnum = sum(ch.isalnum() or unicodedata.category(ch)[0] == "M" for ch in nonsp)
        words = [t for t in _TOKEN.findall(line) if len(t) >= (2 if _DEVA.match(t) else 3)]
        hits = sum(1 for t in words if _case_ok(t) and _known(t))
        if digits / len(nonsp) >= 0.4 and alnum / len(nonsp) >= 0.6:
            out.append(line)  # a row of numbers
        elif alnum / len(nonsp) >= 0.5 and words and hits >= max(1, 0.25 * len(words)):
            out.append(line)
        else:
            dropped += 1
    return "\n".join(out).strip(), dropped


# ── Triage v2 (plan ST3.01.01): five routes and stored features ──────────────
#
# v2 adds two routes to v1's rules and never sends an unknown case to KEEP:
#   DRAWING  a page larger than about A2 (config drawing_min_pt, 1,300 pt):
#            a drawing sheet; only its title block is read (OCR of a crop).
#   REVIEW   a blank page (no text, no image: never an OCR loop), and any
#            route v1 or a later step produces that v2 does not know.
# The v1 decide() is unchanged, so the build pipeline routes exactly as before;
# v2 is what the page_quality table records (and what the re-read job uses).

DRAWING, REVIEW = "drawing", "review"
ROUTES_V2 = (KEEP, CONVERT, OCR, DRAWING, REVIEW)
TRIAGE_V2_VERSION = "triage-v2-20261215"


@dataclass(frozen=True)
class PageFeatures:
    text_layer_score: float | None  # dictionary + script check share; None when too few words to judge
    script_ratio: float  # Devanagari share of letters (0 = Latin only, 1 = Devanagari only)
    legacy_font: bool
    width: float
    height: float
    image_share: float
    digit_count: int

    def as_dict(self) -> dict:
        return asdict(self)


def page_features(page, kruti_fonts: set, metrics: PageMetrics | None = None) -> tuple:
    """(PageMetrics, PageFeatures) for one pdf.PageData."""
    from . import digits

    m = metrics or page_metrics(page, kruti_fonts)
    score = m.dict_hit if m.words >= MIN_WORDS_FOR_DICT else None
    if score is not None and m.deva_share >= 0.2 and m.dep_start_rate > DEP_START_MAX:
        score = round(score * (1 - m.dep_start_rate), 4)  # broken Unicode words are not valid words
    f = PageFeatures(
        text_layer_score=score, script_ratio=m.deva_share,
        legacy_font=bool(m.legacy_fonts) or m.kruti_share >= LEGACY_SHARE,
        width=round(float(page.width), 1), height=round(float(page.height), 1),
        image_share=m.image_coverage, digit_count=digits.count(page.text),
    )
    return m, f


def normalise_route_v2(route: str) -> str:
    """Any route outside the five goes to REVIEW (never silently KEEP)."""
    if route == EMPTY:
        return REVIEW
    return route if route in ROUTES_V2 else REVIEW


def decide_v2(m: PageMetrics, f: PageFeatures, thresholds=None) -> tuple:
    """(route, reason) with the v2 routes."""
    from .config import TriageThresholds

    th = thresholds or TriageThresholds()
    if max(f.width, f.height) > th.drawing_min_pt:
        return DRAWING, f"drawing sheet ({f.width:.0f} x {f.height:.0f} pt)"
    if m.chars < MIN_TEXT_CHARS and m.image_coverage < th.blank_image_share:
        return REVIEW, "blank page (no text layer and no image)"
    route, why = decide(m)
    v2 = normalise_route_v2(route)
    return v2, (why if v2 == route else f"unknown route {route!r}: {why}")
