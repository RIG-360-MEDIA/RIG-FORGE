"""
Gap E9: text of a Word (.docx) file as a reader sees it, without hidden content.

Text a reader never sees must not reach the index: it would be "found" and
quoted as if it were in the document, and it is an injection channel (an
instruction hidden in white 1-point text is read by the answer model). Removed:

  - hidden text: w:vanish / w:specVanish / w:webHidden on a run, directly or
    through the run's character style or its paragraph's style (styles.xml);
  - tracked-change ghosts: deleted text (w:del, w:delText) and the old copy of
    moved text (w:moveFrom). Insertions (w:ins) and the new copy of moved text
    (w:moveTo) are kept: that is the document with all changes accepted, which
    is what Word shows in "No Markup";
  - comments: they live in word/comments.xml, which is never read; only
    document.xml is;
  - field instructions (w:instrText, e.g. a HYPERLINK command): never text;
  - white text on no shading, and text of 1 point or less: invisible on the
    page. White text in a shaded cell or run (a dark table header) is kept.

Each removal is counted, so a file that had hidden content is flagged for
review (`flags`). Standard library only.
"""
import io
import zipfile
from xml.etree import ElementTree

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_HIDE = (W + "vanish", W + "specVanish", W + "webHidden")
_GHOST = (W + "del", W + "moveFrom")
_SKIP_TEXT = (W + "delText", W + "instrText", W + "delInstrText")
TINY_HALF_POINTS = 2  # w:sz is in half-points: 2 = 1 pt
_WHITE = {"ffffff", "fefefe", "fdfdfd"}


def _on(el):
    """A boolean property is on unless w:val says off."""
    if el is None:
        return False
    return el.get(W + "val", "true").lower() not in ("0", "false", "off", "none")


def _hidden_props(rpr):
    return rpr is not None and any(_on(rpr.find(t)) for t in _HIDE)


def _fill(shd):
    if shd is None:
        return None
    fill = (shd.get(W + "fill") or "").lower()
    return None if fill in ("", "auto") else fill


def hidden_styles(styles_xml):
    """Style ids whose run properties hide text (character or paragraph styles)."""
    if not styles_xml:
        return set()
    root = ElementTree.fromstring(styles_xml)
    out = set()
    for st in root.iter(W + "style"):
        if _hidden_props(st.find(W + "rPr")):
            sid = st.get(W + "styleId")
            if sid:
                out.add(sid)
    return out


class _Ctx:
    __slots__ = ("hidden_styles", "flags")

    def __init__(self, hidden):
        self.hidden_styles = hidden
        self.flags = {}

    def flag(self, name, n=1):
        self.flags[name] = self.flags.get(name, 0) + n


def _run_hidden(run, para_style, cell_fill, ctx):
    """Reason the run is invisible, or None."""
    rpr = run.find(W + "rPr")
    if _hidden_props(rpr):
        return "hidden_text"
    rstyle = rpr.find(W + "rStyle") if rpr is not None else None
    if rstyle is not None and rstyle.get(W + "val") in ctx.hidden_styles:
        return "hidden_text"
    if para_style in ctx.hidden_styles:
        return "hidden_text"
    if rpr is None:
        return None
    sz = rpr.find(W + "sz")
    if sz is not None:
        try:
            if int(sz.get(W + "val", "24")) <= TINY_HALF_POINTS:
                return "tiny_text"
        except ValueError:
            pass
    color = rpr.find(W + "color")
    if color is not None and (color.get(W + "val") or "").lower() in _WHITE:
        shaded = _fill(rpr.find(W + "shd")) not in (None, *_WHITE) or rpr.find(W + "highlight") is not None
        if not shaded and cell_fill in (None, *_WHITE):
            return "white_text"
    return None


def _run_text(run):
    parts = []
    for x in run.iter():
        if x.tag == W + "t":
            parts.append(x.text or "")
        elif x.tag == W + "tab":
            parts.append("\t")
        elif x.tag in (W + "br", W + "cr"):
            parts.append("\n")
    return "".join(parts)


def _collect(el, para_style, cell_fill, ctx, out):
    """Visible text under `el` (inside one paragraph), appended to out."""
    for child in el:
        tag = child.tag
        if tag in _GHOST:
            if _has_text(child):
                ctx.flag("tracked_deletion" if tag == W + "del" else "moved_from")
            continue
        if tag in _SKIP_TEXT or tag == W + "pPr" or tag == W + "rPr":
            continue
        if tag == W + "r":
            why = _run_hidden(child, para_style, cell_fill, ctx)
            text = _run_text(child)
            if why:
                if text.strip():
                    ctx.flag(why)
                continue
            out.append(text)
            continue
        if tag == W + "ins":
            if _has_text(child):
                ctx.flag("tracked_insertion")
        _collect(child, para_style, cell_fill, ctx, out)


def _has_text(el):
    return any((x.text or "").strip() for x in el.iter() if x.tag in (W + "t", W + "delText"))


def _paragraphs(el, cell_fill, ctx, paras):
    for child in el:
        if child.tag == W + "p":
            ppr = child.find(W + "pPr")
            pstyle = None
            if ppr is not None and ppr.find(W + "pStyle") is not None:
                pstyle = ppr.find(W + "pStyle").get(W + "val")
            fill = _fill(ppr.find(W + "shd")) if ppr is not None else None
            out = []
            _collect(child, pstyle, fill or cell_fill, ctx, out)
            paras.append("".join(out))
        elif child.tag == W + "tc":
            tcpr = child.find(W + "tcPr")
            fill = _fill(tcpr.find(W + "shd")) if tcpr is not None else None
            _paragraphs(child, fill or cell_fill, ctx, paras)
        elif child.tag in _GHOST:
            if _has_text(child):
                ctx.flag("tracked_deletion" if child.tag == W + "del" else "moved_from")
        else:
            _paragraphs(child, cell_fill, ctx, paras)


def docx_text(b):
    """.docx bytes -> (text, flags). flags: {reason: count} of removed pieces."""
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        doc = z.read("word/document.xml")
        try:
            styles = z.read("word/styles.xml")
        except KeyError:
            styles = None
        has_comments = any(n.startswith("word/comments") for n in z.namelist())
    ctx = _Ctx(hidden_styles(styles))
    root = ElementTree.fromstring(doc)
    body = root.find(W + "body")
    paras = []
    _paragraphs(body if body is not None else root, None, ctx, paras)
    if has_comments:
        ctx.flag("comments")
    # Paragraphs separated by a blank line, as mammoth's raw text does.
    return "\n\n".join(x for x in paras if x.strip()), ctx.flags


def flags_text(flags):
    """{'hidden_text': 2, 'comments': 1} -> 'comments:1,hidden_text:2' (stable)."""
    return ",".join(f"{k}:{v}" for k, v in sorted(flags.items())) if flags else None
