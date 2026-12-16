"""Table cell parsing for dots.ocr output (HTML as returned, or markdown pipes as a fallback)."""
from __future__ import annotations

import re
from html.parser import HTMLParser


def _cell(text: str, rs: int = 1, cs: int = 1) -> dict:
    c = {"text": re.sub(r"[ \t]+", " ", text).strip(), "bbox": None}
    if rs > 1:
        c["rowspan"] = rs
    if cs > 1:
        c["colspan"] = cs
    return c


class _P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.in_head, self.cur, self.buf, self.attrs, self.th_only = [], False, None, None, {}, True
        self.head_rows = 0

    def handle_starttag(self, tag, attrs):
        if tag == "thead":
            self.in_head = True
        elif tag == "tr":
            self.cur = []
            self.th_only = True
        elif tag in ("td", "th"):
            self.buf, self.attrs = [], dict(attrs)
            if tag == "td":
                self.th_only = False
        elif tag == "br" and self.buf is not None:
            self.buf.append("\n")

    def handle_endtag(self, tag):
        if tag == "thead":
            self.in_head = False
        elif tag in ("td", "th") and self.buf is not None and self.cur is not None:
            def n(k):
                try:
                    return max(1, int(self.attrs.get(k, 1)))
                except ValueError:
                    return 1
            self.cur.append(_cell("".join(self.buf), n("rowspan"), n("colspan")))
            self.buf = None
        elif tag == "tr" and self.cur is not None:
            if self.cur:
                self.rows.append(self.cur)
                if self.in_head or (self.th_only and len(self.rows) == self.head_rows + 1):
                    self.head_rows += 1
            self.cur = None

    def handle_data(self, data):
        if self.buf is not None:
            self.buf.append(data)


def _markdown(text: str):
    lines = [l.strip() for l in text.splitlines() if l.strip().startswith("|")]
    rows = [[_cell(c) for c in l.strip("|").split("|")] for l in lines if not re.fullmatch(r"[|\s:\-]+", l)]
    return rows, 1 if rows else 0


def parse_table(text: str) -> dict:
    """-> {header_rows, body_rows, n_cols, header_inferred}. Cell bbox is None (OCR gives only the table box)."""
    if "<tr" in text.lower():
        p = _P()
        p.feed(text)
        rows, nh, inferred = p.rows, p.head_rows, False
    elif text.lstrip().startswith("|"):
        rows, nh = _markdown(text)
        inferred = True
    else:
        rows, nh, inferred = [], 0, False
    ncols = max((sum(c.get("colspan", 1) for c in r) for r in rows), default=0)
    return {"header_rows": rows[:nh], "body_rows": rows[nh:], "n_cols": ncols, "header_inferred": inferred}


def table_plain_text(t: dict) -> str:
    """Row-per-line, cells joined by ' | ' (what search/rerank sees for the table block)."""
    return "\n".join(" | ".join(c["text"] for c in r) for r in t["header_rows"] + t["body_rows"])
