"""Romanised Hindi -> Devanagari candidates (gap C2, plan ST2.3.2).

Why several candidates: IndicXlit gets about 6 in 10 Hindi words right at
top-1 (R01 2.3), and multi-variant expansion beat a single transliteration
for mixed-script retrieval (MAP 0.504 vs 0.356, R01 recommendation 2). So the
caller gets up to `k` sentence candidates and searches with all of them.

Per word, in order:
1. Domain dictionary (below): bylaw vocabulary, grammar words, place names.
   Exact, and it covers the words that decide a bylaw search.
2. AI4Bharat IndicXlit (MIT; `ai4bharat-transliteration`, CPU), top-k beams,
   in a worker process (rag_core/xlit_worker.py) when its venv exists.
3. Fallback when IndicXlit is not installed or fails: a small rule-based
   romanisation table (own design, greedy longest match, schwa dropped at word
   end, two endings tried). Weaker; it is there so the endpoint never fails.

English words (langid says "en") are kept as they are in the first candidate
and transliterated in a later one, because Hindi bylaws often write English
loanwords in Devanagari (प्लॉट, पार्किंग, सेटबैक).
"""
from __future__ import annotations

import itertools
import os
import threading

from .langid import tag

DICTIONARY = {
    # grammar and question words
    "hai": "है", "hain": "हैं", "ka": "का", "ki": "की", "ke": "के", "ko": "को", "se": "से", "me": "में",
    "mein": "में", "mai": "में", "par": "पर", "pe": "पर", "tak": "तक", "aur": "और", "ya": "या", "kya": "क्या",
    "kitna": "कितना", "kitni": "कितनी", "kitne": "कितने", "kaun": "कौन", "kaunsa": "कौनसा", "kaise": "कैसे",
    "kahan": "कहां", "kab": "कब", "chahiye": "चाहिए", "liye": "लिए", "lie": "लिए", "wala": "वाला",
    "wali": "वाली", "wale": "वाले", "nahi": "नहीं", "nahin": "नहीं", "bhi": "भी", "sirf": "सिर्फ",
    "sabse": "सबसे", "hota": "होता", "hoti": "होती", "hote": "होते", "hoga": "होगा", "hogi": "होगी",
    "karna": "करना", "kare": "करें", "sakta": "सकता", "sakte": "सकते", "har": "हर", "prati": "प्रति",
    # bylaw vocabulary
    "kam": "कम", "adhik": "अधिक", "jyada": "ज्यादा", "zyada": "ज्यादा", "adhiktam": "अधिकतम",
    "nyuntam": "न्यूनतम", "nyunatam": "न्यूनतम", "bhumi": "भूमि", "bhukhand": "भूखंड", "bhookhand": "भूखंड",
    "kshetra": "क्षेत्र", "kshetrafal": "क्षेत्रफल", "chhetrafal": "क्षेत्रफल", "varg": "वर्ग", "meter": "मीटर",
    "mitar": "मीटर", "metre": "मीटर", "gaj": "गज", "bigha": "बीघा", "aawasiya": "आवासीय", "awasiya": "आवासीय",
    "avasiya": "आवासीय", "aavasiya": "आवासीय", "awasiy": "आवासीय", "vyavsayik": "व्यावसायिक",
    "vyavasayik": "व्यावसायिक", "vanijyik": "वाणिज्यिक", "audyogik": "औद्योगिक", "bhawan": "भवन",
    "bhavan": "भवन", "imarat": "इमारत", "makan": "मकान", "sadak": "सड़क", "chaudai": "चौड़ाई",
    "unchai": "ऊंचाई", "unchaai": "ऊंचाई", "manzil": "मंजिल", "manjil": "मंजिल", "setback": "सेटबैक",
    "chhod": "छोड़", "khula": "खुला", "sthan": "स्थान", "anupat": "अनुपात", "tal": "तल",
    "aachhadan": "आच्छादन", "achhadan": "आच्छादन", "bhu": "भू", "nirman": "निर्माण", "niyam": "नियम",
    "upniyam": "उपनियम", "vikas": "विकास", "pradhikaran": "प्राधिकरण", "nagar": "नगर", "nigam": "निगम",
    "shahar": "शहर", "plot": "प्लॉट", "parking": "पार्किंग", "building": "बिल्डिंग", "far": "एफएआर",
    "fsi": "एफएसआई", "sq": "वर्ग", "sqm": "वर्गमीटर", "aagey": "आगे", "aage": "आगे", "peeche": "पीछे",
    "peechhe": "पीछे", "bagal": "बगल", "chaurai": "चौड़ाई", "upyog": "उपयोग", "nakshe": "नक्शे", "naksha": "नक्शा",
    # places
    "dehradun": "देहरादून", "haridwar": "हरिद्वार", "rishikesh": "ऋषिकेश", "lucknow": "लखनऊ",
    "kanpur": "कानपुर", "delhi": "दिल्ली", "dilli": "दिल्ली", "noida": "नोएडा", "patna": "पटना",
    "ranchi": "रांची", "jaipur": "जयपुर", "bhopal": "भोपाल", "uttarakhand": "उत्तराखंड",
    "haldwani": "हल्द्वानी", "jharkhand": "झारखंड", "bihar": "बिहार",
}

# ── Fallback: rule-based romanisation ─────────────────────────────────────────
_CONS = sorted({
    "chh": "छ", "kh": "ख", "gh": "घ", "ch": "च", "jh": "झ", "th": "थ", "dh": "ध", "ph": "फ", "bh": "भ",
    "sh": "श", "ksh": "क्ष", "tr": "त्र", "gy": "ज्ञ", "k": "क", "g": "ग", "j": "ज", "t": "त", "d": "द",
    "n": "न", "p": "प", "f": "फ", "b": "ब", "m": "म", "y": "य", "r": "र", "l": "ल", "v": "व", "w": "व",
    "s": "स", "h": "ह", "z": "ज", "q": "क", "x": "क्स", "c": "क",
}.items(), key=lambda kv: -len(kv[0]))
_VOWELS = sorted({  # (independent, sign after a consonant)
    "aa": ("आ", "ा"), "ee": ("ई", "ी"), "ii": ("ई", "ी"), "oo": ("ऊ", "ू"), "uu": ("ऊ", "ू"),
    "ai": ("ऐ", "ै"), "au": ("औ", "ौ"), "a": ("अ", ""), "i": ("इ", "ि"), "u": ("उ", "ु"),
    "e": ("ए", "े"), "o": ("ओ", "ो"),
}.items(), key=lambda kv: -len(kv[0]))
_VIRAMA = "्"


def _romanise(w: str, medial_virama: bool) -> str:
    """Greedy longest match. Romanised Hindi drops the schwa inside words
    (kamra = कमरा, adhiktam = अधिकतम), so a consonant pair in the middle of a
    word is joined with a virama only when medial_virama is set; at the
    start of a word (pr-, ny-) it always is."""
    out, i, prev_cons, seen_vowel = [], 0, False, False
    while i < len(w):
        for rom, (ind, sign) in _VOWELS:
            if w.startswith(rom, i):
                out.append(sign if prev_cons else ind)
                i += len(rom)
                prev_cons, seen_vowel = False, True
                break
        else:
            for rom, dev in _CONS:
                if w.startswith(rom, i):
                    if prev_cons and (medial_virama or not seen_vowel):
                        out.append(_VIRAMA)
                    out.append(dev)
                    i += len(rom)
                    prev_cons = True
                    break
            else:
                i += 1  # not a letter we know
                prev_cons = False
    return "".join(out)


def _long_end(w: str, dev: str) -> str:
    """Final -a / -i are usually long in romanised Hindi (कितना, की)."""
    if w.endswith("a") and len(w) > 2 and not w.endswith("aa"):
        return dev + "ा"
    if w.endswith("i") and dev.endswith("ि"):
        return dev[:-1] + "ी"
    return dev


def rule_based(word: str) -> list[str]:
    """Up to three guesses: schwa kept inside the word, then clusters joined,
    then the ending as written."""
    w = word.lower()
    a, b = _romanise(w, medial_virama=False), _romanise(w, medial_virama=True)
    return list(dict.fromkeys([_long_end(w, a), _long_end(w, b), a]))


# ── IndicXlit worker (optional) ───────────────────────────────────────────────
# rag_core/xlit_worker.py in its own Python 3.10 venv (see that file for why).
USE_INDICXLIT = os.environ.get("RAG_XLIT_INDICXLIT", "1") == "1"
XLIT_PYTHON = os.path.expanduser(os.environ.get("RAG_XLIT_PYTHON", "~/forge-rag-core/.venv-xlit/bin/python"))
XLIT_TIMEOUT_S = float(os.environ.get("RAG_XLIT_TIMEOUT_S", "8"))
LOAD_TIMEOUT_S = float(os.environ.get("RAG_XLIT_LOAD_TIMEOUT_S", "240"))
_engine_lock = threading.Lock()
_engine: dict = {"proc": None, "error": None, "tried": False, "restarts": 0}
# T1 (16 Dec): per-word cache of the worker's answers (RAG_XLIT_CACHE words,
# 0 = off, as before). The worker spends 50-150 ms per word (beam 10, rescore)
# under one lock, so a romanised question of 15 words took up to 2.6 s and
# queued the next one; bylaw questions reuse a small vocabulary. A word's
# candidates do not depend on the sentence, so a cached answer is the answer.
CACHE_WORDS = int(os.environ.get("RAG_XLIT_CACHE", "0"))
_cache: "dict[tuple[str, int], list[str]]" = {}


def _readline(proc, timeout: float):
    """One line from the worker, or None on timeout / exit."""
    box: list = []
    t = threading.Thread(target=lambda: box.append(proc.stdout.readline()), daemon=True)
    t.start()
    t.join(timeout)
    return box[0] if box and box[0] else None


def _start_worker():
    import json
    import subprocess
    if not USE_INDICXLIT:
        _engine["error"] = "disabled (RAG_XLIT_INDICXLIT=0)"
        return None
    if not os.path.exists(XLIT_PYTHON):
        _engine["error"] = f"no IndicXlit venv at {XLIT_PYTHON}"
        return None
    worker = os.path.join(os.path.dirname(__file__), "xlit_worker.py")
    proc = subprocess.Popen([XLIT_PYTHON, "-I", worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=open(os.devnull, "w"), text=True, encoding="utf-8")
    line = _readline(proc, LOAD_TIMEOUT_S)
    if not line or not json.loads(line).get("ready"):
        proc.kill()
        _engine["error"] = "worker did not become ready"
        return None
    _engine["error"] = None
    return proc


def warm_up():
    """Start the worker in the background at service start (its load takes a while)."""
    threading.Thread(target=_indicxlit, daemon=True).start()


def _indicxlit():
    with _engine_lock:
        if _engine["proc"] is not None and _engine["proc"].poll() is not None:
            _engine["proc"] = None  # died: allow a restart, a few times
            _engine["tried"] = _engine["restarts"] >= 3
            _engine["restarts"] += 1
        if _engine["proc"] is None and not _engine["tried"]:
            _engine["tried"] = True
            try:
                _engine["proc"] = _start_worker()
            except Exception as e:
                _engine["error"] = f"{type(e).__name__}: {str(e)[:160]}"
        return _engine["proc"]


def _ask_worker(words: list[str], k: int) -> dict:
    """Never waits for the worker to load: while it loads (or if it cannot),
    the caller uses the dictionary and rule-based fallback. With RAG_XLIT_CACHE
    only words not seen before go to the worker."""
    if CACHE_WORDS <= 0:
        return _ask_worker_uncached(words, k)
    hit = {w: _cache[(w, k)] for w in words if (w, k) in _cache}
    todo = [w for w in words if (w, k) not in _cache]
    got = _ask_worker_uncached(todo, k) if todo else {}
    for w in todo:
        if w in got:  # only real worker answers are kept (not the fallback's empty dict)
            if len(_cache) >= CACHE_WORDS:
                _cache.pop(next(iter(_cache)))  # oldest first
            _cache[(w, k)] = got[w]
    return {**hit, **got}


def _ask_worker_uncached(words: list[str], k: int) -> dict:
    import json
    proc = _engine["proc"]
    if proc is not None and proc.poll() is not None:
        proc = None
    if proc is None:
        if not _engine_lock.locked():
            warm_up()  # restart in the background, within the restart limit
        return {}
    if not words:
        return {}
    with _engine_lock:
        try:
            proc.stdin.write(json.dumps({"words": words, "k": k}) + "\n")
            proc.stdin.flush()
            line = _readline(proc, XLIT_TIMEOUT_S)
        except Exception:
            line = None
        if line is None:
            proc.kill()  # stuck or dead: the next call restarts it
            return {}
        r = json.loads(line)
        return r.get("result", {}) if r.get("ok") else {}


def engine_name() -> str:
    p = _engine["proc"]
    return "indicxlit" if p is not None and p.poll() is None else "rule-based"


def word_candidates(word: str, k: int = 3, model: dict | None = None) -> list[str]:
    w = word.lower()
    if w in DICTIONARY:
        return [DICTIONARY[w]]
    got = (model or {}).get(w) or []
    if got:
        return list(dict.fromkeys(got))[:k]
    return rule_based(w)[:k]


def candidates(text: str, k: int = 3) -> dict:
    """Sentence candidates, best first. Numbers and non-Latin words are kept."""
    k = max(1, min(int(k), 5))
    tagged = tag(text)["tokens"]
    # One worker call for every Latin word the dictionary does not cover.
    unknown = list(dict.fromkeys(t["text"] for t in tagged if t["script"] == "Latn" and t["text"] not in DICTIONARY))
    model = _ask_worker(unknown, 3)
    # Per token: options for candidate A (romanised Hindi words only) and B (every Latin word).
    per_a, per_b = [], []
    for t in tagged:
        if t["script"] != "Latn":
            per_a.append([t["text"]])
            per_b.append([t["text"]])
            continue
        opts = word_candidates(t["text"], k=3, model=model)
        per_b.append(opts)
        per_a.append(opts if t["lang"] == "hi-Latn" or t["text"] in DICTIONARY else [t["text"]])
    out: list[str] = []
    # Best guess for every word first, then one word at a time on its 2nd/3rd guess.
    for per in (per_a, per_b):
        best = " ".join(o[0] for o in per)
        if best not in out:
            out.append(best)
    alts = [(i, o) for i, opts in enumerate(per_a) for o in opts[1:]]
    for i, alt in itertools.islice(alts, 8):
        cand = " ".join(alt if j == i else opts[0] for j, opts in enumerate(per_a))
        if cand not in out:
            out.append(cand)
    changed = [c for c in out if c != " ".join(t["text"] for t in tagged)]
    return {"candidates": changed[:k], "engine": engine_name(), "engine_error": _engine["error"]}
